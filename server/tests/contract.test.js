const assert = require('assert');
const WebSocket = require('ws');

const BASE_URL = process.env.BASE_URL || 'http://localhost:4000';
const WS_URL = BASE_URL.replace(/^http/, 'ws');

async function req(path, options = {}) {
  const { headers = {}, ...rest } = options;
  const res = await fetch(`${BASE_URL}${path}`, {
    ...rest,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
  let body = null;
  try { body = await res.json(); } catch {}
  return { status: res.status, body };
}
async function run() {
  console.log(`Running Krikbuzz Live contract tests against ${BASE_URL}\n`);

  // 1. Health check
  const health = await req('/api/health');
  assert.strictEqual(health.status, 200);
  assert.strictEqual(health.body.status, 'ok');
  console.log('✓ GET /api/health → 200 { status: "ok" }');

  // 2. Auth signup + role enforcement (fan cannot call /simulate)
  const email = `test_${Date.now()}@example.com`;
  const signup = await req('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ name: 'Test Fan', email, password: 'Password123!' }),
  });
  assert.strictEqual(signup.status, 201);
  assert.ok(signup.body.token);
  const fanToken = signup.body.token;
  console.log('✓ POST /api/auth/signup → 201 with JWT');

  const simForbidden = await req('/api/matches/demo/simulate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fanToken}` },
  });
  assert.strictEqual(simForbidden.status, 403);
  console.log('✓ POST /api/matches/demo/simulate as fan → 403 Forbidden');

  // 3. Balls endpoint + reconnect replay
  const allBalls = await req('/api/matches/demo/balls?since=0');
  assert.strictEqual(allBalls.status, 200);
  assert.ok(Array.isArray(allBalls.body.balls));
  const sinceSeq = allBalls.body.balls.length > 2 ? allBalls.body.balls[1].seq : 0;
  const replay = await req(`/api/matches/demo/balls?since=${sinceSeq}`);
  assert.ok(replay.body.balls.every((b) => b.seq > sinceSeq));
  console.log(`✓ GET /api/matches/demo/balls?since=${sinceSeq} → strictly newer balls only`);

  // 4. Chat moderation (422)
  const mod = await req('/api/matches/demo/chat', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fanToken}` },
    body: JSON.stringify({ text: 'you are an idiot' }),
  });
  assert.strictEqual(mod.status, 422);
  console.log('✓ POST /api/matches/demo/chat (abusive) → 422 Blocked');

  // 5. Ask the match (grounding refusal)
  const askOff = await req('/api/matches/demo/ask', {
    method: 'POST',
    body: JSON.stringify({ question: 'What is the weather in Mumbai?' }),
  });
  assert.strictEqual(askOff.status, 200);
  assert.ok(askOff.body.answer.toLowerCase().includes('cannot answer'));
  console.log('✓ POST /api/matches/demo/ask (off-topic) → grounded refusal');

  // 6. 50 concurrent WebSocket clients receiving live balls
  const clients = [];
  let receivedCount = 0;
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Timed out: only ${receivedCount}/50 received a live ball`)), 8000);
    for (let i = 0; i < 50; i++) {
      const ws = new WebSocket(`${WS_URL}/ws?matchId=demo&since=${sinceSeq}`);
      let gotOne = false;
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'ball' && !gotOne) {
          gotOne = true;
          receivedCount++;
          if (receivedCount === 50) {
            clearTimeout(timeout);
            resolve();
          }
        }
      });
      clients.push(ws);
    }
  });
  clients.forEach((ws) => ws.close());
  console.log('✓ 50 concurrent WebSocket clients connected & received sequenced balls');

  console.log('\nAll contract tests passed!');
}

run().catch((err) => {
  console.error('Contract test failed:', err.message);
  process.exit(1);
});