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


How to Run
Install websockets:

Bash
pip install websockets
Start the server from server/:

Bash
python server.py
(Optional) Start the test page server from client/:

Bash
python -m http.server 8000
Set the WebSocket URL in client/test.html to ws://<YOUR_IPV4>:8765 (check with ipconfig on Windows), make sure python.exe is allowed on Private networks in Windows Firewall, and open http://<YOUR_IPV4>:8000/test.html on devices on the same network.

Tested So Far
Laptop-to-phone connection over the same Wi-Fi

Special characters and JSON formatting

Multiple connected clients (up to 5) and clean disconnects
