// Run: node tools/verify_e2ee.js   (checks client/e2ee.js against Node's built-in crypto)
const assert = require('assert'), nodeCrypto = require('crypto');
global.self = global;                         // e2ee.js expects a browser-like global
const E = require('../client/e2ee.js');
const PASS = 'team-secret';
function nodeKey(p) { let h = Buffer.from('csen503-e2ee:' + p); for (let i = 0; i < 10000; i++) h = nodeCrypto.createHash('sha256').update(h).digest(); return h; }
let n = 0; const ok = (name) => console.log('PASS', ++n, name);

E.setPassphrase(PASS);
for (const len of [0, 1, 15, 16, 17, 100, 1000]) {            // round trip, incl. block boundaries and unicode
  const m = ('مرحبا "q" \n'.repeat(len)).slice(0, len) || '';
  assert.strictEqual(E.decrypt(E.encrypt(m)), m);
}
ok('round trip at block boundaries + unicode');

const ct = E.encrypt('hello'); const raw = Buffer.from(ct.slice(5), 'base64');
const d = nodeCrypto.createDecipheriv('aes-256-cbc', nodeKey(PASS), raw.subarray(0, 16));
assert.strictEqual(Buffer.concat([d.update(raw.subarray(16)), d.final()]).toString(), 'hello');
ok('Node can decrypt our ciphertext (standard AES-256-CBC + PKCS7)');

const iv = nodeCrypto.randomBytes(16), c = nodeCrypto.createCipheriv('aes-256-cbc', nodeKey(PASS), iv);
const nodeCt = 'E2E1:' + Buffer.concat([iv, c.update('from node'), c.final()]).toString('base64');
assert.strictEqual(E.decrypt(nodeCt), 'from node'); ok('we can decrypt Node ciphertext');

assert.notStrictEqual(E.encrypt('same'), E.encrypt('same')); ok('fresh random IV: same plaintext -> different ciphertext');

let rejected = 0, trials = 300;                                 // wrong key must (almost) never yield text
for (let i = 0; i < trials; i++) { E.setPassphrase(PASS); const x = E.encrypt('message ' + i); E.setPassphrase('wrong' + i); if (E.decrypt(x) === null) rejected++; }
assert.ok(rejected >= trials - 2, `wrong key rejected ${rejected}/${trials}`); ok(`wrong key rejected ${rejected}/${trials}`);

E.setPassphrase(PASS); const good = Buffer.from(E.encrypt('padding test').slice(5), 'base64');
const bad = Buffer.from(good); bad[bad.length - 1] ^= 0xff;     // corrupt last block -> padding must fail
assert.strictEqual(E.decrypt('E2E1:' + bad.toString('base64')), null); ok('corrupted block rejected');
assert.strictEqual(E.decrypt('E2E1:@@notbase64@@'), null); assert.strictEqual(E.decrypt('E2E1:AAAA'), null); ok('malformed input returns null');
assert.strictEqual(E.decrypt('plain text'), 'plain text'); ok('unencrypted text passes through');
console.log('\nAll', n, 'checks passed');
