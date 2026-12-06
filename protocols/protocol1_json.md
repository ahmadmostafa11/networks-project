# Protocol 1: WebSocket + Custom JSON

## Transport & Framing
- **Transport:** WebSocket over TCP (`ws://<host>:8765`), carried over IPv4 on the local network.
- **Framing:** Each WebSocket message is a single UTF-8 JSON object string. JSON encapsulation preserves message boundaries automatically without needing custom line delimiters or length prefixes.

## JSON Message Schema
Every client-to-server and server-broadcast packet uses this structure:
```json
{
  "type": "chat",
  "sender": "phone-1",
  "recipient": "all",
  "text": "Hello"
}
