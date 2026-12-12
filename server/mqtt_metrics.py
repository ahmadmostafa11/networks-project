"""CSEN 503 - Protocol 2 (MQTT) live metrics dashboard.

Subscribes to the broker over WebSockets and serves a dashboard on :8080.
Requires: paho-mqtt>=2.0
Run order: broker -> this script -> phones (see notes on retained presence).
"""
import json
import threading
import time
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import paho.mqtt.client as mqtt

BROKER_HOST, BROKER_PORT = "127.0.0.1", 9001
WINDOW_S = 5.0          # throughput window
RTT_MAX_MS = 5000       # larger RTTs = message queued while offline, not network latency

lock = threading.Lock()
active_users = {}                 # user -> True (from live presence messages)
msg_times = deque()               # arrival times of chat messages (throughput)
rtts = deque(maxlen=200)          # sender-side round-trip times, ms
seen_ids = deque(maxlen=2000)     # bounded dedup so QoS1 redeliveries aren't double counted
seen_set = set()
total_messages = 0
broker_clients = None             # from $SYS (includes this dashboard's own connection)

DASHBOARD_HTML = """<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <title>CSEN 503 - Live Server Metrics</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 640px; margin: 24px auto; padding: 0 16px; background: #0f172a; color: #f8fafc; }
    h2 { margin-bottom: 16px; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 16px; }
    .label { font-size: 13px; color: #94a3b8; margin-bottom: 6px; }
    .value { font-size: 28px; font-weight: 700; color: #38bdf8; }
    .users { margin-top: 16px; background: #1e293b; border-radius: 10px; padding: 16px; border: 1px solid #334155; }
  </style>
</head>
<body>
  <h2>Protocol 2 (MQTT) Live Server Metrics</h2>
  <div class="grid">
    <div class="card"><div class="label">Active Connections (presence)</div><div id="conn" class="value">0</div></div>
    <div class="card"><div class="label">Broker Sessions ($SYS, excl. dashboard)</div><div id="sys" class="value">-</div></div>
    <div class="card"><div class="label">Throughput (msg/sec, 5 s window)</div><div id="tput" class="value">0.00</div></div>
    <div class="card"><div class="label">Total Messages Routed</div><div id="tot" class="value">0</div></div>
    <div class="card"><div class="label">Avg Round-Trip (sender-side)</div><div id="rtt" class="value">-</div></div>
    <div class="card"><div class="label">Approx. One-Way (RTT / 2) &middot; p95 RTT</div><div id="ow" class="value">-</div></div>
  </div>
  <div class="users">
    <div class="label">Connected Users</div>
    <div id="userList">None</div>
  </div>
  <script>
    const ms = v => (v === null || v === undefined) ? '-' : v.toFixed(1) + ' ms';
    async function refreshStats() {
      try {
        const res = await fetch('/api/stats', { cache: 'no-store' });
        const d = await res.json();
        document.getElementById('conn').textContent = d.active_connections;
        document.getElementById('sys').textContent = d.broker_sessions === null ? '-' : d.broker_sessions;
        document.getElementById('tput').textContent = d.throughput_mps.toFixed(2);
        document.getElementById('tot').textContent = d.total_messages;
        document.getElementById('rtt').textContent = ms(d.avg_rtt_ms);
        document.getElementById('ow').textContent = ms(d.avg_one_way_ms) + ' · ' + ms(d.p95_rtt_ms);
        document.getElementById('userList').textContent = d.users.length ? d.users.join(', ') : 'None';
      } catch (e) {}
    }
    setInterval(refreshStats, 1000);
    refreshStats();
  </script>
</body>
</html>
"""


def first_time(msg_id):
    """True the first time an id is seen (bounded memory)."""
    if msg_id in seen_set:
        return False
    if len(seen_ids) == seen_ids.maxlen:
        seen_set.discard(seen_ids[0])
    seen_ids.append(msg_id)
    seen_set.add(msg_id)
    return True


def on_connect(client, userdata, flags, reason_code, properties=None):
    # After a (re)connect, presence knowledge may be stale (e.g. broker restarted
    # and LWTs never fired). Clients republish "online" on every connect, so reset.
    with lock:
        active_users.clear()
    client.subscribe([("chat/#", 1), ("$SYS/broker/clients/connected", 0)])


def on_message(client, userdata, msg):
    global total_messages, broker_clients
    topic = msg.topic

    if topic == "$SYS/broker/clients/connected":
        try:
            with lock:
                broker_clients = int(msg.payload.decode())
        except ValueError:
            pass
        return

    try:
        data = json.loads(msg.payload.decode("utf-8"))
    except Exception:
        return
    if not isinstance(data, dict):
        return

    with lock:
        if topic.startswith("chat/presence/"):
            # Retained presence replayed on subscribe can be a ghost (e.g. after a
            # broker restart with persistence on). Only trust live messages.
            if msg.retain:
                return
            user = topic.rsplit("/", 1)[1]          # identity from topic, not payload
            if data.get("status") == "online":
                active_users[user] = True
            else:
                active_users.pop(user, None)

        elif topic == "chat/metrics/rtt":
            rtt = data.get("rtt_ms")
            if isinstance(rtt, (int, float)) and 0 <= rtt <= RTT_MAX_MS:
                rtts.append(float(rtt))

        elif data.get("type") == "chat":
            mid = data.get("id")
            if mid and first_time(mid):
                total_messages += 1
                msg_times.append(time.time())


def build_stats():
    now = time.time()
    with lock:
        while msg_times and now - msg_times[0] > WINDOW_S:
            msg_times.popleft()
        samples = sorted(rtts)
        avg = sum(samples) / len(samples) if samples else None
        p95 = samples[min(len(samples) - 1, int(0.95 * len(samples)))] if samples else None
        return {
            "active_connections": len(active_users),
            "users": sorted(active_users),
            "broker_sessions": max(0, broker_clients - 1) if broker_clients is not None else None,
            "throughput_mps": len(msg_times) / WINDOW_S,
            "total_messages": total_messages,
            "avg_rtt_ms": avg,
            "avg_one_way_ms": avg / 2 if avg is not None else None,
            "p95_rtt_ms": p95,
            "rtt_samples": len(samples),
        }


class MetricsHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def _send(self, code, ctype, body):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/stats":
            self._send(200, "application/json", json.dumps(build_stats()).encode("utf-8"))
        elif self.path in ("/", "/index.html"):
            self._send(200, "text/html; charset=utf-8", DASHBOARD_HTML.encode("utf-8"))
        else:
            self._send(404, "text/plain", b"not found")


def main():
    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, transport="websockets")
    c.on_connect = on_connect
    c.on_message = on_message
    c.reconnect_delay_set(min_delay=1, max_delay=5)
    c.connect_async(BROKER_HOST, BROKER_PORT, 30)   # retries if the broker isn't up yet
    c.loop_start()

    server = ThreadingHTTPServer(("0.0.0.0", 8080), MetricsHandler)
    print("Live MQTT Metrics Dashboard running at http://127.0.0.1:8080")
    server.serve_forever()


if __name__ == "__main__":
    main()
