const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Database}=require('../lib/database');
const {UpdateAlerts,UpdateUsers,accountId}=require('../lib/updates');
const {current,renderRelease}=require('../lib/releases');
const {executeCommand,commandMap,helpText}=require('../lib/commands');
const {RaymonBot}=require('../lib/bot');
async function fixture(t,options={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'raymon-updates-')),file=path.join(root,'main.sqlite');
 const db=await new Database(file).init(),sent=[],warnings=[];let clock=100000;
 const main={config:{ownerNumber:'11111111111',authDir:path.join(root,'auth'),prefix:'.'},db,connected:true,log:{warn:(...args)=>warnings.push(args),info(){},error(){}}};
 main.sock={user:{id:'11111111111:2@s.whatsapp.net',lid:'99999999999@lid'},sendMessage:async(jid,body,opts={})=>{sent.push({jid,...body,opts});return {key:{remoteJid:jid,id:opts.messageId}};}};
 const sessions={primary:main,sessions:new Map(),handlesSender:()=>false},service=new UpdateAlerts(sessions,db,{automatic:false,now:()=>clock,...options});sessions.updates=service;main.sessions=sessions;
 const extra=[];t.after(async()=>{await service.stop();for(const database of extra)database.close();db.close();fs.rmSync(root,{recursive:true,force:true});});
 const ctx=(number='22222222222',overrides={})=>({config:main.config,db,sock:main.sock,updates:service,sessions,sender:`${number}@s.whatsapp.net`,senderNumber:number,jid:`${number}@s.whatsapp.net`,isGroup:false,logger:{error(){},warn(){}},...overrides});
 return {root,file,db,main,sessions,service,sent,warnings,ctx,extra,advance:ms=>clock+=ms};
}
test('the current release notice includes its title, summary, update controls and limits',()=>{
 const text=renderRelease();assert.match(text,/ON by default/);assert.ok(text.includes(current.title));assert.ok(text.includes(current.summary));assert.match(text,/\.updatealerts off/);assert.match(text,/\.updates/);assert.match(text,/personal DMs/);assert.ok(text.length<=4000);
 for(const command of ['updates','updatealerts'])assert.ok(commandMap.has(command));
 assert.throws(()=>renderRelease({...current,id:'invalid release id'}));assert.throws(()=>renderRelease({...current,summary:'x'.repeat(5000)}));
 const filtered=renderRelease({...current,sections:[...current.sections,{heading:'Host setup',audience:'internal',lines:['OWNER_NUMBER_2']} ]});
 assert.doesNotMatch(filtered,/Host setup|OWNER_NUMBER_2/);
});
test('known owners are registered automatically and receive one private notice per release',async t=>{
 const f=await fixture(t);f.service.connected(f.main);assert.equal(f.service.store.users()[0].enabled,true);
 await f.service.run();assert.equal(f.sent.length,1);assert.equal(f.sent[0].jid,'11111111111@s.whatsapp.net');assert.ok(f.sent[0].caption.includes(current.title));
 f.service.connected(f.main);await f.service.run();await f.service.run();assert.equal(f.sent.length,1);
 assert.equal(f.service.store.notice(current.id,'11111111111@s.whatsapp.net').state,'sent');
});
test('fresh group command users register for DMs; invalid/denied commands do not register users',async t=>{
 const f=await fixture(t);f.db.set('mode','public');
 const ctx=f.ctx('22222222222',{jid:'group@g.us',isGroup:true});assert.equal((await executeCommand(ctx,'ping')).ok,true);
 assert.equal((await executeCommand(f.ctx('33333333333'),'mode',['private'])).ok,false);
 await executeCommand(f.ctx('44444444444'),'missing-command');
 await f.service.run();assert.equal(f.sent.length,1);assert.equal(f.sent[0].jid,'22222222222@s.whatsapp.net');assert.equal(f.service.store.users().length,1);
});
test('each user changes only their own preference and opting out cancels queued notices',async t=>{
 const f=await fixture(t);f.db.set('mode','private');
 const off=await executeCommand(f.ctx(),'updatealerts',['off']);assert.equal(off.ok,true);assert.match(off.message,/OFF/);
 assert.equal((await executeCommand(f.ctx(),'ping')).ok,false);
 assert.equal((await executeCommand(f.ctx(),'updatealerts',['off','33333333333'])).ok,false);
 f.service.register(f.ctx('33333333333'));await f.service.run();assert.equal(f.sent.length,1);assert.equal(f.sent[0].jid,'33333333333@s.whatsapp.net');
 const latest=await executeCommand(f.ctx(),'updates');assert.equal(latest.ok,true);assert.equal(latest.sent,true);assert.equal(f.sent[1].caption,renderRelease());
 await executeCommand(f.ctx(),'updatealerts',['on']);await f.service.run();assert.equal(f.sent.length,3);assert.equal(f.sent[2].jid,'22222222222@s.whatsapp.net');
 assert.match(helpText('updatealerts'),/including private mode/);
});
test('release history and opt-out survive database reopen; a new release respects old choices',async t=>{
 const f=await fixture(t);f.service.settings(f.ctx(),false);f.service.register(f.ctx('33333333333'));await f.service.run();await f.service.stop();
 f.db.close();const db=await new Database(f.file).init();f.extra.push(db);
 const next=new UpdateAlerts(f.sessions,db,{automatic:false});t.after(()=>next.stop());
 await next.run();assert.equal(f.sent.length,1);assert.equal(next.store.users().find(u=>u.jid==='22222222222@s.whatsapp.net').enabled,false);
 const release={...current,id:'test-release-two'},newer=new UpdateAlerts(f.sessions,db,{automatic:false,release});t.after(()=>newer.stop());
 await newer.run();assert.equal(f.sent.length,2);assert.equal(f.sent[1].jid,'33333333333@s.whatsapp.net');assert.match(f.sent[1].caption,/test-release-two/);
});
test('verified aliases merge preferences and historical sends without duplicate multi-account notices',async t=>{
 const f=await fixture(t),store=f.service.store,account=accountId(f.main);
 const first=store.register(['22222222222@s.whatsapp.net'],account);store.preference(first.jid,false);
 const second=store.register(['88888888888@lid'],account);store.save({release:current.id,recipient:second.jid,state:'sent',message_id:'old-message',account});
 const merged=store.register(['22222222222@s.whatsapp.net','88888888888@lid'],account);
 assert.equal(store.users().length,1);assert.equal(merged.enabled,false);assert.equal(store.notice(current.id,merged.jid).state,'sent');
 store.preference(merged.jid,true);await f.service.run();assert.equal(f.sent.length,0);
});
test('recipient aliases can be verified through the active socket before notifying',async t=>{
 const f=await fixture(t),account=accountId(f.main);
 f.service.store.register(['22222222222@s.whatsapp.net'],account);f.service.store.register(['88888888888@lid'],account);
 f.main.sock.signalRepository={lidMapping:{getLIDForPN:async()=> '88888888888@lid',getPNForLID:async()=> '22222222222@s.whatsapp.net'}};
 await f.service.run();await f.service.run();assert.equal(f.sent.length,1);assert.equal(f.service.store.users().length,1);
});
test('a shared coordinator deduplicates users across accounts and routes each notice privately',async t=>{
 const f=await fixture(t),childDb=await new Database(path.join(f.root,'child.sqlite')).init();f.extra.push(childDb);
 const child={config:{ownerNumber:'33333333333',authDir:path.join(f.root,'child-auth')},db:childDb,connected:true,sock:{user:{id:'33333333333:2@s.whatsapp.net'},sendMessage:async(jid,body,opts={})=>{f.sent.push({jid,...body,opts,child:true});}}};f.sessions.sessions.set('33333333333',{bot:child});
 f.service.register(f.ctx());f.service.register(f.ctx('22222222222',{config:child.config,sock:child.sock}));
 await f.service.run();assert.equal(f.sent.length,1);assert.equal(f.sent[0].child,true);
 f.service.connected(child);await f.service.run();assert.equal(f.sent.length,2);assert.equal(f.sent[1].jid,'33333333333@s.whatsapp.net');
});
test('offline recipients wait for their own account connection without consuming a delivery attempt',async t=>{
 const f=await fixture(t);f.service.register(f.ctx());f.main.connected=false;await f.service.run();assert.equal(f.sent.length,0);assert.equal(f.service.store.notice(current.id,'22222222222@s.whatsapp.net'),null);
 f.main.connected=true;await f.service.run();assert.equal(f.sent.length,1);
});
test('redeploys that change the auth directory still send old queued notices from their own account',async t=>{
 const f=await fixture(t);
 const primary='/previous/deploy/data/auth-fresh',child='/previous/deploy/data/accounts/33333333333/auth';
 f.service.store.register(['22222222222@s.whatsapp.net'],primary);
 f.service.store.register(['44444444444@s.whatsapp.net'],child);
 await f.service.run();await f.service.run();
 assert.deepEqual(f.sent.map(item=>item.jid),['22222222222@s.whatsapp.net']);
 const bot={config:{ownerNumber:'33333333333',authDir:'/next/deploy/data/accounts/33333333333/auth'},connected:true,
  sock:{user:{id:'33333333333@s.whatsapp.net'},sendMessage:async jid=>f.sent.push({jid,child:true})}};
 f.sessions.sessions.set('33333333333',{bot});
 await f.service.run();await f.service.run();
 assert.deepEqual(f.sent.slice(1),[{jid:'44444444444@s.whatsapp.net',child:true}]);
});
test('safe transient failures retry with the same message ID and stop after three attempts',async t=>{
 const f=await fixture(t);f.service.register(f.ctx());const ids=[];f.main.sock.sendMessage=async(jid,body,opts)=>{ids.push(opts.messageId);throw Object.assign(Error('private DNS detail'),{code:'EAI_AGAIN'});};
 for(let i=0;i<3;i++){await f.service.run();f.advance(100000);}
 await f.service.run();assert.equal(ids.length,3);assert.equal(new Set(ids).size,1);assert.equal(f.service.store.notice(current.id,'22222222222@s.whatsapp.net').state,'failed');
 assert.doesNotMatch(JSON.stringify(f.warnings),/private DNS|222222/);
});
test('a timeout or crash during sending becomes unconfirmed and is not blindly resent',async t=>{
 const f=await fixture(t,{timeoutMs:5});f.service.register(f.ctx());f.main.sock.sendMessage=()=>new Promise(()=>{});
 await f.service.run();assert.equal(f.service.store.notice(current.id,'22222222222@s.whatsapp.net').state,'unconfirmed');
 const account=accountId(f.main);f.service.store.save({release:current.id,recipient:'22222222222@s.whatsapp.net',state:'sending',message_id:'crash-id',account});
 const next=new UpdateAlerts(f.sessions,f.db,{automatic:false});t.after(()=>next.stop());assert.equal(next.store.notice(current.id,'22222222222@s.whatsapp.net').state,'unconfirmed');
 await next.run();assert.equal(f.sent.length,0);
});
test('parallel wakeups cannot create multiple notices and shutdown drains an active send',async t=>{
 const f=await fixture(t);f.service.register(f.ctx());let release,started;
 const ready=new Promise(r=>{started=r;});f.main.sock.sendMessage=async()=>{started();await new Promise(r=>{release=r;});};
 const run=f.service.run();await ready;await f.service.run();const stop=f.service.stop();release();await Promise.all([run,stop]);
 assert.equal(f.service.store.notice(current.id,'22222222222@s.whatsapp.net').attempts,1);assert.equal(f.service.stopped,true);
});
test('existing game participants are imported but ordinary contacts are not targeted',async t=>{
 const f=await fixture(t);f.db.score('22222222222@s.whatsapp.net',2);f.main.contacts={'55555555555@s.whatsapp.net':{}};
 f.service.connected(f.main);assert.deepEqual(f.service.store.users().map(u=>u.jid).sort(),['11111111111@s.whatsapp.net','22222222222@s.whatsapp.net']);
});
test('the real private receive path accepts opt-out while ignoring ordinary outsider commands',async t=>{
 const f=await fixture(t);f.db.set('mode','private');const own=f.main;Object.setPrototypeOf(own,RaymonBot.prototype);
 own.startedAt=Date.now()-1000;own.away={observeManual(){},handle:async()=>false};own.games={reply:async()=>false};own.config.statusEmojis=['❤️'];
 const replies=[];own.sock.sendMessage=async(jid,body)=>{replies.push({jid,...body});};
 const message=(id,text)=>({key:{id,remoteJid:'22222222222@s.whatsapp.net',fromMe:false},messageTimestamp:Math.floor(Date.now()/1000),message:{conversation:text}});
 await own.onMessages({type:'notify',messages:[message('off','.updatealerts off'),message('ping','.ping')]},own.sock);
 assert.equal(f.service.store.users()[0].enabled,false);assert.ok(replies.some(item=>item.text?.includes('alerts are OFF')));assert.equal(replies.some(item=>item.text?.includes('Pong')),false);
});
test('a real connection-open event automatically schedules and spaces release notices',async t=>{
 const f=await fixture(t,{automatic:true});Object.setPrototypeOf(f.main,RaymonBot.prototype);f.main.connected=false;
 t.mock.timers.enable({apis:['setTimeout']});try{
  await f.main.onConnection({connection:'open'},f.main.sock);assert.ok(f.service.timer);assert.equal(f.sent.length,0);
  f.service.register(f.ctx());t.mock.timers.tick(4999);assert.equal(f.sent.length,0);
  t.mock.timers.tick(1);await f.service.running;await Promise.resolve();assert.equal(f.sent.length,1);
  t.mock.timers.tick(1999);assert.equal(f.sent.length,1);t.mock.timers.tick(1);await f.service.running;await Promise.resolve();assert.equal(f.sent.length,2);
  await f.main.onConnection({connection:'open'},f.main.sock);t.mock.timers.tick(10000);await Promise.resolve();assert.equal(f.sent.length,2);
 }finally{t.mock.timers.reset();}
});
test('an opt-out arriving during identity lookup is checked before the notice is sent',async t=>{
 const f=await fixture(t);f.service.register(f.ctx());let resolve,begin;
 const started=new Promise(r=>{begin=r;});f.main.sock.signalRepository={lidMapping:{getLIDForPN:()=>{begin();return new Promise(r=>{resolve=r;});}}};
 const run=f.service.run();await started;f.service.settings(f.ctx(),false);resolve('88888888888@lid');await run;assert.equal(f.sent.length,0);assert.equal(f.service.store.users()[0].enabled,false);
});
