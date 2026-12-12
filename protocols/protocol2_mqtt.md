# Protocol 2: MQTT over WebSockets Specification

## 1. Architecture & Transport Overview
Protocol 2 implements a publish/subscribe chat and telemetry architecture using **MQTT v3.1.1 over WebSockets** (`ws://<broker-ipv4>:9001`), hosted on an **Eclipse Mosquitto** broker (`server/custom.conf`) with disk-backed persistence enabled (`persistence true`, `autosave_interval 2`, `sys_interval 2`, `persistence_location ./mosquitto_data/`).

* **Web Client (`client/mqtt_client.html`):** Runs directly in desktop and mobile browsers using a locally bundled `mqtt.js` v5.10.1 library (`./vendor/mqtt.min.js`) so the application works on an isolated local hotspot without internet access.
* **Live Metrics Collector (`server/mqtt_metrics.py`):** Connects to the broker via `paho-mqtt` (`>=2.0`) and serves a real-time dashboard on `http://<broker-ipv4>:8080` using `ThreadingHTTPServer`.

---

## 2. Topic Hierarchy
The client validates usernames and recipients (`^[A-Za-z0-9_-]{1,32}$`, and `all` is reserved) before connecting or publishing, so a well-behaved client cannot inject MQTT wildcards (`+`, `#`) or extra topic levels. This check is client-side only (see Known Limits).

| Topic Pattern | QoS | Retained | Publisher(s) | Subscriber(s) | Purpose |
| :--- | :---: | :---: | :--- | :--- | :--- |
| `chat/all` | 1 | No | Any client | All clients, Metrics | Broadcast messages to every connected user |
| `chat/private/<username>` | 1 | No | Any client | `<username>` (by convention) | Private 1-to-1 messages, one topic per recipient |
| `chat/presence/<username>` | 1 | Yes | Client, Broker (LWT) | All clients, Metrics | Live `online` / `offline` status |
| `chat/ack/<sender>` | 0 | No | Private-message recipient | Original `<sender>` | Delivery echo, used for sender-side private RTT |
| `chat/metrics/rtt` | 0 | No | Any client | Metrics | Reports measured round-trip time (`rtt_ms`) |
| `$SYS/broker/clients/connected` | 0 | Yes | Broker | Metrics | Broker-side connection count (cross-check) |

---

## 3. Message Formats (UTF-8 JSON)
All payloads are UTF-8 JSON strings. JSON escaping preserves Arabic text, quotes, braces, backslashes, newlines and tabs exactly as typed, and each MQTT packet carries exactly one message, so messages are never merged or split.

```json
{
  "type": "chat",
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "sender": "phone-1",
  "recipient": "phone-2",
  "text": "مرحبا \"CSEN 503\"\nLine 2\twith tab",
  "ts": 1733529600123
}
```

| Field | Meaning |
| :--- | :--- |
| `type` | Always `"chat"`; the dashboard counts only this type |
| `id` | UUID v4 (`crypto.randomUUID`); used by receivers and the dashboard to drop duplicates |
| `sender` | Publisher's username (self-declared) |
| `recipient` | Username or `"all"`; matches the topic it is published to |
| `text` | Message body; the whole packet is limited by `message_size_limit 65536` bytes |
| `ts` | Sender's `Date.now()` in ms; only ever compared with the same device's clock |

**Other payloads**
* **Presence** (`chat/presence/<user>`, retained): `{"user", "status": "online" | "offline", "ts"}`. The client publishes `online` on every connect; the broker publishes the `offline` Last Will when the connection dies.
* **Ack** (`chat/ack/<sender>`): `{"id", "ts"}` where `ts` is the original message's `ts`. The sender computes `RTT = now - ts` on its own clock, so clock skew between devices does not matter.
* **RTT report** (`chat/metrics/rtt`): `{"rtt_ms", "sender"}`. Broadcast RTT comes from the sender receiving its own `chat/all` message; private RTT comes from the ack.

---

## 4. Session, Delivery and Reliability Rules
* **Persistent session:** client ID `csen503_<username>` with `clean: false`. The broker keeps subscriptions and queues QoS 1 messages while the client is offline (`max_queued_messages 5000`, `persistent_client_expiration 1d`), so missed messages arrive automatically after reconnect.
* **At-least-once + dedup:** QoS 1 may redeliver, so receivers drop repeated `id`s (persisted per username in `localStorage`) and the dashboard counts each `id` once. The result is no loss and no visible duplicates.
* **Failure detection:** `keepalive: 5` s, so the broker treats a silent client as dead after about 7.5 s, publishes its LWT, and the active-connection count drops.
* **Reconnect:** `reconnectPeriod` 2 s; on each connect the client re-subscribes and republishes `online`.
* **Same username twice:** the same client ID makes the broker disconnect the older session, so each device needs a unique username.
* **Local echo:** private messages are shown locally after the broker's PUBACK; broadcasts are shown when the client receives its own copy.
* **Dashboard presence:** retained presence replayed on subscribe is ignored (it can be stale after a broker restart); only live presence messages count. The `$SYS` count is shown beside it as a cross-check.

---

## 5. Difference from Protocol 1 (WebSocket + custom JSON)
| Aspect | Protocol 1 (WebSocket + JSON, `ws://<host>:8765`) | Protocol 2 (MQTT, `ws://<host>:9001`) |
| :--- | :--- | :--- |
| Transport | WebSocket straight to our own Python server | MQTT v3.1.1 inside WebSocket, to a Mosquitto broker |
| Framing | One WebSocket message = one JSON object | One MQTT packet = topic + JSON payload |
| Addressing | `recipient` field in the JSON; server code routes | Topic (`chat/all`, `chat/private/<user>`); broker routes, clients subscribe |
| Identity | Login with password; server sets `sender` | No login; `sender` is self-declared |
| Message types | `register`, `login`, `chat`, `delivered`, `ping` / `auth_ok`, `auth_error`, `history`, `chat`, `ack`, `nack`, `pong` | Only `chat` payloads (plus presence, ack and RTT payloads on their own topics) |
| Reliability | Client resends every 3 s until `ack`; server stores by `id`, re-acks repeats, delivers once | QoS 1 plus `id`-based dedup in clients and dashboard |
| Offline delivery | Stored in the database and sent as `history` at login | Persistent session (`clean: false`) queued by the broker |
| Presence / failure detection | Server tracks open sockets; ping every 5 s (timeout 5 s) | Last Will, retained presence, 5 s keepalive |
| Extra component | None | Mosquitto broker |

**Main difference:** in Protocol 1 our own server code implements routing, login and reliability; in Protocol 2 the MQTT standard and broker provide routing and reliability, and the client only picks topics and QoS.

---

## 6. Known Limits
* **No authentication:** `allow_anonymous true`, and no ACLs. Any client can subscribe to `chat/#` (the dashboard does), so private topics are private only by convention.
* **Spoofable identity:** `sender` is self-declared, and anyone can publish to `chat/ack/*` or `chat/metrics/rtt`.
* **Client-side validation only:** a modified client can bypass the username checks.
* **No transport encryption:** `ws://`, not `wss://`, so traffic is readable on the LAN.
* **Browser limits:** history and dedup IDs live in `localStorage` (last 200 messages and 500 IDs per username); background tabs and locked phones may pause keepalive and trigger a reconnect.
* **RTT metric:** values above 5 s are discarded as queued-offline messages; one-way latency is approximated as RTT/2.

---

## 7. Performance Evaluation (fill with measured data)
| Metric | Setup (msg size, clients, distance) | Samples | Result | Explanation |
| :--- | :--- | :---: | :--- | :--- |
| Latency (RTT, avg / p95) | _TODO_ | _10+_ | _TODO_ | _TODO_ |
| _TODO_ | _TODO_ | _TODO_ | _TODO_ | _TODO_ |
| _TODO_ | _TODO_ | _TODO_ | _TODO_ | _TODO_ |
