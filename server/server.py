import asyncio
import json
import os
import uuid

import websockets
from persistence import Store

store = Store(os.environ.get("CHAT_DB"))
online = {}

def active_connections():
    return sum(len(s) for s in online.values())

async def send(ws, obj):
    try:
        await ws.send(json.dumps(obj, ensure_ascii=False))
    except websockets.exceptions.ConnectionClosed:
        pass

def parse(raw):
    try:
        data = json.loads(raw)
        return data if isinstance(data, dict) else {}
    except (json.JSONDecodeError, TypeError):
        return {}

async def deliver(envelope, origin_ws):
    sender, recipient = envelope["sender"], envelope["recipient"]
    targets = set()
    if recipient == "all":
        for socks in online.values():
            targets |= socks
    else:
        targets |= online.get(recipient, set())
        targets |= online.get(sender, set())
    targets.discard(origin_ws)
    await asyncio.gather(*(send(ws, envelope) for ws in targets))

async def authenticate(ws):
    async for raw in ws:
        data = parse(raw)
        kind = data.get("type")
        user = str(data.get("username", "")).strip()
        password = data.get("password", "")
        if kind == "ping":
            await send(ws, {"type": "pong"})
        elif kind == "register":
            ok, reason = store.register(user, password)
            if ok:
                return user
            await send(ws, {"type": "auth_error", "reason": reason})
        elif kind == "login":
            if store.verify(user, password):
                return user
            await send(ws, {"type": "auth_error", "reason": "Wrong username or password"})
        else:
            await send(ws, {"type": "auth_error", "reason": "Please log in first"})
    return None

async def handle_chat(ws, user, data):
    msg_id = str(data.get("id") or uuid.uuid4())
    recipient = str(data.get("recipient", "all"))
    text = data.get("text", "")
    if not isinstance(text, str):
        await send(ws, {"type": "nack", "id": msg_id, "reason": "text must be a string"})
        return
    if recipient != "all" and not store.user_exists(recipient):
        await send(ws, {"type": "nack", "id": msg_id, "reason": f"Unknown user '{recipient}'"})
        return

    is_new, row = store.save_message(msg_id, user, recipient, text)
    await send(ws, {"type": "ack", "id": msg_id, "ts": row["ts"]})
    if not is_new:
        print(f"[DUPLICATE] id={msg_id} ignored (re-acked)")
        return
    envelope = {"type": "chat", "id": row["id"], "sender": row["sender"],
                "recipient": row["recipient"], "text": row["text"], "ts": row["ts"]}
    print(f"[MSG] {envelope}")
    await deliver(envelope, ws)

async def handle_client(ws):
    user = None
    try:
        user = await authenticate(ws)
        if user is None:
            return
        online.setdefault(user, set()).add(ws)
        print(f"[CONNECT] {user} | Active connections: {active_connections()}")
        await send(ws, {"type": "auth_ok", "username": user})
        await send(ws, {"type": "history", "messages": store.history(user)})

        async for raw in ws:
            data = parse(raw)
            kind = data.get("type")
            try:
                if kind == "chat":
                    await handle_chat(ws, user, data)
                elif kind == "delivered":
                    store.mark_delivered(str(data.get("id")), user)
                elif kind == "ping":
                    await send(ws, {"type": "pong"})
            except Exception as exc:
                print(f"[ERROR] {exc!r}")
    except websockets.exceptions.ConnectionClosed:
        print(f"[DISCONNECT] {user or 'unauthenticated client'} closed connection.")
    finally:
        if user:
            online.get(user, set()).discard(ws)
            if not online.get(user):
                online.pop(user, None)
        print(f"[CLEANUP] Active connections: {active_connections()}")

async def main():

    async with websockets.serve(handle_client, "0.0.0.0", 8765,
                                ping_interval=5, ping_timeout=5):
        print("Protocol 1 WebSocket server running on ws://0.0.0.0:8765")
        await asyncio.Future()

if __name__ == "__main__":
    asyncio.run(main())
