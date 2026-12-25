const { WebSocketServer } = require('ws');
const url = require('url');
const db = require('./db');

const rooms = new Map(); // matchId -> Set<ws>

function getRoom(matchId) {
  if (!rooms.has(matchId)) rooms.set(matchId, new Set());
  return rooms.get(matchId);
}

function safeSend(ws, payload) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function attachWebSocketServer(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const parsed = url.parse(req.url, true);
    const matchId = parsed.query.matchId || 'demo';
    const since = parseInt(parsed.query.since ?? '0', 10) || 0;

    ws.matchId = matchId;
    ws.isReplaying = true;
    ws.buffer = [];

    getRoom(matchId).add(ws);

    // 1. Replay missed balls strictly after `since`, in ascending seq order
    const missed = db.prepare(
      'SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC'
    ).all(matchId, since);

    let lastReplayedSeq = since;
    for (const ball of missed) {
      safeSend(ws, { type: 'ball', ...ball });
      lastReplayedSeq = ball.seq;
    }

    // 2. Flush any live balls that arrived during replay (no duplicates)
    for (const msg of ws.buffer) {
      if (msg.type === 'ball' && msg.seq <= lastReplayedSeq) continue;
      safeSend(ws, msg);
    }
    ws.buffer = [];
    ws.isReplaying = false;

    ws.on('close', () => {
      getRoom(matchId).delete(ws);
    });
  });

  return wss;
}

function broadcast(matchId, payload) {
  const clients = rooms.get(matchId);
  if (!clients) return;
  for (const ws of clients) {
    if (ws.isReplaying) {
      ws.buffer.push(payload);
    } else {
      safeSend(ws, payload);
    }
  }
}

module.exports = { attachWebSocketServer, broadcast };