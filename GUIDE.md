# Student 3 - Step-by-step guide (beginner friendly)

## 0. What you are adding
Files in this folder map onto the team repo like this:
| This folder | Goes to repo path | New or changed |
|---|---|---|
| server/persistence.py | server/persistence.py | NEW |
| server/server.py | server/server.py | CHANGED (Student 1's file, see step 2) |
| client/reliability.js | client/reliability.js | NEW |
| client/persistence_test.html | client/persistence_test.html | NEW |
| tools/*.py | tools/ | NEW |
| docs/student3_pdf_section.md | docs/ | NEW (your PDF part) |

## 1. One-time setup
1. Install Python 3.10+ from python.org. On Windows tick **"Add python.exe to PATH"**.
2. Install Git (git-scm.com) and make sure you can open your team's GitHub repo.
3. Open a terminal (Windows: Start -> "cmd"; Mac: Terminal) and run:
   `pip install websockets`
4. Clone the team repo: `git clone <your-team-repo-url>` then `cd <repo-folder>`.
5. Create your own branch: `git checkout -b student3-persistence`

## 2. Add the files (and tell Student 1!)
1. Copy the files into the repo folders from the table above.
2. `server/server.py` already exists (Student 1's). My version keeps their broadcast idea and port 8765, but adds login, routing and the database. **Message Student 1 before pushing** and say: "I replaced the handler in server.py; the new parts are the authenticate, handle_chat and deliver functions and the history sync. Please merge any changes you made." If Student 2 adds metrics, they only need to read `active_connections()`.
3. Old `client/test.html` will no longer connect, because the server now requires login. Use `client/persistence_test.html` until Student 4's UI is ready; Student 4 can reuse `ChatClient` from `reliability.js`.
4. Add `chat.db`, `chat.db-wal`, `chat.db-shm`, `latency_results.csv` to `.gitignore`.

## 3. Test it (5 minutes)
1. Store test (no server needed): `python tools/test_persistence.py` -> must print "All store tests passed."
2. End-to-end test with a throwaway database:
   - Terminal 1 (Mac/Linux): `CHAT_DB=/tmp/e2e.db python server/server.py`
     Windows cmd: `set CHAT_DB=e2e.db` then `python server\server.py`
   - Terminal 2: `python tools/e2e_test.py`  -> every line PASS.
   - Stop the server with Ctrl+C.

## 4. Run on real phones
1. Find the laptop's IP: Windows `ipconfig` (IPv4 Address), Mac `ipconfig getifaddr en0`.
2. Windows only: allow python through the firewall on **Private** networks (a popup appears the first time; click Allow).
3. Terminal 1: `python server/server.py` (real database now).
4. Terminal 2: `cd client` then `python -m http.server 8000`.
5. On each phone (same Wi-Fi/hotspot): open `http://<LAPTOP_IP>:8000/persistence_test.html`.
6. Register a user per phone (alice, bob, ...), then log in. In "send to" type the other username.

## 5. What to show the TA (maps to your rubric points)
- **Registration:** register, log in, try a wrong password -> rejected.
- **Second device:** log in as the same user on a laptop browser -> full history appears.
- **Restart:** stop the server (Ctrl+C), start it again, log in -> messages still there.
- **Offline sync:** phone B airplane mode -> phone A presses "Send 1..10" -> turn airplane mode off, do not touch the page -> messages 1..10 appear by themselves (within a few seconds).
- **No loss / no duplicates:** the numbered messages 1..10 show no gaps and no repeats.
- Tip: set phone auto-lock to 10 minutes first (the rubric asks for this).

## 6. Your performance metric (latency)
1. Laptop: `python tools/latency_benchmark.py --n 50 --sizes 20 200 1000` -> paste the table into `docs/student3_pdf_section.md`.
2. Phone: log in, press "Send 1..10" a few times near the router, note the avg ack RTT; repeat standing far away. Use n >= 10 for each.
3. Fill in the [FILL] parts and write 2-3 bullets explaining the numbers.

## 7. Commit like a team member (contribution is graded)
Make several small commits, not one big one:
```
git add server/persistence.py && git commit -m "Add SQLite persistence layer"
git add server/server.py && git commit -m "Add login, ack and history sync to server"
git add client tools && git commit -m "Add reliable client, tests and latency benchmark"
git add docs && git commit -m "Add Student 3 PDF section"
git push -u origin student3-persistence
```
Then open a Pull Request on GitHub (or ask a teammate to merge).

## 8. Oral defense cheat sheet (be able to say these in 1 minute)
- Why store before ack? So an acknowledged message can never be lost, even if the server crashes right after.
- How is a duplicate prevented? Message id is the PRIMARY KEY plus `INSERT OR IGNORE`; the client also remembers seen ids.
- How does a phone catch up? It reconnects, logs in, the server sends history, the client skips ids it already has.
- Why PBKDF2 with salt? Same password gives different hashes, and hashing is slow so guessing is expensive.
- Where is each piece? `persistence.py` (database), `server.py` `handle_chat` (ack + dedupe), `reliability.js` `_tick` (retry + reconnect).
