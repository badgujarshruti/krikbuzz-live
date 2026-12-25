const db = require('./db');
const { broadcast } = require('./wsHub');
const { fallbackCommentary, generateCommentary } = require('./ai');
const { computeScorecard } = require('./scorecard');

const TEAMS = {
  1: ['Rohit', 'Jaiswal', 'Kohli', 'Suryakumar', 'Hardik', 'Jadeja', 'Bumrah'],
  2: ['Head', 'Warner', 'Marsh', 'Maxwell', 'Stoinis', 'Inglis', 'Starc'],
};
const BOWLERS = {
  1: ['Starc', 'Cummins', 'Zampa', 'Hazlewood'],
  2: ['Bumrah', 'Arshdeep', 'Kuldeep', 'Hardik'],
};

function getBucket(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

function scoreOver(matchId, innings, overNum) {
  const row = db.prepare(
    'SELECT COALESCE(SUM(runs + extras), 0) AS total FROM balls WHERE match_id = ? AND innings = ? AND over_num = ?'
  ).get(matchId, innings, overNum);
  const actualBucket = getBucket(row.total);
  const order = ['0-5', '6-10', '11+'];
  const actualIdx = order.indexOf(actualBucket);

  const preds = db.prepare(
    'SELECT id, bucket FROM predictions WHERE match_id = ? AND innings = ? AND over_num = ? AND points IS NULL'
  ).all(matchId, innings, overNum);

  const update = db.prepare('UPDATE predictions SET points = ? WHERE id = ?');
  for (const p of preds) {
    const diff = Math.abs(order.indexOf(p.bucket) - actualIdx);
    const pts = diff === 0 ? 10 : diff === 1 ? 3 : 0;
    update.run(pts, p.id);
  }

  if (preds.length > 0) {
    broadcast(matchId, { type: 'leaderboard', over_num: overNum, innings, actualBucket });
  }
}

function stepMatch(matchId = 'demo') {
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
  if (!match) return null;

  const balls = db.prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq ASC').all(matchId);
  const lastBall = balls[balls.length - 1];
  const nextSeq = lastBall ? lastBall.seq + 1 : 1;

  let innings = lastBall ? lastBall.innings : 1;
  let legalInInnings = balls.filter((b) => b.innings === innings && b.is_legal).length;
  let wicketsInInnings = balls.filter((b) => b.innings === innings && b.is_wicket).length;

  const maxLegal = match.overs_limit * 6;
  if (legalInInnings >= maxLegal || wicketsInInnings >= 6) {
    if (innings === 1) {
      innings = 2;
      legalInInnings = 0;
      wicketsInInnings = 0;
    } else {
      // Loop demo match cleanly so it is always live
      db.prepare('DELETE FROM balls WHERE match_id = ?').run(matchId);
      db.prepare('DELETE FROM predictions WHERE match_id = ?').run(matchId);
      broadcast(matchId, { type: 'reset', message: 'New demo match started!' });
      return stepMatch(matchId);
    }
  }

  const overNum = Math.floor(legalInInnings / 6) + 1;
  const ballInOver = (legalInInnings % 6) + 1;

  const outcome = Math.random();
  let runs = 0, extras = 0, extraType = null, isLegal = 1, isWicket = 0, wicketType = null;
  if (outcome < 0.08) { isWicket = 1; wicketType = 'caught'; }
  else if (outcome < 0.14) { extras = 1; extraType = 'wide'; isLegal = 0; }
  else if (outcome < 0.42) { runs = 0; }
  else if (outcome < 0.68) { runs = 1; }
  else if (outcome < 0.80) { runs = 2; }
  else if (outcome < 0.92) { runs = 4; }
  else { runs = 6; }

  const battingOrder = TEAMS[innings];
  const bowlingOrder = BOWLERS[innings];
  const batter = battingOrder[Math.min(wicketsInInnings, battingOrder.length - 1)];
  const bowler = bowlingOrder[(overNum - 1) % bowlingOrder.length];

  const draft = {
    match_id: matchId, seq: nextSeq, innings, over_num: overNum,
    ball_in_over: ballInOver, is_legal: isLegal, batter, bowler,
    runs, extras, extra_type: extraType, is_wicket: isWicket, wicket_type: wicketType,
  };
  draft.commentary = fallbackCommentary(draft);

  const info = db.prepare(`
    INSERT INTO balls (match_id, seq, innings, over_num, ball_in_over, is_legal, batter, bowler, runs, extras, extra_type, is_wicket, wicket_type, commentary)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(matchId, nextSeq, innings, overNum, ballInOver, isLegal, batter, bowler, runs, extras, extraType, isWicket, wicketType, draft.commentary);

  const saved = { id: info.lastInsertRowid, ...draft };

  // Broadcast immediately (never blocked by AI)
  broadcast(matchId, { type: 'ball', ...saved });

  // Score predictions when the 6th legal ball of an over finishes
  if (isLegal && ballInOver === 6) {
    scoreOver(matchId, innings, overNum);
  }

  // Generate AI commentary asynchronously and patch
  generateCommentary(saved).then((line) => {
    if (line && line !== saved.commentary) {
      db.prepare('UPDATE balls SET commentary = ? WHERE id = ?').run(line, saved.id);
      broadcast(matchId, { type: 'commentary', seq: saved.seq, commentary: line });
    }
  });

  return saved;
}

function startSimulator() {
  setInterval(() => {
    try {
      stepMatch('demo');
    } catch (err) {
      console.error('Simulator error:', err.message);
    }
  }, 2500);
}

module.exports = { stepMatch, startSimulator };