const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { executeCommand } = require('../lib/commands');
const { RaymonBot } = require('../lib/bot');
const { SessionManager } = require('../lib/sessions');
const { Database } = require('../lib/database');

const owner = '2348000000001';
const second = '2348000000002';
const linked = '2348000000003';
const lid = '502000000001@lid';
const pn = number => number + '@s.whatsapp.net';

function memory() {
  const data = new Map();
  return { get: (key, fallback) => data.has(key) ? data.get(key) : fallback,
    set: (key, value) => data.set(key, value), stat: () => 0, claimMessage: () => true, increment() {} };
}

test('either main owner can ban by reply and unban by number without replacing the linked socket', async t => {
  const config = { ownerNumber: owner, ownerNumber2: second, prefix: '.' };
  const directory = await mkdtemp(join(tmpdir(), 'raymon-access-'));
  const file = join(directory, 'main.sqlite');
  const mainDb = await new Database(file).init(), linkedDb = memory(), replies = [];
  t.after(async () => { mainDb.close(); await rm(directory, { recursive: true, force: true }); });
  const sessions = new SessionManager(config, mainDb, RaymonBot);
  const mainSocket = { user: { id: pn(owner) }, signalRepository: {
    lidMapping: { getPNForLID: async jid => jid === lid ? pn(linked) : null }
  } };
  sessions.primary = { sock: mainSocket };
  const linkedBot = new RaymonBot({ ownerNumber: linked, prefix: '.' }, linkedDb);
  const linkedSocket = { user: { id: pn(linked), lid }, sendMessage: async (jid, body) => replies.push({ jid, body }) };
  Object.assign(linkedBot, { sessions, sock: linkedSocket, connected: true });
  sessions.sessions.set(linked, { bot: linkedBot });
  const context = {
    config, db: mainDb, sock: mainSocket, sessions, senderNumber: second, sender: pn(second),
    quoted: { participant: lid }, logger: { error() {} }
  };
  assert.equal((await executeCommand({ ...context, senderNumber: linked, sender: pn(linked) }, 'ban')).ok, false);
  assert.equal((await executeCommand(context, 'ban', [owner])).ok, false);
  assert.equal((await executeCommand(context, 'ban')).ok, true);
  const reopened = await new Database(file).init();
  try { assert.equal(new SessionManager(config, reopened, RaymonBot).isBanned(linked, lid), true); }
  finally { reopened.close(); }
  assert.equal(await sessions.isSenderBanned('', lid, mainSocket), true);
  assert.equal(linkedBot.connected, true);
  const send = id => linkedBot.onMessages({ type: 'notify', messages: [{
    key: { id, fromMe: true, remoteJid: pn(linked) },
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: { conversation: '.ping' }
  }] }, linkedSocket);
  await send('during-ban');
  assert.equal(replies.length, 0);
  assert.equal((await executeCommand({ ...context, senderNumber: owner, sender: pn(owner) }, 'unban', ['+' + linked])).ok, true);
  assert.equal(linkedBot.sock, linkedSocket);
  await send('after-unban');
  assert.ok(replies.some(item => /Pong/.test(item.body.text || '')));
});

test('say cheese blocks only from the issuing account’s own linked socket', async () => {
  const config = { ownerNumber: owner, ownerNumber2: second }, calls = [];
  const sock = { user: { id: pn(second) }, updateBlockStatus: async (...args) => calls.push(args) };
  const ctx = { config, db: memory(), sock, senderNumber: second, sender: pn(second),
    message: { key: { fromMe: true } }, quoted: { participant: pn(linked) }, logger: { error() {} } };
  assert.equal((await executeCommand(ctx, 'say', ['cheese'])).ok, true);
  assert.deepEqual(calls, [[pn(linked), 'block']]);
  const remote = { ...ctx, senderNumber: owner, sender: pn(owner), message: { key: { fromMe: false } } };
  assert.equal((await executeCommand(remote, 'say', ['cheese', linked])).ok, false);
  assert.equal((await executeCommand(ctx, 'say', ['cheese', second])).ok, false);
  assert.equal(calls.length, 1);
});
