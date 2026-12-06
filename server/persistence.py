import hashlib
import hmac
import os
import re
import sqlite3
import time

DEFAULT_DB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "chat.db")
PBKDF2_ROUNDS = 200_000
HISTORY_LIMIT = 1000
USERNAME_RE = re.compile(r"^[A-Za-z0-9_.-]{1,32}$")
RESERVED = {"all", "server", "anonymous"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    username TEXT PRIMARY KEY,
    salt     BLOB NOT NULL,
    pw_hash  BLOB NOT NULL,
    created  REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
    id        TEXT PRIMARY KEY,
    sender    TEXT NOT NULL,
    recipient TEXT NOT NULL,
    text      TEXT NOT NULL,
    ts        REAL NOT NULL,
    delivered INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_msg_recipient ON messages(recipient);
CREATE INDEX IF NOT EXISTS idx_msg_sender    ON messages(sender);
"""

def _hash(password: str, salt: bytes) -> bytes:
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ROUNDS)

class Store:
    def __init__(self, path=None):
        self.db = sqlite3.connect(path or DEFAULT_DB)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA synchronous=FULL")
        self.db.executescript(SCHEMA)

    def register(self, username, password):
        if not USERNAME_RE.match(username or "") or username.lower() in RESERVED:
            return False, "Invalid username (1-32 letters/digits/_ . -)"
        if not isinstance(password, str) or len(password) < 4:
            return False, "Password must be at least 4 characters"
        salt = os.urandom(16)
        try:
            with self.db:
                self.db.execute(
                    "INSERT INTO users(username, salt, pw_hash, created) VALUES (?,?,?,?)",
                    (username, salt, _hash(password, salt), time.time()))
        except sqlite3.IntegrityError:
            return False, "Username already taken"
        return True, ""

    def verify(self, username, password):
        row = self.db.execute("SELECT salt, pw_hash FROM users WHERE username=?",
                              (username,)).fetchone()
        if row is None or not isinstance(password, str):
            return False
        return hmac.compare_digest(_hash(password, row["salt"]), row["pw_hash"])

    def user_exists(self, username):
        return self.db.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone() is not None

    def save_message(self, msg_id, sender, recipient, text):
        with self.db:
            cur = self.db.execute(
                "INSERT OR IGNORE INTO messages(id, sender, recipient, text, ts) VALUES (?,?,?,?,?)",
                (msg_id, sender, recipient, text, time.time()))
        row = self.db.execute("SELECT * FROM messages WHERE id=?", (msg_id,)).fetchone()
        return cur.rowcount == 1, dict(row)

    def mark_delivered(self, msg_id, username):
        with self.db:
            self.db.execute("UPDATE messages SET delivered=1 WHERE id=? AND recipient=?",
                            (msg_id, username))

    def history(self, username, limit=HISTORY_LIMIT):
        rows = self.db.execute(
            """SELECT * FROM (
                   SELECT rowid AS rid, * FROM messages
                   WHERE sender=? OR recipient=? OR recipient='all'
                   ORDER BY ts DESC, rowid DESC LIMIT ?)
               ORDER BY ts, rid""", (username, username, limit)).fetchall()
        return [{"type": "chat", "id": r["id"], "sender": r["sender"], "recipient": r["recipient"],
                 "text": r["text"], "ts": r["ts"]} for r in rows]

    def close(self):
        self.db.close()
