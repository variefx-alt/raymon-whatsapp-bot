const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Database}=require('../lib/database');
const {RaymonBot}=require('../lib/bot');
const {SessionManager}=require('../lib/sessions');
const {TYPES}=require('../lib/games');
let sequence=0;
async function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'raymon-group-routing-')),n=++sequence,sent=[];let id=0;
 const numbers=[String(11111110000+n),String(22222220000+n),String(33333330000+n)],bots=[];
 for(let i=0;i<2;i++){
  const db=await new Database(path.join(root,`account-${i}.sqlite`)).init();db.set('mode','public');
  const config={ownerNumber:numbers[i],prefix:'.',authDir:path.join(root,`auth-${i}`),dataDir:root,statusEmojis:['❤️']};
  const bot=new RaymonBot(config,db);bot.startedAt=Date.now()-1000;bot.connected=true;
  bot.sock={user:{id:numbers[i]+':2@s.whatsapp.net',lid:(900000+n*10+i)+'@lid'},groupMetadata:async()=>({participants:[{id:numbers[0]+'@s.whatsapp.net',admin:'admin'}]}),sendMessage:async(jid,body,options)=>{const key={id:`sent-${i}-${++id}`,remoteJid:jid};sent.push({account:i,jid,...body,options,key});return {key};}};
  bots.push(bot);
 }
 const manager=new SessionManager(bots[0].config,bots[0].db,RaymonBot);manager.primary=bots[0];manager.sessions.set(numbers[1],{bot:bots[1]});for(const bot of bots)bot.sessions=manager;
 const jid='123456789012345@g.us';
 function message(actor,text,{quote,quoteHost=0,lid=false,eventId,chat=jid}={}){
  return {actor,text:String(text),quote,quoteHost,lid,eventId:eventId||`event-${++id}`,chat};
 }
 function payload(event,receiver){
  const pn=numbers[event.actor]+'@s.whatsapp.net',sender=event.lid&&bots[event.actor]?bots[event.actor].sock.user.lid:pn;
  const context=event.quote?{stanzaId:event.quote,participant:numbers[event.quoteHost]+'@s.whatsapp.net',remoteJid:event.chat,quotedMessage:{conversation:'Game prompt'}}:null;
  return {key:{id:event.eventId,remoteJid:event.chat,participant:sender,...(event.lid?{participantAlt:pn}:{}),fromMe:event.actor===receiver},messageTimestamp:Math.floor(Date.now()/1000),message:context?{extendedTextMessage:{text:event.text,contextInfo:context}}:{conversation:event.text}};
 }
 async function deliver(event,order=[0,1]){for(const receiver of order)await bots[receiver].onMessages({type:'notify',messages:[payload(event,receiver)]},bots[receiver].sock);return event;}
 t.after(()=>{for(const b of bots){b.games.stop();b.away.stop();b.db.close();}fs.rmSync(root,{recursive:true,force:true});});
 return {root,numbers,bots,manager,jid,sent,message,payload,deliver};
}
for(const type of TYPES)test(`linked and ordinary participants join the same ${type} lobby and take their own turns`,async t=>{
 const f=await fixture(t),host=f.bots[0];await f.deliver(f.message(0,`.${type} start 1 10`));
 const g=host.games.active.get(f.jid);assert.ok(g);assert.equal(f.bots[1].games.count(),0);
 // The child socket sees its own .join first: it must defer to the host.
 await f.deliver(f.message(1,'.join',{lid:true}),[1,0]);await f.deliver(f.message(2,'.join'),[1,0]);
 assert.deepEqual(g.players.map(p=>p.key),[f.numbers[1]+'@s.whatsapp.net',f.numbers[2]+'@s.whatsapp.net']);
 assert.equal(f.sent.some(m=>m.text?.includes('no open registration')),false);
 assert.equal(f.sent.filter(m=>m.text?.includes('registered — player')).length,2);
 assert.ok(f.sent.every(m=>m.account===0));
 await f.deliver(f.message(0,'.begin'));const first=g.questionId;
 const count=f.sent.length;await f.deliver(f.message(2,g.answer,{quote:first}));assert.equal(g.turn,0);assert.equal(f.sent.length,count);
 const answer=f.message(1,String(g.answer),{quote:first,lid:true});await f.deliver(answer,[1,0]);await f.deliver(answer,[0,1]);
 assert.equal(g.turn,1);assert.equal(host.db.scoreFor(f.numbers[1]+'@s.whatsapp.net').points,1);assert.equal(f.bots[1].db.scoreFor(f.numbers[1]+'@s.whatsapp.net'),null);
 await f.deliver(f.message(2,String(g.answer),{quote:g.questionId}));assert.equal(host.games.count(),0);
 assert.equal(f.sent.filter(m=>m.text?.includes(`${type.toUpperCase()} RESULTS`)).length,1);
 const finished=f.sent.length;await f.deliver(f.message(1,String(g.answer),{quote:first}),[1,0]);assert.equal(f.sent.length,finished);
});
test('a child-hosted game accepts the main owner, but main ownership grants no child game control',async t=>{
 const f=await fixture(t);await f.deliver(f.message(1,'.scramble start 1 10'),[0,1]);
 const g=f.bots[1].games.active.get(f.jid);assert.ok(g);assert.equal(f.bots[0].games.count(),0);
 await f.deliver(f.message(0,'.join'));assert.equal(g.players[0].key,f.numbers[0]+'@s.whatsapp.net');
 // Remove group admin permission; being the main bot owner alone must not authorize control here.
 for(const bot of f.bots)bot.sock.groupMetadata=async()=>({participants:[]});
 await f.deliver(f.message(0,'.begin'));assert.equal(g.phase,'lobby');assert.match(f.sent.at(-1).text,/Only the host/);assert.equal(f.sent.at(-1).account,1);
 await f.deliver(f.message(1,'.begin'),[0,1]);assert.equal(g.phase,'active');
 await f.deliver(f.message(0,String(g.answer),{quote:g.questionId,quoteHost:1}));assert.equal(f.bots[1].games.count(),0);
 assert.equal(f.bots[1].db.scoreFor(f.numbers[0]+'@s.whatsapp.net').points,1);
});
test('a paired account owner cannot begin or stop another account’s game without host/admin permission',async t=>{
 const f=await fixture(t);await f.deliver(f.message(0,'.quiz start'));await f.deliver(f.message(1,'.join'),[1,0]);
 const g=f.bots[0].games.active.get(f.jid);
 for(const command of ['.begin','.gamestop','.quiz stop']){await f.deliver(f.message(1,command),[1,0]);assert.equal(g.phase,'lobby');assert.match(f.sent.at(-1).text,/Only the host/);assert.equal(f.sent.at(-1).account,0);}
 await f.deliver(f.message(1,'.leave'),[1,0]);assert.equal(g.players.length,0);
 await f.deliver(f.message(1,'.join'),[1,0]);for(const bot of f.bots)bot.sock.groupMetadata=async()=>({participants:[{id:f.numbers[2]+'@s.whatsapp.net',admin:'admin'}]});
 await f.deliver(f.message(2,'.begin'),[1,0]);assert.equal(g.phase,'active');await f.deliver(f.message(2,'.gamestop'),[1,0]);assert.equal(f.bots[0].games.count(),0);
});
test('concurrent delivery of an ordinary user’s start command opens one lobby on one account',async t=>{
 const f=await fixture(t),event=f.message(2,'.riddle start 1 10');
 await Promise.all(f.bots.map((bot,i)=>bot.onMessages({type:'notify',messages:[f.payload(event,i)]},bot.sock)));
 assert.equal(f.bots.reduce((n,b)=>n+b.games.count(),0),1);assert.equal(f.sent.filter(m=>m.text?.includes('Registration open')).length,1);assert.equal(f.sent.filter(m=>m.react).length,1);
 const host=f.manager.gameHost(f.jid);await host.games.stopGame(host.getCtx(f.payload(f.message(0,'.gamestop'),0),host.sock));
 // Even after ownership disappears, another socket must not replay the same start.
 await f.deliver(event,[1,0]);assert.equal(f.bots.reduce((n,b)=>n+b.games.count(),0),0);
});
test('the hosting account’s private mode cannot be bypassed by another public linked account',async t=>{
 const f=await fixture(t);f.bots[0].db.set('mode','private');await f.deliver(f.message(0,'.scramble start'));
 const g=f.bots[0].games.active.get(f.jid);await f.deliver(f.message(1,'.join'),[1,0]);await f.deliver(f.message(2,'.join'),[1,0]);assert.equal(g.players.length,0);
 assert.equal(f.sent.some(m=>m.text?.includes('no open registration')),false);assert.equal(f.sent.some(m=>m.text?.includes('registered — player')),false);
});
test('separate groups and personal DM games stay isolated',async t=>{
 const f=await fixture(t);await f.deliver(f.message(0,'.scramble start'));
 const second='987654321098765@g.us';await f.deliver(f.message(1,'.guess start',{chat:second}),[1,0]);
 assert.ok(f.bots[0].games.active.has(f.jid));assert.ok(f.bots[1].games.active.has(second));
 const dm=f.numbers[1]+'@s.whatsapp.net';await f.deliver(f.message(1,'.riddle start',{chat:dm}),[1]);assert.ok(f.bots[1].games.active.has(dm));
 assert.equal(f.manager.routeGroupGame({key:{remoteJid:dm}},f.bots[1],'.join',null),null);
});
test('shared event claims persist, and an account disconnect does not let another socket take over its game',async t=>{
 const f=await fixture(t);await f.deliver(f.message(0,'.quiz start'));const event=f.message(1,'.join');f.bots[0].connected=false;
 await f.deliver(event,[1]);assert.equal(f.bots[0].games.active.get(f.jid).players.length,0);assert.equal(f.sent.some(m=>m.text?.includes('no open registration')),false);
 f.bots[0].connected=true;await f.deliver(event,[0]);assert.equal(f.bots[0].games.active.get(f.jid).players.length,1);
 const reopened=await new Database(f.bots[0].db.file).init();try{const next=new SessionManager(f.bots[0].config,reopened,RaymonBot);assert.equal(next.claimGroupGame(f.payload(event,0)),false);}finally{reopened.close();}
});
test('AI-requested game commands use the same hosting account and cannot inherit a child owner’s privileges',async t=>{
 const f=await fixture(t);const {executeCommand}=require('../lib/commands');
 await f.deliver(f.message(0,'.quiz start'));
 const child=f.bots[1],host=f.bots[0],joinEvent=f.message(1,'.ai join the game'),joinCtx=child.getCtx(f.payload(joinEvent,1),child.sock);
 assert.equal(joinCtx.isOwner,true);assert.equal((await f.manager.executeGameCommand(joinCtx,'mode',['public'],true)).ok,false);assert.equal((await f.manager.executeGameCommand({...joinCtx,message:{}},'join',[],true)).ok,false);const joined=await executeCommand(joinCtx,'join',[],true);
 assert.equal(joined.sent,true);assert.equal(joined.message,undefined);assert.equal(host.games.active.get(f.jid).players.length,1);assert.equal(f.sent.at(-1).account,0);assert.equal(joinCtx.config.ownerNumber,child.config.ownerNumber);
 const beginEvent=f.message(1,'.ai begin the game'),beginCtx=child.getCtx(f.payload(beginEvent,1),child.sock);
 const denied=await executeCommand(beginCtx,'begin',[],true);assert.equal(denied.ok,false);assert.equal(host.games.active.get(f.jid).phase,'lobby');assert.match(f.sent.at(-1).text,/Only the host/);
 const count=f.sent.length;await executeCommand(joinCtx,'join',[],true);assert.equal(f.sent.length,count);
 host.connected=false;const unavailable=await executeCommand(child.getCtx(f.payload(f.message(1,'.ai leave'),1),child.sock),'leave',[],true);assert.equal(unavailable.ok,false);assert.match(unavailable.message,/reconnecting/);
});
test('a child-hosted lobby accepts .join even when ONLY the main socket receives the command',async t=>{
 const f=await fixture(t);await f.deliver(f.message(1,'.scramble start 1 10'),[1]);const g=f.bots[1].games.active.get(f.jid);assert.ok(g);
 const join=f.message(0,'.join',{quote:f.sent.find(m=>m.text?.includes('Registration open')).key.id,quoteHost:1});
 const before=f.sent.length;await f.deliver(join,[0]);assert.equal(g.players.length,1);assert.equal(g.players[0].key,f.numbers[0]+'@s.whatsapp.net');
 assert.equal(f.sent.filter(m=>m.text?.includes('registered — player')).length,1);assert.equal(f.sent.at(-1).account,1);assert.ok(f.sent.length>before);
 const count=f.sent.length;await f.deliver(join,[1]);assert.equal(f.sent.length,count);assert.equal(g.players.length,1);
});
for(const type of TYPES)test(`a main-hosted ${type} accepts single-socket joins and own-account answers without host delivery`,async t=>{
 const f=await fixture(t);await f.deliver(f.message(0,`.${type} start 1 10`),[0]);const g=f.bots[0].games.active.get(f.jid);
 await f.deliver(f.message(1,'.join',{lid:true}),[1]);assert.equal(g.players.length,1);
 await f.deliver(f.message(2,'.join'),[1]);assert.equal(g.players.length,2);await f.deliver(f.message(0,'.begin'),[0]);
 const first=g.questionId,answer=f.message(1,g.answer,{quote:first,lid:true});const before=f.sent.length;
 await f.deliver(f.message(2,g.answer,{quote:first}),[1]);assert.equal(g.turn,0);assert.equal(f.sent.length,before);
 await f.deliver(answer,[1]);assert.equal(g.turn,1);assert.equal(f.bots[0].db.scoreFor(f.numbers[1]+'@s.whatsapp.net').points,1);
 const count=f.sent.length;await f.deliver(answer,[0]);assert.equal(f.sent.length,count);assert.equal(g.turn,1);
 await f.deliver(f.message(2,g.answer,{quote:g.questionId}),[1]);assert.equal(f.bots[0].games.count(),0);assert.ok(f.sent.every(m=>m.account===0));
});
test('a private receiving account forwards ordinary players only to a public game host',async t=>{
 const f=await fixture(t);await f.deliver(f.message(1,'.quiz start'),[1]);f.bots[0].db.set('mode','private');
 await f.deliver(f.message(2,'.join'),[0]);assert.equal(f.bots[1].games.active.get(f.jid).players.length,1);
 f.bots[1].db.set('mode','private');await f.deliver(f.message(0,'.join'),[0]);assert.equal(f.bots[1].games.active.get(f.jid).players.length,1);assert.match(f.sent.at(-1).text,/private mode/);
});
