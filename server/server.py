import asyncio
import json
import websockets

connected_clients = set()


async def broadcast(payload_dict):
    """Send a JSON-encoded message to all currently connected clients."""
    if not connected_clients:
        return
    raw_json = json.dumps(payload_dict, ensure_ascii=False)
    # Copy set so a disconnect during iteration won't raise an error
    for client in list(connected_clients):
        try:
            await client.send(raw_json)
        except websockets.exceptions.ConnectionClosed:
            connected_clients.discard(client)


async def handle_client(websocket):
    connected_clients.add(websocket)
    print(f"[CONNECT] Active connections: {len(connected_clients)}")

    try:
        async for raw_message in websocket:
            try:
                data = json.loads(raw_message)
                # Ensure required fields exist with safe defaults
                envelope = {
                    "type": data.get("type", "chat"),
                    "sender": data.get("sender", "anonymous"),
                    "recipient": data.get("recipient", "all"),
                    "text": data.get("text", ""),
                }
            except json.JSONDecodeError:
                # Fallback if plain text was sent instead of JSON
                envelope = {
                    "type": "chat",
                    "sender": "anonymous",
                    "recipient": "all",
                    "text": raw_message,
                }

            print(f"[MSG] {envelope}")
            await broadcast(envelope)
    except websockets.exceptions.ConnectionClosed:
        print("[DISCONNECT] Client closed connection.")
    finally:
        connected_clients.discard(websocket)
        print(f"[CLEANUP] Active connections: {len(connected_clients)}")


async def main():
    async with websockets.serve(handle_client, "0.0.0.0", 8765):
        print("Protocol 1 WebSocket server running on ws://0.0.0.0:8765")
        await asyncio.Future()


if __name__ == "__main__":
    asyncio.run(main())