# Krikbuzz Live backend

## Configuration

Copy `.env.example` to `.env`, set `DATABASE_URL`, and set `JWT_SECRET` to a
private random value of at least 32 characters. `PORT` defaults to `3002` and
`JWT_EXPIRES_IN` defaults to `1h`. Set `GEMINI_API_KEY` to enable moderation,
commentary, and Ask the Match; `GEMINI_MODEL` defaults to `gemini-2.5-flash`.
Database access uses PostgreSQL through `pg`. Redis Pub/Sub uses
`REDIS_URL` (defaults to `redis://localhost:6379`) only to distribute live
match events between backend instances.

Start local PostgreSQL and Redis with `docker compose up -d postgres redis`.
Run the SQL migrations with `pnpm migrate-up`, then start the server with
`pnpm dev`. `pnpm migrate-down` reverts the latest migration.

### Running two backend instances

Run each instance in a separate terminal from `server/`, using the same
`DATABASE_URL` and `REDIS_URL` but a different HTTP port:

```sh
PORT=3002 pnpm dev
PORT=3003 pnpm dev
```

Connect WebSocket clients to either instance. Start a simulation through either
instance; the persisted delivery is broadcast locally and published to Redis
for the other instance's local clients. Chat and commentary use the same event
channel. PostgreSQL remains the source of truth: reconnect replay reads stored
deliveries from `GET /api/matches/:id/balls?since=<seq>`.

## Authentication

- `POST /api/auth/signup` accepts `{ "email", "password", "name" }`.
- `POST /api/auth/login` accepts `{ "email", "password" }`.

Both return `{ "token", "user": { "id", "name", "email", "role" } }`.
New accounts always receive the `fan` role. Pass the token as
`Authorization: Bearer <token>` to authenticated endpoints.

- `GET /api/auth/me` returns the authenticated user.
- `GET /api/admin` requires the `admin` role.
- `POST /api/matches/:id/simulate` starts an asynchronous simulation and
  requires the `admin` role. It returns HTTP 202 with the match id. The match
  must exist with `status = 'scheduled'`.

## Match simulator and live scoreboard

`pnpm migrate-up` creates the match, delivery, prediction, and chat tables.
Each delivery receives a strictly increasing sequence number per match. To
create a match for simulation, insert the two team names and configured over
limit:

```sql
INSERT INTO matches (team_a_name, team_b_name, overs)
VALUES ('Falcons', 'Tigers', 20)
RETURNING id;
```

Then start the simulation with an admin token:

```sh
curl -i -X POST http://localhost:3002/api/matches/1/simulate \
  -H 'Authorization: Bearer <admin-token>'
```

Delivery events are stored in `balls`; running totals and current
run rate are stored in `match_innings`. Each delivery and its scoreboard update
are committed together. The simulator creates two innings and marks the match
`completed` after both innings finish. A match can only be started once.
Commentary is generated after persistence and delivery broadcast; if Gemini is
unavailable, the match continues and that ball's commentary remains unavailable.
The ball feed includes commentary when it has been generated, and WebSocket
clients may receive a later `{ "type": "commentary", "seq": 1,
"commentary": "..." }` event.

- `GET /api/matches` lists matches and their current innings scoreboard.
- `GET /api/matches/:id/balls?since=<seq>` returns `{ "balls": [] }` in
  ascending sequence order, after the optional sequence (defaults to `0`).
- `POST /api/matches/:id/predictions` accepts a fan's `{ "innings", "over",
  "bucket" }` prediction (`0-5`, `6-10`, or `11+`) before that over begins.
  Correct predictions score 10 points, adjacent buckets score 3, and other
  predictions score 0.
- `GET /api/matches/:id/leaderboard` returns users ranked by prediction points
  for that match.
- `GET /api/matches/:id/summary?innings=1` returns the stored summary for a
  completed innings, including PostgreSQL-derived statistics and three
  database-grounded highlights. Summary generation runs asynchronously after
  the innings finishes. An incomplete innings returns HTTP 409; a missing
  summary (for example, while generation is running or after a Gemini failure)
  returns HTTP 503.

## Match chat

Apply migrations with `pnpm migrate-up`, configure `GEMINI_API_KEY`, then send
a message with a fan's bearer token:

```sh
curl -i -X POST http://localhost:3002/api/matches/1/chat \
  -H 'Authorization: Bearer <fan-token>' \
  -H 'Content-Type: application/json' \
  -d '{"text":"What a brilliant six!"}'
```

Messages are trimmed and limited to 500 characters. Fans are limited to five
submissions per 10 seconds. Gemini moderation fails closed: flagged content
returns HTTP 422 and moderation outages return HTTP 503. Accepted messages are
stored before being broadcast as `{ "type": "chat", "message": { "id", "user",
"text", "createdAt" } }` to WebSocket clients subscribed to that match.

## Ask the Match

Authenticated users can ask about facts in a match's persisted innings and
deliveries:

```sh
curl -i -X POST http://localhost:3002/api/matches/1/ask \
  -H 'Authorization: Bearer <token>' \
  -H 'Content-Type: application/json' \
  -d '{"question":"How many runs has the batting team scored?"}'
```

Ask the Match uses Gemini to select relevant database facts; the response is
composed from those facts so generated answers cannot add unsupported match
statistics. If the stored data cannot answer, it returns an unavailable
message.
- `ws://localhost:3002/ws?matchId=<id>&since=<seq>` replays stored deliveries
  after `since` and then streams new committed deliveries as
  `{ "type": "ball", "seq": 1, "ball": { ... } }` messages. The sequence is
  per match; reconnect using the greatest `seq` received. A committed wicket
  also sends `{ "type": "wicket", "seq": 1, "batter", "bowler", "innings",
  "over", "ball", "score": { "runs", "wickets", "overs" } }` after its ball
  event.

Browser verification: open two tabs and run this in each console, replacing
the match id as needed. Start a simulation in another request; both tabs should
show each new ball. Reload one tab with its saved `since` value to check replay.

```js
const matchId = 1;
const since = Number(localStorage.getItem(`match-${matchId}-seq`) ?? 0);
const socket = new WebSocket(
  `ws://localhost:3002/ws?matchId=${matchId}&since=${since}`,
);
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.type === 'ball') {
    localStorage.setItem(`match-${matchId}-seq`, message.seq);
    console.log(message);
  }
};
```

Validation failures return HTTP 400, duplicate signup emails return HTTP 409,
invalid login credentials and missing or invalid tokens return HTTP 401, and
authenticated users without the required role receive HTTP 403. Error bodies
use `{ "message": "..." }`.

## Verification

Run the included tests with `pnpm test`. Example requests:

```sh
curl -i http://localhost:3002/api/auth/signup \
  -H 'Content-Type: application/json' \
  -d '{"email":"fan@example.com","password":"correct-horse-battery","name":"Fan User"}'

curl -i http://localhost:3002/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"fan@example.com","password":"correct-horse-battery"}'

curl -i http://localhost:3002/api/admin \
  -H 'Authorization: Bearer <token>'
```
