const { GoogleGenAI } = require('@google/genai');

const apiKey = process.env.GEMINI_API_KEY;
const ai = apiKey && !apiKey.includes('your_gemini') ? new GoogleGenAI({ apiKey }) : null;
const MODEL = 'gemini-2.5-flash';

const BAD_WORDS = /\b(idiot|stupid|abuse|hate|kill|scam|bastard|fuck|shit|bitch|asshole)\b/i;

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function fallbackCommentary(ball) {
  if (ball.is_wicket) {
    return pick([
      `WICKET! ${ball.batter} departs — ${ball.bowler} strikes!`,
      `GOT 'EM! Big breakthrough by ${ball.bowler}, ${ball.batter} walks back.`,
      `OUT! ${ball.batter} mistimes it and ${ball.bowler} gets the reward!`,
    ]);
  }
  if (ball.extra_type === 'wide') {
    return pick([
      `Wide ball from ${ball.bowler}, 1 extra run.`,
      `Down the leg side — umpire signals wide.`,
    ]);
  }
  if (ball.runs === 6) {
    return pick([
      `SIX! ${ball.batter} launches ${ball.bowler} over the rope!`,
      `MASSIVE! ${ball.batter} sends ${ball.bowler} deep into the stands!`,
      `Clean strike by ${ball.batter} — all the way for SIX!`,
    ]);
  }
  if (ball.runs === 4) {
    return pick([
      `FOUR! Crisp boundary by ${ball.batter} off ${ball.bowler}.`,
      `Pierces the gap! ${ball.batter} races it to the fence.`,
      `Classy timing from ${ball.batter}, four more runs!`,
    ]);
  }
  if (ball.runs === 0) {
    return pick([
      `Dot ball. Tight line from ${ball.bowler}.`,
      `Solid defence by ${ball.batter}, no run.`,
      `Good length from ${ball.bowler}, dot ball.`,
    ]);
  }
  return pick([
    `${ball.runs} run${ball.runs > 1 ? 's' : ''} taken by ${ball.batter}.`,
    `Worked into the gap for ${ball.runs}.`,
    `Rotates the strike smoothly, ${ball.runs} added.`,
  ]);
}

async function generateCommentary(ball) {
  if (!ai) return fallbackCommentary(ball);
  try {
    const prompt = `Write ONE short, energetic cricket commentary line (max 16 words) using ONLY these facts: batter=${ball.batter}, bowler=${ball.bowler}, runs=${ball.runs}, extras=${ball.extras}, extra_type=${ball.extra_type || 'none'}, wicket=${ball.is_wicket ? 'yes' : 'no'}. Do not invent any other numbers or events.`;
    const res = await ai.models.generateContent({ model: MODEL, contents: prompt });
    const text = (res.text || '').trim().replace(/^"|"$/g, '');
    return text || fallbackCommentary(ball);
  } catch {
    return fallbackCommentary(ball);
  }
}

async function isMessageAbusive(text) {
  if (BAD_WORDS.test(text)) return true;
  if (!ai) return false;
  try {
    const res = await ai.models.generateContent({
      model: MODEL,
      contents: `Classify this live cricket fan chat message as SAFE or UNSAFE (abuse, slurs, harassment, threats). Reply with only one word: SAFE or UNSAFE.\nMessage: "${text}"`,
    });
    return (res.text || '').trim().toUpperCase().includes('UNSAFE');
  } catch {
    return false;
  }
}

function fallbackAnswer(question, scorecard) {
  const q = String(question || '').toLowerCase();
  const inn = scorecard?.currentInnings === 2 ? scorecard.innings2 : scorecard?.innings1;
  if (!inn) return 'I cannot answer that from the current match data.';

  if (q.includes('score') || q.includes('run rate')) {
    return `${inn.team} is ${inn.runs}/${inn.wickets} in ${inn.overs} overs (RR ${inn.runRate}).`;
  }
  if (q.includes('top scorer') || q.includes('highest') || q.includes('leading batter')) {
    const top = inn.topScorer;
    return top
      ? `The top scorer for ${inn.team} is ${top.name} with ${top.runs} runs off ${top.balls} balls.`
      : 'No batting data yet.';
  }
  if (q.includes('bowler') || q.includes('wicket')) {
    const b = inn.bowlers?.[0];
    return b
      ? `The leading bowler is ${b.name} with ${b.wickets}/${b.runs}.`
      : 'No bowling data yet.';
  }
  return 'I cannot answer that from the current match data.';
}

async function answerMatchQuestion(question, scorecard) {
  if (!ai) return fallbackAnswer(question, scorecard);
  try {
    const prompt = `You are a strict cricket match assistant. Answer the user's question ONLY using the JSON match data below.
Rules:
- Never invent a number, player, venue, or past stat.
- If the answer cannot be found in the JSON, reply exactly: "I cannot answer that from the current match data."
- Keep it concise (1-2 sentences).

JSON MATCH DATA:
${JSON.stringify(scorecard)}

QUESTION: ${question}`;
    const res = await ai.models.generateContent({ model: MODEL, contents: prompt });
    return (res.text || '').trim() || fallbackAnswer(question, scorecard);
  } catch {
    return fallbackAnswer(question, scorecard);
  }
}

module.exports = { fallbackCommentary, generateCommentary, isMessageAbusive, answerMatchQuestion };