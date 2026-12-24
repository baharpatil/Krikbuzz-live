# Architecture & Walkthrough Deep Dive

## 1. High-Level System Architecture

```mermaid
flowchart TB
    Client["Mobile-First React PWA\n(WS Client + Service Worker + Voice + Push)"]
    LB["Load Balancer / Nginx (ip_hash)"]

    subgraph AppNodes["Stateless App Instances (Horizontal Scale-Out)"]
        N1["Node Instance 1\nExpress API + ws Hub + Simulator Leader"]
        N2["Node Instance 2\nExpress API + ws Hub + Standby Simulator"]
    end

    Redis[("Redis 7\nPub/Sub Channel + Leader Lease")]
    DB[("PostgreSQL / SQLite WAL\nAtomic seq + Matches + Balls + Predictions + Chat")]
    LLM["LLM Providers\n(Gemini / Groq / OpenRouter + Grounded Fallback)"]

    Client -- "HTTPS REST & /ws?matchId=demo&since=seq" --> LB
    LB --> N1
    LB --> N2
    N1 <-- "PUBLISH / SUBSCRIBE krikbuzz:match:events\nSET NX PX Lease" --> Redis
    N2 <-- "PUBLISH / SUBSCRIBE krikbuzz:match:events" --> Redis
    N1 <--> DB
    N2 <--> DB
    N1 -. "Async non-blocking commentary, moderation, Ask QA, summary" .-> LLM
    N2 -. "Async moderation, Ask QA" .-> LLM
    N1 --> Diag["Diagnostics & File Troubleshooter\n(/api/diagnostics)"]
    N2 --> Diag
```

---

## 2. Data Model

```mermaid
erDiagram
    USERS ||--o{ PREDICTIONS : places
    USERS ||--o{ CHAT_MESSAGES : sends
    MATCHES ||--o{ BALLS : records
    MATCHES ||--o{ PREDICTIONS : scopes
    MATCHES ||--o{ CHAT_MESSAGES : hosts
    MATCHES ||--o{ INNINGS_SUMMARIES : summarizes
    MATCHES ||--o{ PUSH_SUBSCRIPTIONS : notifies

    USERS {
        text id PK
        text email UK
        text name
        text role "fan | admin"
        text password_hash
        text created_at
    }

    MATCHES {
        text id PK "demo, ind-vs-aus"
        text status "live | completed"
        int max_overs
        int current_round
        int current_innings
        int latest_seq
        json scorecard_json
    }

    BALLS {
        text id PK
        text match_id FK
        int round
        int seq "UNIQUE(match_id, seq)"
        int innings
        int over_num
        int ball_in_over
        bool is_legal
        text extra_type "wide | noball | null"
        int runs
        bool is_wicket
        text commentary
        text commentary_source
    }

    PREDICTIONS {
        text id PK
        text match_id
        int round
        text user_id "UNIQUE(match_id, round, user_id, innings, over_num)"
        int innings
        int over_num
        text bucket "0-5 | 6-10 | 11+"
        text status "pending | scored"
        int points_awarded "10 | 3 | 0"
    }

    CHAT_MESSAGES {
        text id PK
        text match_id
        text user_id
        text text
        text created_at
    }
```

### Key Integrity Invariants
- **Strictly Monotonic Sequence (`seq`)**: `balls` enforces `UNIQUE (match_id, seq)` and `appendBallAndUpdateMatch` executes inside a database write transaction (`BEGIN IMMEDIATE` in SQLite, `SELECT ... FOR UPDATE` in Postgres). Even when `demo` loops across rounds, `seq` never resets backward so any reconnecting client holding `since = N` always catches up cleanly.
- **No Double Predictions**: `predictions` enforces `UNIQUE (match_id, round, user_id, innings, over_num)` at the storage layer, returning `409 Conflict` on duplicate attempts.
- **Over Locking**: Every delivery marks `startedOvers` immediately at ball 1 of an over (even if ball 1 is a wide or no-ball), locking predictions for that over on the server.

---

## 3. Walkthrough Deep Dives

### A. How a Reconnecting Fan Gets Missed Balls (Without Gaps, Duplicates, or Reordering)

A naive replay implementation either queries the DB before subscribing (missing balls delivered during the DB query) or subscribes first and queries DB after (delivering live balls out of order before replayed balls).

Krikbuzz Live uses a **Buffer-and-Drain Watermark** protocol in [`server/src/ws/hub.ts`](./server/src/ws/hub.ts):

1. Client disconnects at `seq = 50` and reconnects to `/ws?matchId=demo&since=50`.
2. **Immediate Room Registration (`state = 'replaying'`)**: Server inserts the socket into `rooms.get('demo')` right away with `lastSentSeq = 50` and `buffer = []`. Any live ball arriving from Pub/Sub during replay is pushed into `client.buffer` rather than written directly to the socket.
3. **Ordered DB Replay**: Server executes `SELECT * FROM balls WHERE match_id = 'demo' AND seq > 50 ORDER BY seq ASC` in paginated batches and streams each ball (`51, 52, 53...`) while advancing `lastSentSeq`.
4. **Deduplicated Buffer Drain**: Server drains `client.buffer` in order, forwarding only events where `event.seq > client.lastSentSeq` (eliminating any overlap between the DB snapshot and Pub/Sub).
5. **Live Mode**: `client.state` switches to `'live'`. Every outgoing ball still asserts `seq > lastSentSeq` as a safety invariant.

---

### B2. Long-Term Server Operations & File-Location Troubleshooter

To ensure Krikbuzz Live is maintainable in production long-term, [`server/src/services/diagnostics.ts`](./server/src/services/diagnostics.ts) + [`server/src/routes/diagnostics.ts`](./server/src/routes/diagnostics.ts) monitor:
- Database latency & schema readiness, Redis/local pubsub state, simulator tick heartbeat, AI provider probes, security (`JWT_SECRET`), and static VAPID keys.
- Runtime error ring buffer that parses stack frames to map failures back to the exact TypeScript source file (`server/src/...`) and line number, paired with actionable remediation steps surfaced in the Admin UI (`Server Health & File Fixes` tab).

---

### B. How We Stop the AI from Inventing Stats

In [`server/src/ai/qa.ts`](./server/src/ai/qa.ts) (`POST /api/matches/:id/ask`), four defensive layers ensure zero fabricated numbers:

1. **Deterministic Ground-Truth Snapshot (`buildMatchGroundTruth`)**: Before any LLM call, the server builds an authoritative JSON snapshot directly from persisted match state & ball records (batting table, bowling figures, pre-computed `topScorer`, `topWicketTaker`, `totalFours`, `totalSixes`, `runRate`, `recentBalls`). The LLM never computes raw totals from prose.
2. **Out-of-Scope Refusal Gate**: Questions asking for external/unsupported data (career averages, World Cup history, weather, umpires, future match winners) are intercepted before LLM invocation and answered with an explicit grounded refusal.
3. **Constrained Prompting**: When an LLM key is active, only `MATCH_FACTS` JSON is provided with strict system instructions prohibiting external recall or extrapolation.
4. **Post-LLM Numeric Verification Guard**: A regex extracts every number from the LLM's candidate response and verifies it exists in the set of numbers present in `MATCH_FACTS`. If any unverified/hallucinated number appears (or the LLM rejects a valid stat our deterministic engine knows), the LLM answer is discarded and replaced with the deterministic fact engine output.

Similarly, for **Ball Commentary (`M6a`)**, [`server/src/ai/commentary.ts`](./server/src/ai/commentary.ts) runs **asynchronously after** DB commit and WebSocket broadcast (zero blocking of the `<1s` ball stream), passes only the single ball's JSON, and validates that commentary text does not contradict `isWicket` or boundary runs.

---

### C. What Breaks First at 100,000 Concurrent Fans (and How to Scale It)

At **100,000 concurrent fans** watching one match simultaneously, here is the failure progression and mitigation plan:

| Bottleneck | What Breaks First at 100k | Root Cause | Production Mitigation |
|---|---|---|---|
| **1. Single-Process Socket & Event Loop Saturation** | A single Node process hits OS file-descriptor / epoll limits, TLS handshake CPU saturation, and GC pauses during 100k `ws.send()` loops per ball. | Even serializing JSON once, iterating 100,000 TCP sockets inside one event loop takes hundreds of milliseconds to seconds, delaying heartbeats & HTTP API calls. | Horizontally shard WebSocket termination across **20–50 stateless WS gateway pods** behind L4/L7 LB (`100k / 20 = 5k` sockets/pod), or use `uWebSockets.js` / Go / Rust fan-out workers. |
| **2. Database Write/Read Amplification on Reconnect Storm** | If a stadium network hiccup drops 30,000 mobile fans who reconnect simultaneously (`?since=seq`), 30k `SELECT ... FROM balls` queries hit Postgres at once. | Primary DB IOPS and connection pool (`max: 20`) exhaust immediately. | Cache the **hot recent ball window (last 200 balls)** in **Redis Streams / Sorted Set** (`ZRANGEBYSCORE`), serving 99% of reconnect replays straight from RAM without touching Postgres; route cold queries to read replicas. |
| **3. Redis Pub/Sub Fan-Out & Chat Broadcast Amplification** | Broadcasting every chat message from thousands of active chatters globally across one Redis channel creates `N_chat * N_nodes` traffic. | Single global channel `krikbuzz:match:events` sends all traffic to all nodes regardless of match subscription. | Partition channels **per match** (`krikbuzz:match:{id}:balls`, `krikbuzz:match:{id}:chat`), coalesce rapid chat bursts into 250ms micro-batches, and add Redis Cluster / Kafka for event fan-out. |
| **4. LLM API Rate Limits & Latency** | Running per-message LLM moderation on 2,000 chat msgs/sec or per-user Q&A spikes hits external provider TPM/RPM quotas (HTTP 429 from Gemini/Groq). | Synchronous/per-request external API calls don't scale linearly with fan count. | Keep fast local/ONNX toxicity classifier on-host (zero external quota), cache identical `Ask` questions (`top scorer`, `run rate`) for 1 ball epoch in Redis (`TTL = 3s`), and only invoke LLM on novel queries. |

---

## 4. Architectural Trade-Offs

| Decision | Chosen Approach | Alternative | Trade-Off Rationale |
|---|---|---|---|
| **Persistence** | Dual adapter: built-in `node:sqlite` (WAL) locally + `pg` (Postgres) when `DATABASE_URL` is set | Postgres-only or MongoDB | Zero-setup instant startup locally & in CI, while preserving ACID transactions (`FOR UPDATE`) and shared state across multi-node Docker/cloud deployments. |
| **WebSockets** | Native `ws` on same HTTP server (`/ws`) | Socket.IO | Lower framing overhead (~2 bytes vs Socket.IO packet/polling handshake), 100% compatible with standard raw WebSocket contract tests (`/ws?matchId=...&since=...`), and simpler multi-client load testing. |
| **Frontend Deployment** | React + Vite PWA compiled and served statically by Express on one origin | Separate Next.js server + API server | Eliminates cross-origin WS/cookie issues, deploys as a single container/URL (works smoothly in incognito), while supporting Vite proxy during local dev. |
| **Simulator Leader Election** | Redis Lua lease (`SET NX PX`) in multi-instance mode | Separate dedicated cron/worker service | Avoids running duplicate balls when scaling to 2+ identical app containers while automatically failing over if the leader container crashes. |
