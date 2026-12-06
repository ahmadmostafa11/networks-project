class ChatClient {
  constructor(opts) {
    this.opts = opts;
    this.ws = null; this.user = null; this.pass = null; this.registerFirst = false;
    this.authed = false; this.stopped = true;
    this.seen = new Set();
    this.pending = new Map();
    this.rtts = [];
    this.lastPong = 0; this.counter = 0;
    setInterval(() => this._tick(), 2000);
    window.addEventListener('online', () => this._reconnectNow());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this._reconnectNow(); });
  }

  start(username, password, register) {
    this.user = username; this.pass = password; this.registerFirst = !!register;
    this.stopped = false; this._open();
  }

  send(recipient, text) {
    const id = `${this.user}-${Date.now().toString(36)}-${(this.counter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const packet = { type: 'chat', id, sender: this.user, recipient, text };
    this.seen.add(id);
    this.pending.set(id, { packet, lastSent: 0, tries: 0 });
    this.opts.onMessage({ ...packet, ts: Date.now() / 1000, pending: true }, false);
    if (this.authed) this._transmit(id);
    return id;
  }

  avgRtt() { return this.rtts.length ? this.rtts.reduce((a, b) => a + b, 0) / this.rtts.length : null; }

  _status(t) { if (this.opts.onStatus) this.opts.onStatus(t); }
  _raw(obj) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj)); }

  _transmit(id) {
    const rec = this.pending.get(id);
    if (!rec || !this.authed) return;
    rec.tries += 1; rec.lastSent = Date.now();
    this._raw(rec.packet);
  }

  _open() {
    if (this.stopped) return;
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
    this._status('Connecting...');
    const ws = new WebSocket(this.opts.url);
    this.ws = ws;
    ws.onopen = () => {
      if (ws !== this.ws) return;
      this.lastPong = Date.now();
      this._raw({ type: this.registerFirst ? 'register' : 'login', username: this.user, password: this.pass });
      this.registerFirst = false;
    };
    ws.onmessage = (e) => { if (ws === this.ws) this._handle(JSON.parse(e.data)); };
    ws.onclose = () => {
      if (ws !== this.ws) return;
      this.authed = false;
      if (!this.stopped) this._status('Offline - reconnecting...');
    };
    ws.onerror = () => {};
  }

  _handle(m) {
    switch (m.type) {
      case 'auth_ok':
        this.authed = true; this._status('Online as ' + this.user);
        for (const id of this.pending.keys()) this._transmit(id);
        break;
      case 'auth_error':
        this.stopped = true; this.authed = false;
        if (this.ws) this.ws.close();
        if (this.opts.onAuthError) this.opts.onAuthError(m.reason);
        break;
      case 'history': for (const x of m.messages) this._receive(x, true); break;
      case 'chat': this._receive(m, false); break;
      case 'ack': {
        const rec = this.pending.get(m.id);
        if (rec) {
          const rtt = Date.now() - rec.lastSent;
          if (rec.tries === 1) this.rtts.push(rtt);
          this.pending.delete(m.id);
          if (this.opts.onAck) this.opts.onAck(m.id, rtt);
        }
        break;
      }
      case 'nack':
        this.pending.delete(m.id);
        if (this.opts.onError) this.opts.onError(m.id, m.reason);
        break;
      case 'pong': this.lastPong = Date.now(); break;
    }
  }

  _receive(m, fromHistory) {
    if (!m.id || this.seen.has(m.id)) return;
    this.seen.add(m.id);
    if (m.recipient === this.user && m.sender !== this.user) this._raw({ type: 'delivered', id: m.id });
    this.opts.onMessage(m, fromHistory);
  }

  _reconnectNow() { if (!this.stopped && !(this.ws && this.ws.readyState === 1)) { this.ws = null; this._open(); } }

  _tick() {
    if (this.stopped) return;
    if (this.ws && this.ws.readyState === 1) {
      if (Date.now() - this.lastPong > 7000) {
        const dead = this.ws; this.ws = null; this.authed = false;
        try { dead.close(); } catch (e) {}
        this._status('Offline - reconnecting...'); this._open(); return;
      }
      this._raw({ type: 'ping' });
      if (this.authed) for (const [id, rec] of this.pending) if (Date.now() - rec.lastSent > 3000) this._transmit(id);
    } else {
      if (this.ws && this.ws.readyState === 0) return;
      this.ws = null; this._open();
    }
  }
}
