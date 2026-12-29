# FlowBoard

Collaborative Kanban board for managing tasks across teams. Built with Next.js, GraphQL, and real-time synchronization.

![Next.js](https://img.shields.io/badge/Next.js-16-black)
![TypeScript](https://img.shields.io/badge/TypeScript-5-blue)
![MongoDB](https://img.shields.io/badge/MongoDB-Atlas-green)

## What is FlowBoard?

FlowBoard is a task management tool where teams can organize work visually using a Kanban board. Cards move through columns (To Do, In Progress, Review, Done), and changes sync instantly across all connected users via WebSockets.

### Key Features

- **Drag-and-drop Kanban board** with customizable columns
- **Real-time collaboration** -- see changes from teammates instantly
- **Sprint management** -- create sprints, track burndown
- **Analytics dashboard** -- completed tasks per day, team workload distribution, velocity tracking
- **Authentication** with email and password
- **Board-level access control** -- only members can view and modify board data

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | Next.js 16 (App Router) |
| Language | TypeScript |
| Styling | Tailwind CSS, shadcn/ui |
| API | Apollo Server (GraphQL) |
| Database | MongoDB Atlas (Mongoose) |
| Real-time | Socket.io |
| Auth | NextAuth.js v4 (JWT) |
| State | Zustand |
| Drag & Drop | dnd-kit |
| Charts | Recharts |

## Getting Started

### Prerequisites

- Node.js 24 (LTS; pinned in `.nvmrc` and `package.json`)
- MongoDB: an Atlas cluster, or a local server that runs as a **replica set**. The app uses transactions, which a standalone server does not support. Atlas clusters are always replica sets. Locally: start `mongod --replSet rs0`, run `mongosh --eval "rs.initiate()"` once, and use `mongodb://localhost:27017/flowboard?replicaSet=rs0`.

### Setup

1. Clone the repo:

```bash
git clone https://github.com/akadrkoc/flowboard.git
cd flowboard
npm install
```

2. Copy the environment template and fill in your values:

```bash
cp .env.example .env.local
```

Required variables: `MONGODB_URI`, `NEXTAUTH_URL`, `NEXTAUTH_SECRET`. In production `TRUSTED_PROXY_HOPS` is also required, and `NEXTAUTH_SECRET` must be a random value of at least 32 characters (`openssl rand -base64 32`).

Optional: `PORT` (default `3000`), `GRAPHQL_RATE_LIMIT` (default `120` requests/min), `GRAPHQL_MAX_DEPTH` (default `10`), `SESSION_MAX_AGE_SECONDS` (default `604800` = 7 days).

3. Start the development server:

```bash
npm run dev
```

This starts both Next.js and the Socket.io server on port 3000. **Use this command for real-time collaboration** — mutations broadcast board updates through the custom server after GraphQL succeeds.

### Other Commands

```bash
npm run dev:next   # Next.js only — no WebSocket / server-authoritative real-time
npm run build      # Production build
npm run start      # Production server (Next.js + Socket.io)
npm run lint       # Run ESLint
npm run typecheck  # Run TypeScript
```

### Tests

```bash
npm test              # Unit tests + GraphQL authorization tests
npm run build         # Required before the two commands below
npm run test:server   # HTTP and WebSocket tests against dist/server.js
npm run test:e2e      # Playwright browser tests
```

Run `npx playwright install chromium` once before the first browser test. The two suites that use the compiled server test the last build, so build again after changing code.

The tests start their own temporary MongoDB replica set (the binary is downloaded on first use) and never use `MONGODB_URI`. If that variable is set to a non-local address, they refuse to start.

`tests/integration/authorization.test.ts` lists who may call each query and mutation. It fails when a new field is added to the schema without an entry there.

GitHub Actions runs all of this on every pull request, together with `npm audit` and CodeQL. Nothing is deployed from there.

## One active sprint per board

A unique index allows each board only one active sprint. The app creates it at startup, which fails (with a `[Sprint]` log line, the app keeps running) while a board already has several. To find such boards, set `MONGODB_URI` and run the read-only `node scripts/check-active-sprints.mjs`.

## Client IP and `TRUSTED_PROXY_HOPS`

Rate limits for anonymous requests, login, registration and WebSocket connections are counted per client IP. Behind a reverse proxy the socket address belongs to the proxy, so the server has to know how many proxies to trust:

- `0` (default outside production): ignore `X-Forwarded-For` and use the socket address.
- `N`: use the Nth `X-Forwarded-For` value from the right. Values further left can be forged by the client.

If the value is too low, all users share a proxy's IP and can be blocked together. If it is too high, clients can forge their IP. The server refuses to start in production when the variable is missing.

To measure the right value on your host:

1. Deploy with `TRUSTED_PROXY_HOPS=1` and `LOG_PROXY_HOPS=1`.
2. From your own machine, run `curl -s -o /dev/null https://YOUR-APP/login` a few times.
3. Read the log: `[proxy-hops] X-Forwarded-For values: K`. Only the count is logged, never an address.
4. Set `TRUSTED_PROXY_HOPS=K`, remove `LOG_PROXY_HOPS` and deploy again.

Measure again if you add or remove a CDN or proxy. `npm run dev:next` bypasses `server.ts`, so all clients share one IP there; do not use it for a public deployment.

## Roles

| Action | Owner | Member |
|--------|-------|--------|
| Cards, comments, subtasks | Yes | Yes |
| Add/rename/delete columns | Yes | No |
| Invite/remove members | Yes | Self-remove only |
| Rename/transfer/delete the board | Yes | No |
| Create/complete sprints | Yes | No |

## Project Structure

```
server.ts                    # Custom HTTP server (Next.js + Socket.io)
src/
  app/                       # Next.js App Router pages and API routes
    api/graphql/route.ts     # GraphQL endpoint
    api/auth/[...nextauth]/  # NextAuth handlers
    api/auth/register/       # Email/password registration
  components/                # React components
    Board.tsx                # Main board with drag-and-drop context
    KanbanColumn.tsx         # Single column
    KanbanCard.tsx           # Single card
    analytics/               # Charts and stats
  graphql/
    typeDefs.ts              # GraphQL schema
    resolvers.ts             # Query and mutation resolvers
    auth.ts                  # Auth helpers and input validation
  models/                    # Mongoose schemas (Board, Column, Card, User, Sprint, Comment, Invitation)
  store/
    boardStore.ts            # Zustand store with optimistic updates
  lib/
    socket.ts                # Socket.io client
    graphqlFetch.ts          # Lightweight GraphQL client
    auth.ts                  # NextAuth configuration
```

## Security

All GraphQL queries and mutations require authentication. Board data is scoped to members only — users can only access boards they own or have been invited to. Input validation is enforced on all user-submitted data (including due dates and card move indices). Socket.io connections are authenticated via JWT and board membership is verified before joining rooms. Real-time updates are broadcast server-side only after successful GraphQL mutations (`npm run dev` or `npm start`). Removing a member closes the board in all of their open tabs, and a connection ends together with its session. WebSocket connections from other origins are rejected; each user can have 10 connections, each with up to 5 boards.

Login allows 50 attempts per IP and 10 failures per IP and email every 15 minutes; registration allows 10 per IP every hour. Request bodies are limited to 1 MB, and one GraphQL request can contain at most 5 mutations or 10 queries and 1,000 tokens.

Response headers include Content-Security-Policy, HSTS, and related hardening headers. JWT sessions expire after `SESSION_MAX_AGE_SECONDS` (default 7 days) and are re-validated against the database on each request.

Board structure changes (columns, sprints, membership) are restricted to the board owner. Sensitive owner actions and account events are recorded in the `AuditLog` collection. [SECURITY.md](SECURITY.md) explains sessions and invitations and lists the known limits. See [Tests](#tests) for the regression checks.

## License

MIT
