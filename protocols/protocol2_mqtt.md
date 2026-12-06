# Protocol 2: MQTT over WebSockets Specification

## 1. Architecture & Transport Overview
Protocol 2 implements a publish/subscribe chat and telemetry architecture using **MQTT v3.1.1 over WebSockets** (`ws://<broker-ipv4>:9001`), hosted on an **Eclipse Mosquitto** broker (`server/custom.conf`) with disk-backed persistence enabled (`persistence true`, `autosave_interval 2`, `sys_interval 2`, `persistence_location ./mosquitto_data/`).

* **Web Client (`client/mqtt_client.html`):** Runs directly in desktop and mobile browsers using a locally bundled `mqtt.js` v5.10.1 library (`./vendor/mqtt.min.js`) so the application works offline on an isolated local hotspot without internet access.
* **Live Metrics Collector (`server/mqtt_metrics.py`):** Connects to the broker via `paho-mqtt` (`>=2.0`) and serves a real-time monitoring dashboard on `http://<broker-ipv4>:8080` using `ThreadingHTTPServer`.

---

## 2. Topic Hierarchy & Access Isolation
Clients enforce strict username and recipient validation (`^[A-Za-z0-9_-]{1,32}$`) before connecting or publishing, preventing MQTT wildcard injection (`+`, `#`) or topic spoofing.

| Topic Pattern | QoS | Retained | Publisher(s) | Subscriber(s) | Purpose |
| :--- | :---: | :---: | :--- | :--- | :--- |
| `chat/all` | `1` | No | Any client | All clients, Metrics | Broadcast messages delivered to every connected user |
| `chat/private/<username>` | `1` | No | Any client | Only `<username>` | Private 1-to-1 messages isolated per recipient topic |
| `chat/presence/<username>` | `1` | Yes | Client / Broker LWT | All clients, Metrics | Tracks live `"online"` and `"offline"` user status |
| `chat/ack/<sender>` | `0` | No | Private recipient | Original `<sender>` | Lightweight echo acknowledgment for sender-side private RTT |
| `chat/metrics/rtt` | `0` | No | Sender client | Metrics dashboard | Reports clock-skew-free round-trip latency (`rtt_ms`) |

---

## 3. JSON Message Envelope & UTF-8 Framing
All chat payloads are encoded as UTF-8 JSON strings, preserving multi-byte characters (such as Arabic text), newlines (`\n`), tabs (`\t`), and quotation marks without delimiter collisions.

```json
{
  "type": "chat",
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "sender": "phone-1",
  "recipient": "phone-2",
  "text": "مرحبا \"CSEN 503\"\nLine 2\twith tab",
  "ts": 1733529600123
}