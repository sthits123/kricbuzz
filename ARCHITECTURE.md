# Kricbuzz Live architecture

## System map

```text
Browser (React + Vite)
  | HTTP: /api/*                         | WebSocket: /ws
  v                                      v
Express API + match services <------> WebSocket hub
  |                                      |
  +---------- PostgreSQL ---------------+
  |         durable match state
  +---------- Redis Pub/Sub
  |         cross-instance live events
  +---------- Gemini API
            moderation and generated match text
```

The frontend is a React application served by Vite during development. Vite's default proxy forwards API and WebSocket traffic to the backend. In deployment, configure the API and WebSocket origins with the client environment variables described in `client/README.md`.

The backend is an Express service with HTTP routes, WebSocket handling, match simulation, repositories, and service modules. PostgreSQL owns durable users, matches, innings, deliveries, predictions, chat messages, and generated summaries. Redis Pub/Sub carries events between backend instances; it is not the durable store.

## Data and request flow

- Authentication routes issue JWTs. Middleware validates tokens and checks user roles for protected operations.
- Match routes read persisted match state and accept predictions, chat messages, questions, and admin simulation requests.
- The simulator creates deliveries and updates the innings scoreboard in the same database transaction. Per-match sequence numbers support ordering and replay.
- The ball feed endpoint reads stored deliveries. The WebSocket server replays deliveries after the client's `since` sequence, then streams new events.
- Chat is moderated before storage and broadcast. Current chat history is not available through an HTTP endpoint.
- Gemini can moderate chat and produce commentary, innings summaries, and answers grounded in persisted match facts. Gemini-dependent work can fail without stopping match simulation.

## Data model

- `users`: unique email, password hash, and a database-checked `fan` or `admin` role.
- `matches`: teams, status, over limit, and the transactional per-match delivery sequence.
- `match_innings`: one row per match/innings with the current scoreboard and optional JSONB summary.
- `balls`: persisted delivery facts; `(match_id, seq)` is unique, and the sequence counter advances in the same transaction as the ball and scoreboard.
- `predictions`: one row per user/match/innings/over, enforced by a unique constraint; actual runs and points are filled after the over.
- `match_chat_messages`: accepted moderated chat only. `chat_rate_limit_events` provides a shared PostgreSQL sliding-window limit across backend instances.
- Migration files are the schema source of truth; PostgreSQL is authoritative for replay, score, predictions, and AI source facts.

## Live events across instances

A backend instance commits a delivery and scoreboard update to PostgreSQL, then publishes its live event through Redis Pub/Sub. Each instance forwards received events to its connected local WebSocket clients. Chat and commentary use the same cross-instance event distribution. PostgreSQL remains authoritative, so a reconnect can recover missed deliveries by replaying from the last received sequence.

A WebSocket client should track the greatest ball `seq` received and reconnect with that value. Ball sequence numbers are unique and increasing within one match. Wicket notifications follow their associated ball event; commentary may be delivered later for an already persisted ball.

## Main code areas

- `client/src/App.js` — match centre, authentication state, predictions, chat, and Ask the Match UI.
- `client/src/api.js` — HTTP requests and WebSocket URL configuration.
- `client/src/useMatchSocket.js` — feed history, live connection, reconnect, and event handling.
- `server/src/routes/` — HTTP route definitions.
- `server/src/repositories/` — PostgreSQL queries and transaction-oriented data access.
- `server/src/simulator/` — match simulation and delivery generation.
- `server/src/events/` and `server/src/websocket/` — cross-instance event bus and client delivery.
- `server/src/services/` — chat, commentary, innings summaries, and match question behavior.
- `server/src/migrations/` — ordered schema migrations.

## Local services

`server/compose.yaml` starts PostgreSQL and Redis for local development. Apply schema changes with `pnpm migrate-up` from `server/`. The server README describes environment settings, endpoint behavior, and local commands.

## Trade-offs and scale limits

Redis Pub/Sub is deliberately ephemeral: PostgreSQL provides ball replay, but chat and commentary are not durable WebSocket history. A Redis outage preserves local delivery; clients on other instances may need to reconnect to recover persisted balls. The current hub performs per-instance WebSocket fan-out in the Node.js event loop and does not implement a durable event queue or explicit slow-client backpressure. At very high fan counts, socket memory/buffers and single-process fan-out are the first expected limits; the repository does not claim a 100,000-client load-test result.

The AI boundary favors factual output over free-form prose: Gemini chooses among server-built commentary options or database fact IDs, and the server supplies the returned text and statistics. This is less expressive than unconstrained generation, but prevents model-generated numbers or match events from becoming source-of-truth data.
