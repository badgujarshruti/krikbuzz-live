require('dotenv').config();
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const bcrypt = require('bcryptjs');

const db = require('./db');
const { signToken, requireAuth, requireAdmin } = require('./auth');
const { computeScorecard } = require('./scorecard');
const { attachWebSocketServer, broadcast } = require('./wsHub');
const { stepMatch, startSimulator } = require('./simulator');
const { isMessageAbusive, answerMatchQuestion } = require('./ai');

const app = express();
app.use(cors());
app.use(express.json());

// In-memory rate limiter: 5 messages per 10 seconds per user
const chatRateMap = new Map();
function checkChatRateLimit(userId) {
  const now = Date.now();
  const windowMs = 10_000;
  const timestamps = (chatRateMap.get(userId) || []).filter((t) => now - t < windowMs);
  if (timestamps.length >= 5) return false;
  timestamps.push(now);
  chatRateMap.set(userId, timestamps);
  return true;
}

// 1. Health
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// 2. Auth
app.post('/api/auth/signup', (req, res) => {
  const { email, password, name } = req.body || {};
  if (!email || !password || !name) {
    return res.status(400).json({ error: 'email, password, and name are required' });
  }
  const strongPass = /^(?=.*[a-zA-Z])(?=.*\d).{8,}$/;
  if (!strongPass.test(password)) {
    return res.status(400).json({
      error: 'Password must be at least 8 characters and include a letter and a number.',
    });
  }
  const hash = bcrypt.hashSync(password, 10);
  try {
    const info = db.prepare('INSERT INTO users (email, password_hash, name, role) VALUES (?, ?, ?, ?)')
      .run(email.toLowerCase().trim(), hash, name.trim(), 'fan');
    const user = { id: info.lastInsertRowid, email: email.toLowerCase().trim(), name: name.trim(), role: 'fan' };
    res.status(201).json({ token: signToken(user), user });
  } catch {
    res.status(409).json({ error: 'Email already registered' });
  }
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'email and password are required' });
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase().trim());
  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  const user = { id: row.id, email: row.email, name: row.name, role: row.role };
  res.json({ token: signToken(user), user });
});

// 3. Matches & Balls
app.get('/api/matches', (_req, res) => {
  const matches = db.prepare('SELECT * FROM matches').all();
  res.json({ matches });
});

app.get('/api/matches/:id/balls', (req, res) => {
  const since = parseInt(req.query.since ?? '0', 10) || 0;
  const balls = db.prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
    .all(req.params.id, since);
  res.json({ balls });
});

app.get('/api/matches/:id/scorecard', (req, res) => {
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id);
  if (!match) return res.status(404).json({ error: 'Match not found' });
  const balls = db.prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq ASC').all(req.params.id);
  res.json({ match, scorecard: computeScorecard(balls, match) });
});

// 4. Predictions & Leaderboard
app.post('/api/matches/:id/predictions', requireAuth, (req, res) => {
  const { innings, over, bucket } = req.body || {};
  if (!['0-5', '6-10', '11+'].includes(bucket)) {
    return res.status(400).json({ error: 'bucket must be 0-5, 6-10, or 11+' });
  }
  const inn = Number(innings);
  const ov = Number(over);
  if (!Number.isInteger(inn) || !Number.isInteger(ov) || ov < 1) {
    return res.status(400).json({ error: 'Valid innings and over are required' });
  }

  // Lock once over has started
  const started = db.prepare(
    'SELECT 1 FROM balls WHERE match_id = ? AND innings = ? AND over_num = ? LIMIT 1'
  ).get(req.params.id, inn, ov);
  if (started) return res.status(409).json({ error: 'Over has already started; predictions locked' });

  try {
    db.prepare(
      'INSERT INTO predictions (match_id, user_id, innings, over_num, bucket) VALUES (?, ?, ?, ?, ?)'
    ).run(req.params.id, req.user.id, inn, ov, bucket);
    res.status(201).json({ ok: true, innings: inn, over: ov, bucket });
  } catch {
    res.status(409).json({ error: 'You already predicted this over' });
  }
});

app.get('/api/matches/:id/leaderboard', (req, res) => {
  const rows = db.prepare(`
    SELECT u.id, u.name, COALESCE(SUM(p.points), 0) AS points, COUNT(p.id) AS predictions
    FROM predictions p
    JOIN users u ON u.id = p.user_id
    WHERE p.match_id = ?
    GROUP BY u.id
    ORDER BY points DESC, u.name ASC
  `).all(req.params.id);
  res.json({ leaderboard: rows });
});

// 5. Fan Chat (rate limit + AI moderation)
app.get('/api/matches/:id/chat', (req, res) => {
  const messages = db.prepare(
    'SELECT * FROM chat_messages WHERE match_id = ? ORDER BY id DESC LIMIT 50'
  ).all(req.params.id).reverse();
  res.json({ messages });
});

app.post('/api/matches/:id/chat', requireAuth, async (req, res) => {
  const text = (req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: 'Message text is required' });
  if (!checkChatRateLimit(req.user.id)) {
    return res.status(429).json({ error: 'Rate limit exceeded: max 5 messages per 10 seconds' });
  }
  const abusive = await isMessageAbusive(text);
  if (abusive) {
    return res.status(422).json({ error: 'Message blocked by AI moderation' });
  }
  const info = db.prepare(
    'INSERT INTO chat_messages (match_id, user_id, user_name, text) VALUES (?, ?, ?, ?)'
  ).run(req.params.id, req.user.id, req.user.name, text);
  const msg = { id: info.lastInsertRowid, match_id: req.params.id, user_name: req.user.name, text };
  broadcast(req.params.id, { type: 'chat', ...msg });
  res.status(201).json(msg);
});

// 6. Ask the Match
app.post('/api/matches/:id/ask', async (req, res) => {
  const question = (req.body?.question || '').trim();
  if (!question) return res.status(400).json({ error: 'Question is required' });
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id);
  if (!match) return res.status(404).json({ error: 'Match not found' });
  const balls = db.prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq ASC').all(req.params.id);
  const answer = await answerMatchQuestion(question, computeScorecard(balls, match));
  res.json({ answer });
});

// 7. Admin-only manual simulate
app.post('/api/matches/:id/simulate', requireAdmin, (req, res) => {
  const ball = stepMatch(req.params.id);
  if (!ball) return res.status(404).json({ error: 'Match not found' });
  res.json({ ball });
});

// Serve built React frontend in production
const clientDist = path.join(__dirname, '..', '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.use((_req, res) => res.sendFile(path.join(clientDist, 'index.html')));
}

const server = http.createServer(app);
attachWebSocketServer(server);

const PORT = process.env.PORT || 4000;
db.init().then(() => {
  server.listen(PORT, () => {
    console.log(`Krikbuzz Live server running on http://localhost:${PORT}`);
    startSimulator();
  });
});