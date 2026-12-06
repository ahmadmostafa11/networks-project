## Additional Feature 1: User Registration & Persistent Message History  (Student 3)

**What it does**
- Users register with a username + password and log in from any phone; wrong passwords are rejected.
- Every accepted message is stored in an SQLite database (`server/chat.db`) before the server acknowledges it.
- On login the server sends the user's history (messages they sent, received, or sent to "all"), so a second device shows the full chat and a phone that was offline catches up automatically.

**How it works (main design decisions)**
- **Passwords:** random 16-byte salt + PBKDF2-HMAC-SHA256 (200,000 rounds); only salt and hash are stored, compared with `hmac.compare_digest`.
- **Message ID:** every message carries a client-generated unique `id`, the PRIMARY KEY of the `messages` table.
- **No loss (ack + retry):** the client keeps each message in a pending list and resends it every 3 s until it receives `{"type":"ack","id":...}`. The server sends the ack only after the row is committed (`synchronous=FULL`).
- **No duplicates:** `INSERT OR IGNORE` on the id means a retried message is stored once, re-acked, and not forwarded again. The client also keeps a set of seen ids, so history + live pushes never show a message twice.
- **Offline sync:** the client sends a ping every 2 s; if no pong for 7 s it drops the socket and reconnects, logs in again and receives history. Airplane mode therefore needs no manual refresh.
- **Closed sockets:** server pings every 5 s (timeout 5 s); a dead phone is removed from the active-connection count in about 10 s without affecting others.
- **Protocol additions (JSON):** `register`, `login`, `auth_ok`, `auth_error`, `history`, `chat` (+`id`,`ts`), `ack`, `nack`, `delivered`, `ping`/`pong`.

**Known limits**
- Unacked messages are kept in browser memory only; closing the tab before the ack loses them.
- History sync sends the newest 1000 messages (not incremental).
- Passwords/messages travel over plain `ws://` (no TLS) on the local network.
- Single SQLite file on the server laptop, no replication.

## Performance Metric: Message Latency  (Student 3)
- **Setup:** [FILL: server laptop model, Wi-Fi/hotspot, message sizes, n per size, protocol = WebSocket/JSON].
- **Method A (laptop only):** `tools/latency_benchmark.py`, two clients on the server laptop, n = 50 per size, one clock, so delivery latency (sender -> server+DB -> recipient) is exact. This is the server's processing floor.
- **Method B (real phone):** the test page shows the average ack round-trip (phone -> server -> DB -> ack), n >= 10 per condition; one-way delay is about RTT/2.

| Msg size (B) | n | Delivery mean (ms) | median | p95 | min | max |
|---|---|---|---|---|---|---|
| [FILL from benchmark output] | | | | | | |

| Phone condition | n | Avg ack RTT (ms) |
|---|---|---|
| Near the access point | 10+ | [FILL] |
| Far from the access point | 10+ | [FILL] |

- **Explanation:** [FILL: 2-3 bullets, e.g. laptop numbers are tiny because only DB write + loopback is involved (disk commit dominates); phone RTT is larger due to Wi-Fi, and grows with distance; message size barely matters for such small payloads].
