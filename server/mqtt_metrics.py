import json
import time
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
import paho.mqtt.client as mqtt

active_users = {}
msg_timestamps = []
latencies_ms = []
total_messages = 0
lock = threading.Lock()

DASHBOARD_HTML = """<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <title>CSEN 503 - Live Server Metrics</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 600px; margin: 24px auto; padding: 0 16px; background: #0f172a; color: #f8fafc; }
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
    <div class="card"><div class="label">Active Connections</div><div id="conn" class="value">0</div></div>
    <div class="card"><div class="label">Throughput (msg/sec)</div><div id="tput" class="value">0.00</div></div>
    <div class="card"><div class="label">Avg End-to-End Latency</div><div id="lat" class="value">0.0 ms</div></div>
    <div class="card"><div class="label">Total Messages Routed</div><div id="tot" class="value">0</div></div>
  </div>
  <div class="users">
    <div class="label">Connected Users</div>
    <div id="userList">None</div>
  </div>
  <script>
    async function refreshStats() {
      try {
        const res = await fetch('/api/stats');
        const data = await res.json();
        document.getElementById('conn').textContent = data.active_connections;
        document.getElementById('tput').textContent = data.throughput_mps.toFixed(2);
        document.getElementById('lat').textContent = data.avg_latency_ms.toFixed(1) + ' ms';
        document.getElementById('tot').textContent = data.total_messages;
        document.getElementById('userList').textContent = data.users.length ? data.users.join(', ') : 'None';
      } catch (e) {}
    }
    setInterval(refreshStats, 1000);
    refreshStats();
  </script>
</body>
</html>
"""

def on_connect(client, userdata, flags, reason_code, properties=None):
    client.subscribe("chat/#", qos=1)

def on_message(client, userdata, msg):
    global total_messages
    now_ms = time.time() * 1000.0
    try:
        data = json.loads(msg.payload.decode("utf-8"))
    except Exception:
        return

    with lock:
        if msg.topic.startswith("chat/presence/"):
            user = data.get("user")
            status = data.get("status")
            if user:
                if status == "online":
                    active_users[user] = True
                else:
                    active_users.pop(user, None)
        elif data.get("type") == "chat":
            total_messages += 1
            now_sec = time.time()
            msg_timestamps.append(now_sec)
            if isinstance(data.get("ts"), (int, float)):
                lat = max(0.0, now_ms - float(data["ts"]))
                if lat < 60000:
                    latencies_ms.append(lat)
                    if len(latencies_ms) > 50:
                        latencies_ms.pop(0)

class MetricsHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def do_GET(self):
        if self.path == "/api/stats":
            now_sec = time.time()
            with lock:
                while msg_timestamps and now_sec - msg_timestamps[0] > 5.0:
                    msg_timestamps.pop(0)
                tput = len(msg_timestamps) / 5.0
                avg_lat = (sum(latencies_ms) / len(latencies_ms)) if latencies_ms else 0.0
                payload = json.dumps({
                    "active_connections": len(active_users),
                    "users": list(active_users.keys()),
                    "throughput_mps": tput,
                    "avg_latency_ms": avg_lat,
                    "total_messages": total_messages
                }).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(payload)
        else:
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(DASHBOARD_HTML.encode("utf-8"))

def main():
    mqtt_client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, transport="websockets")
    mqtt_client.on_connect = on_connect
    mqtt_client.on_message = on_message
    mqtt_client.connect("127.0.0.1", 9001, 60)
    mqtt_client.loop_start()

    server = HTTPServer(("0.0.0.0", 8080), MetricsHandler)
    print("Live MQTT Metrics Dashboard running at http://127.0.0.1:8080")
    server.serve_forever()

if __name__ == "__main__":
    main()
