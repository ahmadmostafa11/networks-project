import os, sys, tempfile
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))
from persistence import Store

def check(name, cond):
    print(("PASS  " if cond else "FAIL  ") + name)
    if not cond: sys.exit(1)

d = tempfile.mkdtemp(); path = os.path.join(d, "t.db")
s = Store(path)
check("register works", s.register("alice", "secret1")[0])
check("duplicate username rejected", not s.register("alice", "other")[0])
check("bad username rejected", not s.register("a b", "secret1")[0] and not s.register("all", "secret1")[0])
check("correct password accepted", s.verify("alice", "secret1"))
check("wrong password rejected", not s.verify("alice", "wrong"))
check("unknown user rejected", not s.verify("nobody", "x"))
s.register("bob", "secret2")
raw = open(path, "rb").read() + (open(path + "-wal", "rb").read() if os.path.exists(path + "-wal") else b"")
check("password not stored in plain text", b"secret1" not in raw)

new1, _ = s.save_message("id-1", "alice", "bob", "hi")
new2, _ = s.save_message("id-1", "alice", "bob", "hi")
check("first save is new, retry is duplicate", new1 and not new2)
s.save_message("id-2", "bob", "alice", "he said \"x\" \\n {} | \u0645\u0631\u062d\u0628\u0627")
check("history has exactly 2 (no duplicates)", len(s.history("alice")) == 2)
check("special characters round-trip", s.history("alice")[1]["text"].startswith('he said "x" \\n'))
s.save_message("id-3", "alice", "all", "broadcast")
check("third user sees only 'all'", [m["id"] for m in s.history("carol")] == ["id-3"])
s.mark_delivered("id-1", "bob")
s.close()

s2 = Store(path)
check("history survives restart", [m["id"] for m in s2.history("bob")] == ["id-1", "id-2", "id-3"])
check("login survives restart", s2.verify("alice", "secret1"))
print("All store tests passed.")
