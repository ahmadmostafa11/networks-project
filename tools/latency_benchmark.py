import argparse, asyncio, csv, json, statistics as st, time, uuid
import websockets

async def login(url, user):
    ws = await websockets.connect(url)
    await ws.send(json.dumps({"type": "register", "username": user, "password": "bench1234"}))
    while json.loads(await ws.recv()).get("type") != "history":
        pass
    return ws

async def wait_for(ws, typ, msg_id):
    while True:
        m = json.loads(await ws.recv())
        if m.get("type") == typ and m.get("id") == msg_id:
            return time.perf_counter()

async def main():
    p = argparse.ArgumentParser()
    p.add_argument("--url", default="ws://localhost:8765")
    p.add_argument("--n", type=int, default=50)
    p.add_argument("--sizes", type=int, nargs="+", default=[20, 200, 1000])
    args = p.parse_args()
    run = uuid.uuid4().hex[:6]
    a_name, b_name = f"benchA_{run}", f"benchB_{run}"
    a, b = await login(args.url, a_name), await login(args.url, b_name)
    rows, table = [], []
    for size in args.sizes:
        ack_ms, dlv_ms = [], []
        for i in range(args.n):
            mid = f"{run}-{size}-{i}"
            pkt = {"type": "chat", "id": mid, "recipient": b_name, "text": "x" * size}
            ra = asyncio.create_task(wait_for(a, "ack", mid))
            rb = asyncio.create_task(wait_for(b, "chat", mid))
            t0 = time.perf_counter()
            await a.send(json.dumps(pkt))
            ta, tb = await asyncio.gather(ra, rb)
            ack_ms.append((ta - t0) * 1000); dlv_ms.append((tb - t0) * 1000)
            rows.append([size, i, round(ack_ms[-1], 3), round(dlv_ms[-1], 3)])
        q = lambda xs: st.quantiles(xs, n=20)[18] if len(xs) >= 20 else max(xs)
        table.append((size, args.n, st.mean(dlv_ms), st.median(dlv_ms), q(dlv_ms), min(dlv_ms), max(dlv_ms), st.mean(ack_ms)))
    with open("latency_results.csv", "w", newline="") as f:
        w = csv.writer(f); w.writerow(["size_bytes", "msg_no", "ack_rtt_ms", "delivery_ms"]); w.writerows(rows)
    print("| Msg size (B) | n | Delivery mean (ms) | median | p95 | min | max | Ack RTT mean (ms) |")
    print("|---|---|---|---|---|---|---|---|")
    for s, n, mean, med, p95, mn, mx, ack in table:
        print(f"| {s} | {n} | {mean:.2f} | {med:.2f} | {p95:.2f} | {mn:.2f} | {mx:.2f} | {ack:.2f} |")

asyncio.run(main())
