# CSEN 503 Chat Server (Protocol 1)

Python WebSocket server and JSON message protocol for the CSEN 503 real-time chat project.

## Files
* `server/server.py` — WebSocket server on port `8765` that reads JSON messages, broadcasts them, and cleans up disconnects
* `client/test.html` — Simple browser test page for sending and receiving messages
* `protocols/protocol1_json.md` — Protocol 1 format and rules


## JSON Format
Messages use UTF-8 JSON with these fields:
* `type` — Message type (default `"chat"`)
* `sender` — Sender name or ID (default `"anonymous"`)
* `recipient` — Target user or `"all"` (default `"all"`)
* `text` — Message text

Example:
```json
{
  "type": "chat",
  "sender": "phone-1",
  "recipient": "all",
  "text": "Hello"
}

**Team Members:**
* **Student 1:** Ahmad Mostafa(64-2966) — WebSocket Server & Custom JSON Protocol
* **Student 2:** Lana kayed(64-2673) — MQTT Broker & Traffic/Latency Monitoring
* **Student 3:** Noor farid (64-2242)— Persistence, Offline Queueing & Client Reliability
* **Student 4:** Mostafa Ayman (ID: 64-3220) — End-to-End Encryption (E2EE), Mobile Web UI & Benchmarking

A cross-device, mobile-friendly real-time chat application supporting dual transport protocols (**WebSocket** and **MQTT**), persistent message history with offline delivery, and client-side **AES-256 End-to-End Encryption (E2EE)**.

## System Architecture & Contributions
* **WebSocket Server & JSON Protocol (Ahmad Mostafa):** Full-duplex Python WebSocket server (`server/server.py` on port `8765`) handling custom UTF-8 JSON framing, session tracking, direct messaging, and `Everyone` broadcasts.
* **MQTT Broker & Metrics Monitoring (Noor Farid):** Mosquitto MQTT broker configured with TCP (`1883`) and WebSockets (`9001` via `server/custom.conf`), topic-based pub/sub routing, and broker traffic/latency monitoring (`server/mqtt_metrics.py`).
* **Persistence & Reliability (Lana Kayed):** User registration, database message history persistence, offline message queueing with automatic flush on reconnect, and client exponential backoff (`client/reliability.js`).
* **End-to-End Encryption & Mobile Web UI (Mostafa Ayman):** Client-side AES-256-CBC encryption (`client/e2ee.js`), responsive mobile/desktop web interface (`client/index.html`, `client/app.js`), live protocol switching, and an in-app latency benchmarking suite.

## Repository Structure
* `server/server.py` — WebSocket server (`8765`), user authentication, and persistent storage
* `server/custom.conf` — Mosquitto configuration enabling WebSockets on port `9001`
* `server/mqtt_metrics.py` — MQTT broker subscriber and latency/throughput logger
* `client/index.html` & `client/app.js` — Main mobile/desktop web UI with live WebSocket/MQTT switcher and benchmark runner
* `client/e2ee.js` — Standalone AES-256-CBC + SHA-256 key derivation module
* `client/reliability.js` — Reconnection backoff and offline delivery tracking
* `protocols/protocol1_json.md` — JSON wire framing specification

## End-to-End Encryption (E2EE) Design
* **Cipher & Mode:** **AES-256-CBC** with PKCS#7 padding and a fresh cryptographically random **16-byte IV** prepended to every message so identical plaintexts produce distinct ciphertexts.
* **Key Derivation:** **10,000 rounds of SHA-256** stretching the user's shared passphrase into a 256-bit symmetric key.
* **LAN HTTP Compatibility:** Implemented locally in browser JavaScript (`client/e2ee.js`) rather than relying on `window.crypto.subtle`, which browsers restrict on non-HTTPS LAN addresses (`http://192.168.x.x`).
* **Zero-Knowledge Relay:** Both the Python WebSocket server and Mosquitto MQTT broker only route opaque Base64 ciphertext; clients with a missing or mismatched key display `"🔒 Encrypted - wrong or missing key"`.

## How to Run (Windows LAN Demo)

1. **Install dependencies:**
   ```powershell
   pip install websockets paho-mqtt
   winget install EclipseFoundation.Mosquitto```

2. **Start all 4 services in separate terminals from the project root:**
   - **Terminal 1 (WebSocket + Persistence Server):**
     `py server/server.py`
   - **Terminal 2 (Mosquitto MQTT Broker):**
     `& "C:\Program Files\mosquitto\mosquitto.exe" -c server/custom.conf`
   - **Terminal 3 (MQTT Metrics Collector):**
     `py server/mqtt_metrics.py`
   - **Terminal 4 (Frontend Web Server):**
     `cd client` then `py -m http.server 8000`
   *(Note: If you downloaded the repo as a GitHub ZIP, run `cd networks-project-main` first in each terminal to step out of the outer wrapper folder.)*

3. **Connect devices on the same Wi-Fi:**
   - Check your laptop's IPv4 address using `ipconfig` and ensure the Windows network profile is set to **Private**.
   - Open `http://<YOUR_IPV4>:8000/index.html` on laptops and phones, enter `<YOUR_IPV4>` as the Server IP, log in, and set the same **Shared E2EE key** under `⚙`.

## Latency Benchmark (`N = 30`, `100-char` payload)

### WebSocket Protocol
- **Pure Crypto Cost:** Encrypt `53 µs`, Decrypt `140 µs` per message; wire payload expands from `115` to `197` chars (+71%).

| Mode | n | Mean (ms) | Median (ms) | p95 (ms) | Min (ms) | Max (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Unencrypted | 30 | 2.92 | 2.90 | 3.10 | 2.70 | 3.30 |
| AES-256 E2EE | 30 | 4.00 | 4.10 | 4.40 | 3.10 | 4.50 |

### MQTT Protocol
- **Pure Crypto Cost:** Encrypt `56 µs`, Decrypt `83 µs` per message; wire payload expands from `115` to `197` chars (+71%).

| Mode | n | Mean (ms) | Median (ms) | p95 (ms) | Min (ms) | Max (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Unencrypted | 30 | 1.15 | 0.80 | 3.50 | 0.50 | 5.50 |
| AES-256 E2EE | 30 | 1.39 | 1.00 | 3.40 | 0.50 | 3.40 |
