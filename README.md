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
