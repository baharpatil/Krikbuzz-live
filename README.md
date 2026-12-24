# Krikbuzz Live 🏏

A real-time, mobile-first cricket match centre with live WebSocket ball-by-ball streaming, reconnect replay, over predictions & leaderboard, rate-limited & AI-moderated fan chat, grounded AI commentary & Q&A ("Ask the match"), Redis multi-instance scaling, Web Push wicket alerts, offline PWA scorecard support, voice Q&A, and a built-in Server Ops & File Troubleshooter portal.

---

## Table of Contents
1. [Quick Start (Zero Config Local)](#quick-start-zero-config-local)
2. [Getting the Website & Mobile/Desktop App (PWA)](#getting-the-website--mobiledesktop-app-pwa)
3. [Environment Configuration (`.env.example`)](#environment-configuration-envexample)
4. [Test Logins](#test-logins)
5. [Feature Status](#feature-status)
6. [Required API & WebSocket Contract](#required-api--websocket-contract)
7. [Long-Term Operations & File Troubleshooter](#long-term-operations--file-troubleshooter)
8. [Live Cloud Hosting & Multi-Instance Cluster](#live-cloud-hosting--multi-instance-cluster)
9. [Testing & Load Benchmark](#testing--load-benchmark)
10. [AI Usage Log](#ai-usage-log)

---

## Quick Start (Zero Config Local)

**Prerequisites:** Node.js `>= 22.0.0` and `npm`. (No external database or Redis required for local development — uses Node 22 built-in `node:sqlite` in WAL mode and an in-memory pub/sub bus by default.)

```bash
# 1. Install dependencies for server and client
npm run install:all

# 2. Optional: copy env template and add an LLM key (Gemini / Groq / OpenRouter)
cp .env.example .env

# 3. Build frontend PWA + backend TypeScript
npm run build

# 4. Start the production-style single server (serves API, WS /ws, and React PWA on port 3000)
npm start
```

Open **http://localhost:3000** (works immediately in an incognito window!).

For hot-reload development (Vite dev server on `:5173` proxying `/api` and `/ws` to `:3000`):
```bash
npm run dev
```

---

## Getting the Website & Mobile/Desktop App (PWA)

Krikbuzz Live ships as both a **live responsive website** and an **installable Progressive Web App (PWA)** — no separate app-store download required:

- **Website:** Open the live URL (or `http://localhost:3000` locally) in any browser (works in Incognito too).
- **Android (Chrome / Edge):** Click the **"Get App"** button in the top bar (or browser menu `⋮ → Install app` / `Add to Home screen`).
- **iPhone / iPad (Safari):** Tap **Share (`□↑`) → Add to Home Screen**.
- **Desktop (Chrome / Edge):** Click **"Get App"** or the install icon in the browser address bar to run Krikbuzz Live in its own standalone app window.
- **Offline Scorecard Mode:** Once opened online, the Service Worker (`client/public/sw.js`) caches the app shell, hashed assets, and `/api/matches*` data while `localStorage` keeps the latest synced scorecard & ball feed available offline.

---

## Environment Configuration (`.env.example`)

All configuration lives in `.env` (never committed). See [`.env.example`](./.env.example):

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP + WebSocket listen port |
| `INSTANCE_ID` | random ID | Node identifier for cluster health & Redis simulator lease |
| `JWT_SECRET` | dev fallback | HMAC secret for signing Bearer JWTs (set strong secret in prod!) |
| `DATABASE_URL` | unset | PostgreSQL connection string (`postgresql://...`). Leave empty for local SQLite |
| `SQLITE_PATH` | `./data/krikbuzz.db` | SQLite DB path resolved relative to repo root when `DATABASE_URL` is empty |
| `REDIS_URL` | unset | Redis URL (`redis://...`) enabling G1 multi-instance WS pub/sub & leader lease |
| `SIMULATOR_ENABLED` | `true` | Auto-runs active live match simulators |
| `SIMULATOR_INTERVAL_MS` | `2500` | Ball interval (clamped `<= 3000ms` for always-live `demo`) |
| `DEMO_MATCH_OVERS` | `5` | Overs per innings in the looping `demo` match |
| `AI_PROVIDER` | `auto` | `auto`, `gemini`, `groq`, `openrouter`, or `fallback` |
| `GEMINI_API_KEY` | unset | Optional Google Gemini API key |
| `GROQ_API_KEY` | unset | Optional Groq API key |
| `OPENROUTER_API_KEY` | unset | Optional OpenRouter API key |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | auto-generated | Static VAPID keys for persistent Web Push wicket alerts |

---

## Test Logins

Seeded automatically on startup (idempotent) for quick testing in any browser or incognito window:

| Role | Email | Password | Capabilities |
|---|---|---|---|
| **Admin** | `admin@krikbuzz.live` | `AdminPass123!` | Full fan features + `POST /api/matches/:id/simulate` + `POST /api/matches` + Server Ops & File Troubleshooter |
| **Fan 1** | `fan@krikbuzz.live` | `FanPass123!` | Predictions, Fan Chat, Ask the Match, Live WS |
| **Fan 2** | `rohit.fan@krikbuzz.live` | `FanPass123!` | Second fan account for testing leaderboard competition |

> You can also register new fan accounts via `POST /api/auth/signup` or the Sign Up tab — the server strictly enforces `role: "fan"` and ignores any client-supplied role field.

---

## Feature Status

### Mandatory Requirements
| ID | Requirement | Status | Implementation Highlights |
|---|---|---|---|
| **M1** | Auth & Roles | ✅ Done | Scrypt salted hashing, JWT Bearer tokens, server-side role DB verification (`fan` vs `admin`), privilege-escalation prevention on signup |
| **M2** | Live Feed & Scorecard | ✅ Done | Monotonic `seq` per ball, legal balls vs wides/no-balls, Free Hit rule, overs (`X.Y`), CRR, RRR, partnership, win odds, Manhattan over chart |
| **M3** | Realtime WS + Replay | ✅ Done | `/ws?matchId=<id>&since=<seq>` with Buffer-and-Drain Watermark preventing gaps, duplicates, or reordering; <50ms fan-out for 120+ clients |
| **M4** | Predictions & Leaderboard | ✅ Done | `0-5`, `6-10`, `11+` buckets; locks when over starts; `UNIQUE` constraint blocks double predictions; auto-scores 10 / 3 / 0 pts + live WS leaderboard |
| **M5** | Fan Chat + Rate Limit + AI Mod | ✅ Done | Real-time WS chat, sliding-window 5 msgs / 10s (`HTTP 429`), cricket-banter-aware AI & heuristic moderation (`HTTP 422`) |
| **M6** | AI Commentary & Ask the Match | ✅ Done | Non-blocking async 1-line commentary (`M6a`); strictly grounded Q&A with out-of-scope refusal gate + post-LLM numeric verifier (`M6b`) |
| **M7** | Product Quality & A11y | ✅ Done | Mobile-first UI, Night/Daylight/Calm themes, Krikku reactive mascot, No-Live-Match pavilion, Cricket 101 guide, ARIA roles, keyboard Esc/focus |

### Good to Have
| ID | Feature | Status | Implementation Highlights |
|---|---|---|---|
| **G1** | Redis Pub/Sub 2-Instance WS Scaling | ✅ Done | `RedisPubSubBus` (`ioredis`) + Lua lease lock for simulator leader election + Nginx `ip_hash` Docker Compose + 2-instance integration test |
| **G2** | AI Innings Summary (3 Highlights) | ✅ Done | Auto-generated & broadcast on innings completion (`InningsSummaryCard`), grounded in actual innings stats |

### Bonus Features
| Feature | Status | Implementation Highlights |
|---|---|---|
| **Push Notifications for Wickets** | ✅ Done | VAPID Web Push endpoints (`/api/push/*`), Service Worker `push` handler, + instant browser notification fallback on wickets |
| **Offline PWA Scorecard** | ✅ Done | `manifest.webmanifest` (PNG + SVG icons) + `sw.js` caching app shell, assets, & `/api/matches*` + `localStorage` snapshot |
| **Voice "Ask the Match"** | ✅ Done | Web Speech API (`SpeechRecognition`) voice microphone input + optional `speechSynthesis` spoken answers |

---

## Required API & WebSocket Contract

- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` `{ email, password, name }` → `201 { "token": "...", "user": { ... } }` (always `role: "fan"`)
- `POST /api/auth/login` `{ email, password }` → `200 { "token": "...", "user": { ... } }`
- `GET /api/matches` → `{ "matches": [...] }` (`demo` is always `matches[0]`)
- `GET /api/matches/:id/balls?since=<seq>` → `{ "balls": [...] }` (strictly `seq > since`, ascending)
- `WebSocket /ws?matchId=<id>&since=<seq>` → emits JSON `{ "type": "ball", "seq": <int>, ... }` (missed balls replayed in order before live balls)
- `POST /api/matches/:id/predictions` `{ innings, over, bucket }` (`"0-5" | "6-10" | "11+"`) → `201` (or `409` if locked / duplicate)
- `GET /api/matches/:id/leaderboard` → `{ "leaderboard": [...], "round": <int> }`
- `POST /api/matches/:id/chat` `{ text }` → `201` (or `429` if >5 msgs/10s, `422` if abusive)
- `POST /api/matches/:id/ask` `{ question }` → `{ "answer": "...", "grounded": true, "refused": <bool>, "source": "..." }`
- `POST /api/matches/:id/simulate` (Admin Bearer token required) → advances match (`{}`, `{ count }`, `{ action: "over" | "pause" | "resume" | "start_match" | "reset" }`, or custom delivery fields)

---

## Long-Term Operations & File Troubleshooter

Sign in as **Admin** (`admin@krikbuzz.live`) and open **Admin Director & Server Ops → Server Health & File Fixes** (or call `GET /api/diagnostics` with an Admin Bearer token) to inspect:

1. **Live Subsystem Checks:** Database latency & type, PubSub/Redis status, Ball Simulator heartbeat, AI Provider health (with a **Test AI Key** probe button), JWT security status, and VAPID Push readiness.
2. **Captured Runtime Errors with Exact File Locations:** Any error across DB, WebSocket, AI provider, Simulator, Push, or HTTP routes is captured with its exact source file & line (`server/src/ai/llmClient.ts`, `server/src/db/postgres.ts`, `server/src/ws/hub.ts`, etc.) plus plain-English remediation instructions.
3. **JSON Snapshot Export:** One-click `GET /api/diagnostics/export` backup download.

---

## Live Cloud Hosting & Multi-Instance Cluster

### Single-Node Cloud Deployment (Render / Railway / Fly.io)
- Use [`render.yaml`](./render.yaml) or [`Dockerfile`](./Dockerfile):
  - Build: `npm run install:all && npm run build`
  - Start: `npm start`
  - Healthcheck: `/api/health`
- Set `JWT_SECRET`, `DATABASE_URL` (PostgreSQL), static `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` (`npx web-push generate-vapid-keys`), and an optional LLM key (`GEMINI_API_KEY` / `GROQ_API_KEY`).

### 2-Instance Redis + Postgres Cluster (Docker)
```bash
docker compose up --build
```
Open **http://localhost:8080** — Nginx (`ip_hash`) load-balances across `app1` and `app2`, Redis Pub/Sub fans out every ball to clients on both nodes, and a Redis Lua lease ensures only one leader simulates active matches at a time.

---

## Testing & Load Benchmark

```bash
# Run unit tests, full REST+WS contract suite, and G1 2-instance Redis cluster test
npm test

# Run the 120-client concurrent WebSocket fan-out + 30-client reconnect replay benchmark
npm run test:load
```

---

## AI Usage Log

### Development-Time AI Assistance
- **Planning & Architecture:** Used AI coding assistant (Antigravity / Gemini) to design the Buffer-and-Drain WebSocket replay protocol, SQLite/Postgres dual storage abstraction, 4-layer Q&A grounding pipeline, diagnostics file-troubleshooter, and psychology-driven responsive cricket UI.
- **Implementation & Verification:** Used AI assistance to build and refine the TypeScript backend, React PWA frontend, unit/contract/cluster tests, and load benchmark; every build, unit test, contract test, load test, and live browser/PWA check was executed locally to verify correctness.

### Runtime AI Integration (in Krikbuzz Live)
- **Live Commentary (`M6a`):** Multi-provider LLM client (`Gemini` / `Groq` / `OpenRouter`) generates a 1-line description strictly from single-ball JSON asynchronously after WebSocket broadcast, with deterministic fallback.
- **Chat Moderation (`M5`):** Hybrid lexical/obfuscation filter + LLM classifier allowing cricket banter (`"killer yorker"`, `"murdered that ball"`) while blocking abuse (`HTTP 422`).
- **Ask the Match (`M6b`):** Grounded Q&A over live DB snapshots with refusal gate and post-LLM numeric verification guard.
- **Innings Summary (`G2`):** Generates 3 highlights upon innings completion from actual batting, bowling, and over-run records.
