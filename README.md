# Kricbuzz Live

Kricbuzz Live is a live cricket match experience with a React frontend and an Express backend. It includes match scoreboards, ball-by-ball updates, fan predictions and leaderboards, moderated match chat, and AI-assisted match commentary and questions.

## Repository layout

- [`client/`](client/README.md) — React 19 and Vite browser app.
- [`server/`](server/README.md) — Express API, WebSocket server, simulator, and persistence layer.
- [`ARCHITECTURE.md`](ARCHITECTURE.md) — components, data ownership, and live event flow.

## Local development

Requirements: Node.js, pnpm, Docker, PostgreSQL, and Redis. From the repository root, install dependencies in each app and configure the backend:

```sh
cd server
cp .env.example .env
docker compose up -d postgres redis
pnpm install
pnpm migrate-up
pnpm dev
```

The backend defaults to `http://localhost:3002` and uses local PostgreSQL and Redis from `server/compose.yaml`. Set a private `JWT_SECRET` (at least 32 characters) and the database connection in `server/.env`. `GEMINI_API_KEY` enables chat moderation, commentary, Ask the Match, and innings summaries.

In a second terminal:

```sh
cd client
pnpm install
pnpm dev
```

Vite serves the frontend and proxies `/api` and `/ws` to the backend at `http://localhost:3002` by default. See the [client guide](client/README.md) and [server guide](server/README.md) for configuration details.

## First match

Create a scheduled match in the backend database:

```sql
INSERT INTO matches (team_a_name, team_b_name, overs)
VALUES ('Falcons', 'Tigers', 20)
RETURNING id;
```

Create an account through the app. To run a simulation, an account needs the `admin` role; new signups receive the `fan` role. The match view supports live delivery updates, predictions, chat, and questions about the persisted match.

## Checks

Run backend tests from `server/` with `pnpm test`. Build the frontend from `client/` with `pnpm build`.

## Feature status

| Area | Status |
|---|---|
| Auth and roles | Signup/login issue JWTs; new users are fans; simulation is admin-only. |
| Live feed and scoreboard | Persisted, sequenced balls; legal-ball overs and run rate update transactionally. |
| Realtime | WebSocket replay and live delivery; Redis Pub/Sub distributes events between instances. |
| Predictions | One prediction per fan and over; locked on the first delivery; scored from persisted runs. |
| Fan chat | Moderated, persisted, rate-limited to five messages per user per ten seconds, and broadcast live. |
| AI | Commentary is selected from server-built delivery facts; Ask uses database facts; innings summaries use persisted stats and delivery highlights. |
| Product quality | Responsive match centre with loading/error states, keyboard labels, chat, predictions, and voice Ask controls. |
| Bonuses | Wicket notifications, Redis scaling, innings summaries, and voice Ask are implemented. Offline PWA support is not implemented. |

These are repository features, not a claim that a public deployment is currently running. Gemini-dependent features need `GEMINI_API_KEY`; Redis fan-out needs Redis.

## Test accounts

There are no seeded test accounts or default passwords. Sign up through the app to create a fan account. For local admin testing, promote a local account in PostgreSQL, then sign in again to receive a token with the admin role:

```sql
UPDATE users SET role = 'admin' WHERE email = 'your-local-email@example.com';
```

Do not use a shared or production password for local testing.

## AI usage log

- **Chat moderation:** Gemini classifies the submitted message before it is stored or broadcast. Moderation errors fail closed.
- **Ball commentary:** Gemini selects from short, server-built lines containing only the persisted delivery's batter, bowler, runs, extras, wicket, and over/ball facts. The server persists and broadcasts the selected line asynchronously.
- **Ask the Match:** Gemini selects PostgreSQL-derived fact IDs. The server builds the answer from those facts and returns an unavailable response when no supplied fact answers the question.
- **Innings summary:** PostgreSQL computes statistics and candidate delivery highlights; Gemini selects three candidate IDs, and the server builds and stores the summary.

The Gemini key is read from the backend environment and is not included in prompts or responses.
