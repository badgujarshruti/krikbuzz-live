# Krikbuzz Live — Architecture

## 1. High-Level System Diagram

```text
+-------------------------------------------------------------------+
|                   Mobile-First React Client (Vite)                |
|  Scoreboard | Ball Feed | Predictions | Leaderboard | Chat | Ask  |
+----------------------------+----------------------+---------------+
                             | REST (HTTP/JWT)      | WebSocket (/ws?matchId=demo&since=<seq>)
                             v                      v
+-------------------------------------------------------------------+
|                Node.js + Express + ws Server (Render)             |
|  - Auth Middleware (JWT, fan/admin roles)                         |
|  - REST API (/health, /auth, /matches, /predictions, /chat, /ask) |
|  - WebSocket Hub (replay seq > lastSeq, then live fan-out)        |
|  - Rate Limiter (5 msgs / 10s -> 429)                             |
|  - Demo Ball Simulator (always-live, <= 3s/ball, looping)         |
+----------------------------+----------------------+---------------+
                             |                      |
                             v                      v
               +-----------------------+   +------------------------+
               |   SQLite Database     |   |  Gemini 2.5 Flash API  |
               | - users               |   | - Non-blocking comm.   |
               | - matches             |   | - Chat moderation (422)|
               | - balls (seq)         |   | - Grounded Q&A (/ask)  |
               | - predictions         |   | (deterministic fallback|
               | - chat_messages       |   |  if key/API unavailable|
               +-----------------------+   +------------------------+




2. Data Model (SQLite)
users: id, name, email (UNIQUE), password_hash, role (fan | admin), created_at

matches: id (demo), title, team1, team2, status, current_innings

balls: id, match_id, seq (monotonically increasing integer), innings, over_num, ball_in_over, batter, bowler, runs, extras, extra_type, is_wicket, commentary, created_at

predictions: id, match_id, user_id, innings, over_num, bucket (0-5 | 6-10 | 11+), points (10 exact, 3 adjacent, 0 otherwise), UNIQUE(match_id, user_id, innings, over_num)

chat_messages: id, match_id, user_id, user_name, text, created_at

3. Reconnect Replay Flow
Client tracks the highest seq received in memory.

On disconnect and reconnect, the client opens /ws?matchId=demo&since=<lastSeq>.

Server queries SQLite for seq > lastSeq ordered ascending, sends each missed ball first, then attaches the socket to the live broadcast set.

4. Key Trade-offs & Scaling Path
SQLite vs. PostgreSQL: SQLite keeps deployment zero-config and fast for a single-instance build, while PostgreSQL would be the first upgrade for high concurrent writes and multi-instance deployments.

In-memory WS Hub vs. Redis Pub/Sub: A single Node.js ws hub handles 50+ concurrent clients with sub-second fan-out. At 100,000+ fans, you would run multiple stateless WS nodes behind a load balancer using Redis pub/sub to fan out simulator events across instances, and separate the ball simulator into a dedicated worker process.

Grounded AI + Fallbacks: Gemini (gemini-2.5-flash) is called asynchronously for ball commentary so it never blocks the live feed. For /ask, only serialized scorecard JSON is passed with strict refusal rules; deterministic fallbacks handle missing keys or transient API errors cleanly.

Render Free Tier: Zero-cost hosting, with the trade-off of a ~30–50s cold-start delay after inactivity.