const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {EventEmitter}=require('node:events');
const {SessionManager}=require('../lib/sessions');const {RaymonBot}=require('../lib/bot');
const {Database}=require('../lib/database');
const tick=()=>new Promise(r=>setImmediate(r));
function memory(){const m=new Map();return {get:(k,d)=>m.has(k)?m.get(k):d,set:(k,v)=>m.set(k,v),increment(){}};}
class FakeBot{
 constructor(config,db){this.config=config;this.db=db;this.connected=false;}
 async start(){}
 async stop(){this.stopped=true;this.connected=false;}
}
function fixture(t,options={}){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'raymon-pair-'));const cleanups=[];
 const config={dataDir,authDir:path.join(dataDir,'main-auth'),ownerNumber:'12345678901',pairingNumber:'12345678901'};
 const db=memory(),manager=new SessionManager(config,db,FakeBot,{notificationDelayMs:0,...options});t.after(async()=>{await manager.stop();for(const cleanup of cleanups)await cleanup();fs.rmSync(dataDir,{recursive:true,force:true});});
 const sent=[],ctx={config,senderNumber:config.ownerNumber,jid:'request@g.us',sock:{sendMessage:async(jid,body)=>sent.push({jid,...body})}};
 manager.primary={sock:ctx.sock};return {config,db,manager,ctx,sent,cleanups};
}
function writeAuth(manager,number,registered){const dir=manager.authPath(number);fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'creds.json'),JSON.stringify({registered,test:'retained'}));return dir;}
test('main owner recovery skips online sessions and retries only saved sessions',async t=>{
 const {manager,ctx,db}=fixture(t);
 const [online,offline,loggedOut,recovered]=['2349163674897','2349163674898','2349163674899','2349163674900'];
 for(const number of [online,offline,loggedOut,recovered])writeAuth(manager,number,true);
 const rejected=manager.authPath(loggedOut),found=manager.authPath(recovered);
 fs.writeFileSync(path.join(rejected,'.logged-out'),'401');
 fs.writeFileSync(path.join(found,'creds.json'),JSON.stringify({registered:true,me:{id:`${recovered}:2@s.whatsapp.net`}}));
 db.set('paired.accounts',[online,offline,loggedOut]);
 await manager.create(online);await manager.create(offline);
 const onlineBot=manager.sessions.get(online).bot,offlineBot=manager.sessions.get(offline).bot;
 onlineBot.connected=true;let retries=0;
 onlineBot.retrySavedConnection=async()=>assert.fail('An online account must not be restarted');
 offlineBot.retrySavedConnection=async()=>{retries++;offlineBot.connected=true;};
 assert.equal((await manager.reconnect({...ctx,senderNumber:offline})).ok,false);
 assert.equal((await manager.reconnect({...ctx,sock:{}})).ok,false);
 const result=await manager.reconnect(ctx,{timeoutMs:0});
 assert.match(result.message,/Reconnected: 1\nAlready online: 1\nStill connecting: 1\nNeed pairing: 1/);
 assert.equal(retries,1);assert.ok(manager.sessions.has(recovered));
 assert.equal(manager.sessions.has(loggedOut),false);
 assert.equal(fs.readFileSync(path.join(rejected,'.logged-out'),'utf8'),'401');
});
test('simultaneous pair attempts reserve one account and enforce verified ownership',async t=>{
 const {manager,ctx}=fixture(t);const number='2349163674897';
 const [a,b]=await Promise.all([manager.pair(ctx,number),manager.pair(ctx,number)]);
 assert.equal(a.ok,true);assert.equal(b.ok,false);assert.equal(manager.sessions.size,1);
 assert.equal((await manager.pair({...ctx,senderNumber:'999'},'2349163674898')).ok,false);
 assert.equal((await manager.pair(ctx,'../auth')).ok,false);
});
test('code reaches originating group through the latest primary socket; connected state persists',async t=>{
 const {manager,ctx,db,sent}=fixture(t);const number='2349163674897';await manager.pair(ctx,number);
 const entry=manager.sessions.get(number);let staleCalls=0;ctx.sock={sendMessage:async()=>{staleCalls++;throw Error('old socket');}};
 await entry.bot.onPairCode('ABCD1234');assert.equal(staleCalls,0);assert.equal(sent[0].jid,ctx.jid);assert.match(sent[0].text,/ABCD1234/);
 entry.bot.connected=true;await entry.bot.onConnected();assert.deepEqual(db.get('paired.accounts'),[number]);assert.equal(entry.timer._destroyed,true);
 await entry.bot.onConnected();assert.equal(sent.length,2);
});
test('restore only reopens registered accounts; unregistered accounts remain available to .pair',async t=>{
 const {manager,ctx,db}=fixture(t);const a='2349163674897',b='2349163674898';
 writeAuth(manager,a,true);writeAuth(manager,b,false);db.set('paired.accounts',[a,b]);await manager.restore();
 assert.ok(manager.sessions.has(a));assert.equal(manager.sessions.has(b),false);
 assert.equal((await manager.pair(ctx,b)).ok,true);
 const entry=manager.sessions.get(b);assert.ok(entry.ctx);assert.ok(fs.readdirSync(path.dirname(manager.authPath(b))).some(x=>x.startsWith('auth.backup-')));
 assert.equal(fs.readFileSync(path.join(manager.authPath(a),'creds.json'),'utf8').includes('retained'),true);
});
test('401 stops just the rejected account; explicit retry archives only its auth',async t=>{
 const {manager,ctx,db,sent}=fixture(t);const a='2349163674897',b='2349163674898';
 const auth=writeAuth(manager,a,true);await manager.pair(ctx,a);await manager.pair(ctx,b);
 const first=manager.sessions.get(a);await first.bot.onLoggedOut();assert.ok(first.bot.stopped);assert.equal(manager.sessions.has(a),false);assert.ok(manager.sessions.has(b));
 assert.equal(db.get(`account.state:${a}`),'loggedOut');assert.match(sent.at(-1).text,/401/);assert.ok(fs.existsSync(auth));
 await manager.pair(ctx,a);assert.ok(fs.readdirSync(path.dirname(auth)).some(x=>x.startsWith('auth.backup-')));
 assert.ok(manager.sessions.has(a));
});
test('timeout and generation errors notify the chat and release reservations',async t=>{
 const {manager,ctx,sent}=fixture(t,{timeoutMs:10});const number='2349163674897';await manager.pair(ctx,number);
 await new Promise(r=>setTimeout(r,30));assert.equal(manager.sessions.has(number),false);assert.match(sent.at(-1).text,/no code could be delivered/);
 await manager.pair(ctx,number);const entry=manager.sessions.get(number);await entry.bot.onPairError('Code request failed. Retry .pair.');
 assert.equal(manager.sessions.has(number),false);assert.ok(entry.bot.stopped);assert.match(sent.at(-1).text,/Code request failed/);
});
test('separate databases and registered auth survive manager restart',async t=>{
 const {manager,ctx,config,cleanups}=fixture(t);const numbers=['2349163674897','2349163674898'];
 const root=await new Database(path.join(config.dataDir,'root.sqlite')).init();cleanups.push(()=>root.close());manager.db=root;
 for(const n of numbers){await manager.pair(ctx,n);const e=manager.sessions.get(n);e.db.set('owner-test',n);writeAuth(manager,n,true);e.bot.connected=true;await e.bot.onConnected();}
 await manager.stop();const restored=new SessionManager(config,root,FakeBot);cleanups.unshift(()=>restored.stop());await restored.restore();
 for(const n of numbers){const e=restored.sessions.get(n);assert.equal(e.db.get('owner-test'),n);assert.equal(e.bot.config.authDir,manager.authPath(n));assert.equal(e.bot.config.pairingNumber,n);}
 assert.notEqual(restored.sessions.get(numbers[0]).db,restored.sessions.get(numbers[1]).db);
});
function socketFixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'raymon-socket-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const bot=new RaymonBot({authDir:dir,ownerNumber:'12345678901',pairingNumber:'12345678901'},memory());t.after(()=>bot.stop());
 const sockets=[];let loads=0,saves=0;
 const state={creds:{registered:false}};
 bot.runtime={useMultiFileAuthState:async()=>{loads++;await tick();return {state,saveCreds:async()=>{await tick();saves++;}};},makeWASocket:()=>{
  const sock={ev:new EventEmitter(),ws:new EventEmitter(),sendMessage:async()=>({key:{id:'out'}}),requestPairingCode:async()=> 'TEST1234',end(){this.ended=true;}};sockets.push(sock);return sock;
 }};
 return {bot,sockets,state,loads:()=>loads,saves:()=>saves};
}
test('single socket initialization, 515 restarts flush auth and remove old listeners',async t=>{
 const {bot,sockets,loads,saves}=socketFixture(t);await Promise.all([bot.connect(),bot.connect(),bot.connect()]);assert.equal(sockets.length,1);
 const first=sockets[0];first.ev.emit('creds.update',{});
 await bot.onConnection({connection:'close',lastDisconnect:{error:{output:{statusCode:515}}}},first);
 clearTimeout(bot.reconnectTimer);bot.reconnectTimer=null;await bot.connect();
 assert.equal(loads(),1);assert.equal(saves(),1);assert.equal(sockets.length,2);assert.ok(first.ended);
 for(const event of ['creds.update','connection.update','messages.upsert','groups.update','group-participants.update'])assert.equal(first.ev.listenerCount(event),0);
 assert.equal(first.ws.listenerCount('CB:ack,class:message'),0);
 assert.equal(sockets[1].ev.listenerCount('connection.update'),1);
 await bot.onConnection({connection:'open'},first);assert.equal(bot.connected,false);
 await bot.onConnection({connection:'open'},sockets[1]);assert.equal(bot.connected,true);
 await bot.connect();assert.equal(sockets.length,2);
});
test('401 blocks all later open events and retries, preserving credentials',async t=>{
 const {bot,sockets}=socketFixture(t);await bot.connect();const sock=sockets[0];
 await bot.onConnection({connection:'close',lastDisconnect:{error:{output:{statusCode:401}}}},sock);
 await bot.onConnection({connection:'open'},sock);await bot.connect();bot.scheduleReconnect();
 assert.equal(bot.connected,false);assert.equal(sockets.length,1);assert.equal(bot.reconnectTimer,null);
 assert.ok(fs.existsSync(path.join(bot.config.authDir,'.logged-out')));
});
test('late pairing results from closed sockets are discarded; generation rejection is surfaced',async t=>{
 const {bot,sockets}=socketFixture(t);await bot.connect();const sock=sockets[0];let resolve;let codes=0,errors=0;
 bot.onPairCode=async()=>{codes++;};bot.onPairError=async()=>{errors++;};sock.requestPairingCode=()=>new Promise(r=>{resolve=r;});
 const request=bot.onConnection({qr:'ready'},sock);await bot.onConnection({connection:'close',lastDisconnect:{error:{output:{statusCode:515}}}},sock);resolve('LATE1234');await request;assert.equal(codes,0);
 clearTimeout(bot.reconnectTimer);bot.reconnectTimer=null;await bot.connect();
 sockets[1].requestPairingCode=async()=>{throw Error('secret that must never reach the chat');};
 await bot.onConnection({qr:'ready'},sockets[1]);assert.equal(errors,1);
});
test('requesting socket delivery failure releases pairing and reports failure without logging the code',async t=>{
 const {manager,ctx,db}=fixture(t);const number='2349163674897';await manager.pair(ctx,number);const entry=manager.sessions.get(number);
 manager.primary.sock={sendMessage:async()=>{throw Error('connection closed');}};
 await assert.rejects(entry.bot.onPairCode('PRIVATE1'),/notification/);
 await entry.bot.onPairError('Pairing notification failed.');
 assert.equal(manager.sessions.has(number),false);assert.equal(db.get(`account.state:${number}`),'notificationFailed');
});
test('restore skips persistent logout markers and main startup does not retry them',async t=>{
 const {manager,db}=fixture(t);const number='2349163674897',auth=writeAuth(manager,number,true);
 fs.writeFileSync(path.join(auth,'.logged-out'),'401');db.set('paired.accounts',[number]);await manager.restore();assert.equal(manager.sessions.size,0);
 const {bot,sockets}=socketFixture(t);fs.writeFileSync(path.join(bot.config.authDir,'.logged-out'),'401');await bot.start();assert.equal(sockets.length,0);assert.equal(bot.loggedOut,true);
});
test('three-account limit still holds during concurrent initialization',async t=>{
 const {manager,ctx}=fixture(t);const results=await Promise.all(['2349163674897','2349163674898','2349163674899','2349163674900'].map(n=>manager.pair(ctx,n)));
 assert.equal(results.filter(r=>r.ok).length,3);assert.equal(manager.sessions.size,3);
});
test('shutdown during auth loading never creates a late socket',async t=>{
 const {bot,sockets}=socketFixture(t);let release;bot.runtime.useMultiFileAuthState=()=>new Promise(r=>{release=r;});
 const connect=bot.connect();await tick();const stop=bot.stop();release({state:{creds:{registered:true}},saveCreds:async()=>{}});await Promise.all([connect,stop]);assert.equal(sockets.length,0);
});
test('full .pair mock flow requests code, survives 515 and restores registered sessions',async t=>{
 const {manager,ctx,db,sent,cleanups}=fixture(t);const {useMultiFileAuthState}=require('@whiskeysockets/baileys');
 class TestBot extends RaymonBot{
  constructor(config,database){super(config,database);this.runtime={useMultiFileAuthState,makeWASocket:options=>({
   ev:new EventEmitter(),ws:new EventEmitter(),sendMessage:async()=>({key:{id:'sent'}}),end(){},
   requestPairingCode:async number=>{assert.equal(number,'2349163674897');assert.equal(options.auth.creds.registered,false);return 'MOCK5678';}
  })};}
 }
 manager.Bot=TestBot;const number='2349163674897';assert.equal((await manager.pair(ctx,number)).ok,true);
 const bot=manager.sessions.get(number).bot;await bot.onConnection({qr:'ready'},bot.sock);assert.match(sent.at(-1).text,/MOCK5678/);
 bot.authState.creds.registered=true;bot.sock.ev.emit('creds.update',{});
 await bot.onConnection({connection:'close',lastDisconnect:{error:{output:{statusCode:515}}}},bot.sock);
 clearTimeout(bot.reconnectTimer);bot.reconnectTimer=null;await bot.connect();await bot.onConnection({connection:'open'},bot.sock);
 assert.equal(bot.connected,true);assert.deepEqual(db.get('paired.accounts'),[number]);await manager.stop();
 const restored=new SessionManager(manager.config,db,TestBot);cleanups.unshift(()=>restored.stop());await restored.restore();
 const next=restored.sessions.get(number).bot;assert.equal(next.authState.creds.registered,true);await next.onConnection({connection:'open'},next.sock);assert.equal(next.connected,true);
});
test('pairing request timeout reports an error instead of waiting indefinitely',async t=>{
 const {bot,sockets}=socketFixture(t);await bot.connect();let errors=0;
 bot.onPairError=async()=>{errors++;};sockets[0].requestPairingCode=()=>new Promise(()=>{});
 t.mock.timers.enable({apis:['setTimeout']});
 const pending=bot.onConnection({qr:'ready'},sockets[0]);t.mock.timers.tick(20001);await pending;t.mock.timers.reset();assert.equal(errors,1);
});
test('link completion racing expiry or a code-delivery error does not stop a connected account',async t=>{
 const {manager,ctx}=fixture(t,{timeoutMs:10});const number='2349163674897';let release;
 const original=manager.notify.bind(manager);manager.notify=async(entry,text)=>text.startsWith('Pairing timed out')?new Promise(r=>{release=r;}):original(entry,text);
 await manager.pair(ctx,number);const entry=manager.sessions.get(number);
 await new Promise(r=>setTimeout(r,30));assert.ok(release);entry.bot.connected=true;await entry.bot.onConnected();release();await tick();
 assert.equal(entry.bot.stopped,undefined);assert.equal(manager.sessions.has(number),true);
 await entry.bot.onPairError('late delivery error');assert.equal(entry.bot.stopped,undefined);
});
  
