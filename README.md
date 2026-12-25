# Krikbuzz Live

A real-time, mobile-first cricket match centre with WebSocket fan-out, guaranteed reconnect replay, over-by-over predictions, moderated fan chat, and grounded AI Q&A.

## Features
- **Auth & Roles:** JWT signup/login with server-side `fan` and `admin` guards (`POST /api/matches/:id/simulate` is admin-only).
- **Live Sequenced Feed:** Every delivery stored with an increasing `seq`; scoreboard (runs, wickets, legal overs, run rate, top batter/bowler) computed deterministically from `balls`.
- **Realtime WebSocket Hub (`/ws`):** Broadcasts every ball to connected fans in real time; reconnecting clients pass `?since=<seq>` to receive every missed ball in order before live streaming.
- **Predictions & Leaderboard:** Lock before an over starts, prevent duplicates (`409`), score automatically (`10` exact, `3` adjacent).
- **Fan Chat:** Realtime chat with per-user rate limit (5 messages / 10s → `429`) and AI/regex moderation (`422`).
- **AI Features:** Non-blocking ball commentary + grounded "Ask the Match" (refuses off-topic questions rather than inventing stats).
- **Bonus:** Browser Wicket Notifications + Voice "Ask the Match" (`SpeechRecognition`).

## Run Locally
```bash
# Backend (port 4000)
cd server
npm install
npm run dev

# Frontend (port 5173)
cd client
npm install
npm run dev