# Krikbuzz Live frontend

React and Vite frontend for the existing Express API, written in JavaScript.

## Run locally

1. Copy `.env.example` to `.env`. The defaults use Vite's development proxy to
   forward `/api` and `/ws` to `http://localhost:3002`.
2. Install and start the frontend:

   ```sh
   pnpm install
   pnpm dev
   ```

Set `VITE_BACKEND_URL` when the backend runs at a different origin. For a
deployed frontend, `VITE_API_URL` can be set to the API origin and `VITE_WS_URL`
to the WebSocket origin. The admin simulation action is shown only when the
authenticated user returned by `/api/auth/me` has the `admin` role.

Match chat history is not available from the backend API, so this frontend
displays messages received by WebSocket while connected.
