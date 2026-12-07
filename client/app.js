/* app.js - Student 4 UI. Key functions: sendText (encrypt + route), addMsg/render (per-thread logs),
   startWS / startMQTT (protocol adapters), runBench (Encrypted vs Unencrypted latency). */
const $ = (id) => document.getElementById(id);
const NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;
const S = { proto: 'ws', host: '', user: '', pass: '', client: null, mqtt: null, msgs: new Map(), threads: new Set(['all']),
            active: 'all', unread: {}, waiters: new Map(), firstSync: true, seen: new Set(), benchBusy: false };

// ---------- helpers ----------
function toast(t) { const el = $('toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), 3000); }
function setStatus(t) {
  $('status').textContent = t + ' [' + (S.proto === 'ws' ? 'WebSocket' : 'MQTT') + ']';
  $('dot').className = t.startsWith('Online') || t.startsWith('Connected') ? 'ok' : (/Offline|Fail|Disconn/.test(t) ? '' : 'wait');
  if (t.startsWith('Online') || t.startsWith('Connected')) { $('login').hidden = true; $('app').hidden = false; }
}
function plain(r) { // decrypted text, cached per message (cache cleared when the key changes)
  if (r._p === undefined) r._p = E2EE.isEncrypted(r.text) ? E2EE.decrypt(r.text) : r.text;
  return r._p;
}
const isBench = (r) => (plain(r) || '').startsWith('[bench]');

// ---------- message store + rendering ----------
function addMsg(m, quiet) {
  const old = S.msgs.get(m.id) || {};
  const mine = m.sender === S.user;
  const thread = m.recipient === 'all' ? 'all' : (mine ? m.recipient : m.sender);
  const ts = m.ts ? (m.ts < 1e12 ? m.ts * 1000 : m.ts) : Date.now();
  const r = Object.assign(old, { id: m.id, sender: m.sender, recipient: m.recipient, text: m.text, ts, mine, thread, pending: !!m.pending, _p: undefined });
  S.msgs.set(m.id, r); S.threads.add(thread);
  if (!old.id && !mine && !quiet && thread !== S.active && !isBench(r)) S.unread[thread] = (S.unread[thread] || 0) + 1;
  scheduleRender();
}
let rafId = 0;
function scheduleRender() { if (!rafId) rafId = requestAnimationFrame(() => { rafId = 0; render(); }); }
function render() {
  const nav = $('threads'); nav.innerHTML = '';
  for (const t of S.threads) {
    const b = document.createElement('button'); b.className = 'chip' + (t === S.active ? ' on' : '');
    b.textContent = t === 'all' ? '📢 Everyone' : '@' + t;
    if (S.unread[t]) { const i = document.createElement('i'); i.textContent = S.unread[t]; b.appendChild(i); }
    b.onclick = () => selectThread(t); nav.appendChild(b);
  }
  const nb = document.createElement('button'); nb.className = 'chip'; nb.textContent = '＋ New chat'; nb.onclick = newChat; nav.appendChild(nb);
  const log = $('log'), stick = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  log.innerHTML = '';
  const list = [...S.msgs.values()].filter((r) => r.thread === S.active && !isBench(r)).sort((a, b) => a.ts - b.ts);
  if (!list.length) { const e = document.createElement('div'); e.className = 'empty'; e.textContent = 'No messages yet'; log.appendChild(e); }
  for (const r of list) {
    const p = plain(r), d = document.createElement('div');
    d.className = 'b' + (r.mine ? ' me' : '') + (p === null ? ' bad' : ''); d.dir = 'auto';
    if (!r.mine && S.active === 'all') { const n = document.createElement('div'); n.className = 'n'; n.textContent = r.sender; d.appendChild(n); }
    const body = document.createElement('div'); body.textContent = p === null ? '🔒 Encrypted - wrong or missing key' : p; d.appendChild(body);
    const s = document.createElement('small');
    s.textContent = new Date(r.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + (E2EE.isEncrypted(r.text) ? ' 🔒' : '') + (r.pending ? ' ⏳' : (r.mine ? ' ✓' : ''));
    d.appendChild(s); log.appendChild(d);
  }
  if (stick) log.scrollTop = log.scrollHeight;
  $('lockBtn').textContent = E2EE.enabled ? '🔒' : '🔓'; $('encChk').checked = E2EE.enabled;
}
function selectThread(t) { S.active = t; S.unread[t] = 0; $('log').scrollTop = 1e9; render(); }
function newChat() {
  const n = (prompt('Username to chat with:') || '').trim();
  if (!NAME_RE.test(n) || n === S.user) return n && toast('Invalid username');
  S.threads.add(n); selectThread(n);
}

// ---------- encryption toggle ----------
function applyKey(k) {
  if (!k) return false;
  E2EE.setPassphrase(k); S.msgs.forEach((r) => (r._p = undefined)); return true;
}
function setEnc(on) {
  if (on && !E2EE.ready) { toast('Enter the shared key first'); on = false; }
  E2EE.enabled = on; render();
}

// ---------- sending ----------
/** Encrypt (if enabled) then hand to the active protocol. Returns a promise that resolves when acked. */
function sendText(recipient, text) {
  const wire = E2EE.enabled ? E2EE.encrypt(text) : text;
  return S.proto === 'ws' ? wsSend(recipient, wire) : mqttSend(recipient, wire);
}
function wsSend(recipient, wire) {
  return new Promise((res, rej) => {
    const id = S.client.send(recipient, wire);
    S.waiters.set(id, res); setTimeout(() => { if (S.waiters.delete(id)) rej(new Error('ack timeout')); }, 6000);
  });
}
function doSend() {
  const el = $('msg'), t = el.value;
  if (!t.trim()) return;
  sendText(S.active, t).catch((e) => toast(e.message)); el.value = ''; el.style.height = 'auto';
}

// ---------- Protocol 1: WebSocket (Student 1 server + Student 3 ChatClient) ----------
function startWS(register) {
  S.firstSync = true;
  S.client = new ChatClient({
    url: `ws://${S.host}:8765`,
    onMessage: (m, hist) => { if (hist && S.firstSync) setTimeout(() => (S.firstSync = false), 0); addMsg(m, hist && S.firstSync); },
    onStatus: setStatus,
    onAuthError: (reason) => showLogin(reason),
    onAck: (id) => { const r = S.msgs.get(id); if (r) { r.pending = false; scheduleRender(); } const w = S.waiters.get(id); if (w) { S.waiters.delete(id); w(); } },
    onError: (id, reason) => { toast('Rejected: ' + reason); const w = S.waiters.get(id); if (w) { S.waiters.delete(id); w(); } },
  });
  S.client.start(S.user, S.pass, register);
}

// ---------- Protocol 2: MQTT (Student 2 broker, same topics as mqtt_client.html) ----------
const histKey = () => 's4_mqtt_' + S.user;
function saveMqtt() {
  try {
    const arr = [...S.msgs.values()].slice(-300).map(({ id, sender, recipient, text, ts }) => ({ id, sender, recipient, text, ts }));
    localStorage.setItem(histKey(), JSON.stringify({ seen: [...S.seen].slice(-600), msgs: arr }));
  } catch (e) {}
}
function startMQTT() {
  try { const d = JSON.parse(localStorage.getItem(histKey()) || '{}'); S.seen = new Set(d.seen || []); (d.msgs || []).forEach((m) => addMsg(m, true)); } catch (e) {}
  const user = S.user;
  const c = S.mqtt = mqtt.connect(`ws://${S.host}:9001`, {
    clientId: 'csen503_' + user, clean: false, keepalive: 5, reconnectPeriod: 2000, connectTimeout: 5000,
    will: { topic: `chat/presence/${user}`, payload: JSON.stringify({ user, status: 'offline', ts: Date.now() }), qos: 1, retain: true },
  });
  c.on('connect', () => {
    setStatus('Connected as ' + user);
    c.subscribe('chat/all', { qos: 1 }); c.subscribe(`chat/private/${user}`, { qos: 1 });
    c.subscribe(`chat/ack/${user}`, { qos: 0 }); c.subscribe('chat/presence/+', { qos: 1 });
    c.publish(`chat/presence/${user}`, JSON.stringify({ user, status: 'online', ts: Date.now() }), { qos: 1, retain: true });
  });
  c.on('offline', () => setStatus('Offline - reconnecting...'));
  c.on('error', (e) => { if ($('app').hidden) showLogin('Broker error: ' + (e && e.message || 'check IP / port 9001')); });
  c.on('message', (topic, buf) => {
    let d; try { d = JSON.parse(buf.toString('utf8')); } catch (e) { return; }
    if (topic.startsWith('chat/presence/')) { const p = topic.split('/')[2]; if (p !== user && NAME_RE.test(p)) { S.threads.add(p); scheduleRender(); } return; }
    if (topic === `chat/ack/${user}`) { if (d.ts) c.publish('chat/metrics/rtt', JSON.stringify({ rtt_ms: Math.max(0, Date.now() - Number(d.ts)), sender: user })); return; }
    if (!d.id || S.seen.has(d.id)) return;
    S.seen.add(d.id);
    const priv = topic.startsWith('chat/private/');
    if (priv && d.sender !== user) c.publish(`chat/ack/${d.sender}`, JSON.stringify({ id: d.id, ts: d.ts }), { qos: 0 });
    addMsg(d, false); saveMqtt();
  });
}
function mqttSend(recipient, wire) {
  return new Promise((res, rej) => {
    const c = S.mqtt;
    if (!c || !c.connected) return rej(new Error('Offline - wait for reconnect'));
    const id = (crypto.randomUUID ? crypto.randomUUID() : `${S.user}-${Date.now()}-${Math.random()}`);
    const env = { type: 'chat', id, sender: S.user, recipient, text: wire, ts: Date.now() };
    c.publish(recipient === 'all' ? 'chat/all' : `chat/private/${recipient}`, JSON.stringify(env), { qos: 1 }, (err) => {
      if (err) return rej(err);
      if (recipient !== 'all' && recipient !== S.user) { S.seen.add(id); addMsg(env, true); saveMqtt(); }
      res();
    });
  });
}

// ---------- session control ----------
function stop() {
  if (S.client) { S.client.stopped = true; try { S.client.ws && S.client.ws.close(); } catch (e) {} S.client = null; }
  if (S.mqtt) { try { S.mqtt.end(true); } catch (e) {} S.mqtt = null; }
  S.msgs.clear(); S.threads = new Set(['all']); S.unread = {}; S.active = 'all'; S.seen = new Set(); S.waiters.clear();
}
function connect(register) {
  stop(); $('err').textContent = '';
  S.host = $('host').value.trim(); S.user = $('user').value.trim(); S.pass = $('pass').value;
  if (!S.host) return ($('err').textContent = 'Enter the server IPv4');
  if (!NAME_RE.test(S.user) || S.user.toLowerCase() === 'all') return ($('err').textContent = 'Invalid username');
  if (S.proto === 'ws' && !S.pass) return ($('err').textContent = 'Enter a password');
  if ($('key').value) applyKey($('key').value);
  $('me').textContent = S.user; $('protoSel').value = S.proto; setStatus('Connecting...');
  $('login').hidden = true; $('app').hidden = false;
  S.proto === 'ws' ? startWS(register) : startMQTT();
  render();
}
function showLogin(msg) { $('app').hidden = true; $('login').hidden = false; $('err').textContent = msg || ''; }

// ---------- benchmark: encrypted vs unencrypted, send -> server/broker ack ----------
const stat = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length, f = (v) => v.toFixed(2);
  return [n, f(a.reduce((x, y) => x + y, 0) / n), f(s[Math.floor(n / 2)]), f(s[Math.min(n - 1, Math.ceil(0.95 * n) - 1)]), f(s[0]), f(s[n - 1])]; };
async function runBench() {
  if (S.benchBusy) return;
  if (!E2EE.ready) return toast('Apply the shared key first');
  const n = Math.max(5, +$('bN').value || 30), size = Math.max(1, +$('bSize').value || 100);
  const body = 'x'.repeat(size), t = { plain: [], e2ee: [] }; S.benchBusy = true; $('bRun').textContent = 'Running...';
  const was = E2EE.enabled;
  try {
    for (let i = -3; i < n; i++) {           // 3 warm-up rounds, then n measured; modes interleaved so Wi-Fi drift hits both equally
      for (const mode of ['plain', 'e2ee']) {
        const t0 = performance.now(); E2EE.enabled = mode === 'e2ee';
        await sendText(S.user, `[bench] ${mode} ${i} ${body}`);   // time includes encryption cost
        if (i >= 0) t[mode].push(performance.now() - t0);
      }
    }
  } catch (e) { toast('Benchmark aborted: ' + e.message); }
  E2EE.enabled = was; S.benchBusy = false; $('bRun').textContent = 'Run benchmark';
  if (t.plain.length < 5) return;
  const sample = `[bench] e2ee 0 ${body}`; let t0 = performance.now(), ct;
  for (let i = 0; i < 100; i++) ct = E2EE.encrypt(sample); const encUs = (performance.now() - t0) * 10;
  t0 = performance.now(); for (let i = 0; i < 100; i++) E2EE.decrypt(ct); const decUs = (performance.now() - t0) * 10;
  const row = (m, a) => `| ${m} | ${stat(a).join(' | ')} |`;
  const md = [`Protocol: ${S.proto === 'ws' ? 'WebSocket' : 'MQTT'} | payload ${sample.length} chars | send->ack time (ms), includes encryption`,
    '| Mode | n | mean | median | p95 | min | max |', '|---|---|---|---|---|---|---|', row('Unencrypted', t.plain), row('AES-256 E2EE', t.e2ee),
    `Pure crypto cost: encrypt ${encUs.toFixed(0)} us, decrypt ${decUs.toFixed(0)} us per message; wire size ${sample.length} -> ${ct.length} chars`].join('\n');
  $('bres').textContent = md; $('bres').hidden = false; $('bCopy').hidden = false; console.log(md); window.lastBench = md;
  render();
}

// ---------- wiring ----------
$('protoSeg').onclick = (e) => { const p = e.target.dataset.p; if (!p) return; S.proto = p;
  [...$('protoSeg').children].forEach((b) => b.classList.toggle('on', b.dataset.p === p)); $('pass').hidden = $('regBtn').hidden = p !== 'ws'; };
$('goBtn').onclick = () => connect(false); $('regBtn').onclick = () => connect(true);
$('protoSel').onchange = () => { S.proto = $('protoSel').value; [...$('protoSeg').children].forEach((b) => b.classList.toggle('on', b.dataset.p === S.proto));
  $('pass').hidden = $('regBtn').hidden = S.proto !== 'ws'; if (S.proto === 'ws' && !S.pass) return showLogin('Enter your password to use WebSocket'); connect(false); };
$('send').onclick = doSend;
$('msg').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doSend(); } };
$('msg').oninput = (e) => { e.target.style.height = 'auto'; e.target.style.height = Math.min(110, e.target.scrollHeight) + 'px'; };
$('lockBtn').onclick = () => setEnc(!E2EE.enabled); $('encChk').onchange = (e) => setEnc(e.target.checked);
$('gear').onclick = () => ($('sheet').hidden = false); $('closeSheet').onclick = () => ($('sheet').hidden = true);
$('setKey').onclick = () => { if (applyKey($('key2').value)) { toast('Key applied'); render(); } };
$('bRun').onclick = runBench;
$('bCopy').onclick = () => { try { navigator.clipboard.writeText(window.lastBench); toast('Copied'); } catch (e) { $('bres').focus(); } };
$('host').value = location.hostname || '';
