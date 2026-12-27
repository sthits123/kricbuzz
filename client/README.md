# Kricbuzz Live client

React 19 and Vite frontend for the Kricbuzz Live API. The match centre displays current scoreboards and a ball-by-ball feed, with fan predictions and leaderboards, live match chat, and Ask the Match. Admin users can start scheduled match simulations.

## Requirements and local setup

Use Node.js and pnpm. From `client/`:

```sh
cp .env.example .env
pnpm install
pnpm dev
```

Vite serves the app locally. By default, `/api` and `/ws` are proxied to `http://localhost:3002`; start the backend using the instructions in [`../server/README.md`](../server/README.md).

## Environment variables

- `VITE_API_URL` — optional API origin. Leave empty to use the Vite `/api` proxy.
- `VITE_BACKEND_URL` — backend origin used by the development proxy; defaults to `http://localhost:3002`.
- `VITE_WS_URL` — optional WebSocket origin. Defaults to the current page origin, or can be set to `ws://localhost:3002` for a separate backend.

For a deployed frontend, set `VITE_API_URL` and `VITE_WS_URL` to the deployed API and WebSocket origins. These values are exposed to the browser and must not contain secrets.

## Features and behavior

- Sign up and sign in with backend accounts. New accounts have the `fan` role; the backend controls admin authorization.
- Browse matches and see scoreboards refresh while a match is active.
- Receive persisted feed history and live ball, wicket, commentary, and chat events over WebSocket. The client reconnects and resumes delivery replay from its latest received sequence.
- Submit a prediction for an upcoming over and view the match leaderboard.
- Send moderated match chat messages. Chat history is limited to messages received during the active connection because the API does not provide a history endpoint.
- Ask authenticated users' questions about match facts stored by the backend.
- Use the admin simulation control for scheduled matches when the authenticated account has the `admin` role.

## Build and preview

```sh
pnpm build
pnpm preview
```

`pnpm build` creates the static site in `dist/`; `pnpm preview` serves that build locally. See the [repository overview](../README.md) and [architecture](../ARCHITECTURE.md) for the full system description.
