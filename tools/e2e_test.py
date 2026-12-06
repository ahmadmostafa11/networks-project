import asyncio, json, sys, uuid
import websockets

URL = sys.argv[1] if len(sys.argv) > 1 else "ws://localhost:8765"
RUN = uuid.uuid4().hex[:6]

def check(name, cond):
    print(("PASS  " if cond else "FAIL  ") + name)
    if not cond: sys.exit(1)

async def wait_for(ws, typ, timeout=3):
    async def loop():
        while True:
            m = json.loads(await ws.recv())
            if m.get("type") == typ: return m
    return await asyncio.wait_for(loop(), timeout)

async def connect(user, register=False, pw="pw1234"):
    ws = await websockets.connect(URL)
    await ws.send(json.dumps({"type": "register" if register else "login", "username": user, "password": pw}))
    first = json.loads(await ws.recv())
    if first["type"] != "auth_ok": return ws, first, None
    return ws, first, (await wait_for(ws, "history"))["messages"]

async def main():
    a, b_name = f"alice_{RUN}", f"bob_{RUN}"
    _, r, _ = await connect(a, False); check("login of unknown user rejected", r["type"] == "auth_error")
    wa, r, _ = await connect(a, True); check("register ok", r["type"] == "auth_ok")
    wb, r, _ = await connect(b_name, True); check("register second user", r["type"] == "auth_ok")
    _, r, _ = await connect(a, False, "wrongpw"); check("wrong password rejected", r["type"] == "auth_error")

    pkt = {"type": "chat", "id": f"dup-{RUN}", "recipient": b_name, "text": "once"}
    await wa.send(json.dumps(pkt)); await wa.send(json.dumps(pkt))
    got = await wait_for(wb, "chat"); check("bob received the message", got["text"] == "once")
    await wait_for(wa, "ack"); await wait_for(wa, "ack"); check("both sends acked", True)
    try:
        await wait_for(wb, "chat", 1); dup = True
    except asyncio.TimeoutError:
        dup = False
    check("no duplicate delivered", not dup)

    await wb.close()
    for i in range(3):
        await wa.send(json.dumps({"type": "chat", "id": f"off-{RUN}-{i}", "recipient": b_name, "text": f"m{i}"}))
        await wait_for(wa, "ack")
    wb, r, hist = await connect(b_name)
    ids = [m["id"] for m in hist]
    check("offline messages synced on reconnect", all(f"off-{RUN}-{i}" in ids for i in range(3)))
    check("history has no duplicate ids", len(ids) == len(set(ids)))

    await wa.send(json.dumps({"type": "chat", "id": f"bad-{RUN}", "recipient": "ghost_user_x", "text": "?"}))
    check("unknown recipient is nack-ed", (await wait_for(wa, "nack"))["id"] == f"bad-{RUN}")
    print("All end-to-end tests passed.")

asyncio.run(main())
