# Kricbuzz Live server

Express API and WebSocket service for Kricbuzz Live. The service handles authentication, match data, predictions, chat, AI-assisted match features, and live ball delivery. PostgreSQL is the source of truth; Redis Pub/Sub distributes events between backend instances.

## Requirements

- Node.js and pnpm (the repository uses pnpm 10.25)
- PostgreSQL 17
- Redis 7
- A Gemini API key for moderation, commentary, Ask the Match, and innings summaries

## Local setup

From `server/`:

```sh
cp .env.example .env
docker compose up -d postgres redis
pnpm install
pnpm migrate-up
pnpm dev
```

The required environment variable names and local examples are in [`server/.env.example`](.env.example).

The API listens on port `3002` by default. Set `DATABASE_URL` and a private `JWT_SECRET` of at least 32 characters in `.env`. `JWT_EXPIRES_IN` defaults to `1h`; `REDIS_URL` defaults to `redis://localhost:6379`. For a separately hosted browser app, set `CORS_ORIGINS` to its exact origin (or a comma-separated list of origins). Set `GEMINI_API_KEY` to enable the AI features. `GEMINI_MODEL` defaults to `gemini-3.8-flash`; after bounded retries for transient provider errors, the service tries `GEMINI_FALLBACK_MODEL` (`gemini-3.5-flash-lite` by default).

`pnpm migrate-down` reverts the latest migration. The local Compose defaults are for development only; use managed credentials and services outside local development.

## API overview

### Authentication and roles

- `POST /api/auth/signup` accepts `{ "email", "password", "name" }`.
- `POST /api/auth/login` accepts `{ "email", "password" }`.
- `GET /api/auth/me` returns the authenticated user.

Signup and login return `{ "token", "user": { "id", "name", "email", "role" } }`. New accounts receive the `fan` role. Send the token as `Authorization: Bearer <token>`.

### Matches and live delivery

- `GET /api/matches` lists matches and current innings scoreboards.
- `GET /api/matches/:id/balls?since=<seq>` returns stored deliveries in ascending sequence order after the optional sequence (default `0`).
- `POST /api/matches/:id/simulate` starts a simulation asynchronously and returns HTTP 202. It requires an admin token and a scheduled match.
- `GET /api/matches/:id/summary?innings=1` returns the stored completed-innings summary. It can return 409 while the innings is incomplete or 503 while a summary is unavailable.

To create a match for simulation, insert its team names and over limit:

```sql
INSERT INTO matches (team_a_name, team_b_name, overs)
VALUES ('Falcons', 'Tigers', 20)
RETURNING id;
```

Then start the match with an admin token:

```sh
curl -i -X POST http://localhost:3002/api/matches/1/simulate \
  -H 'Authorization: Bearer <admin-token>'
```

Each persisted delivery has a strictly increasing sequence number per match. The delivery and scoreboard update commit together. The simulator creates two innings and marks the match completed after both finish. A match can only be started once.

Connect to `ws://localhost:3002/ws?matchId=<id>&since=<seq>` to replay stored deliveries after `since` and then receive live events. Ball messages have the shape `{ "type": "ball", "seq": 1, "ball": { ... } }`. Reconnect with the greatest sequence received. Wickets also emit a wicket event after the ball event. Commentary may arrive later as a separate commentary event; if Gemini is unavailable, the match simulation continues without that commentary.

### Predictions, chat, and match questions

- `POST /api/matches/:id/predictions` accepts a fan's `{ "innings", "over", "bucket" }` prediction before the over begins. Buckets are `0-5`, `6-10`, and `11+`. Correct predictions score 10 points, adjacent buckets score 3, and other predictions score 0.
- `GET /api/matches/:id/leaderboard` ranks users by prediction points for that match.
- `POST /api/matches/:id/chat` accepts `{ "text" }` from a fan. Messages are trimmed and limited to 500 characters; a PostgreSQL-backed sliding window enforces five submissions per user per 10 seconds across backend instances. Moderation failures fail closed.
- `POST /api/matches/:id/ask` accepts `{ "question" }` from an authenticated user. Answers are composed from persisted match facts selected with Gemini.

Chat messages are stored before being broadcast to WebSocket clients. Chat history is not currently exposed as an HTTP endpoint; clients see messages received while connected.

## Running multiple backend instances

Run each instance in a separate terminal from `server/`, using the same `DATABASE_URL` and `REDIS_URL` and a different HTTP port:

```sh
PORT=3002 pnpm dev
PORT=3003 pnpm dev
```

Clients can connect to either instance. Redis distributes live deliveries, chat, and commentary between instances; PostgreSQL remains the source of truth for reconnect replay.

## Errors and verification

Validation failures return HTTP 400, duplicate signup emails return HTTP 409, invalid credentials or tokens return HTTP 401, and insufficient roles return HTTP 403. Error responses use `{ "message": "..." }`.

Run the server test suite with:

```sh
pnpm test
```

See the repository [README](../README.md) for the full project setup and [architecture](../ARCHITECTURE.md) for the component and event flow.
