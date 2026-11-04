const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {AwayReplies,DEFAULT_MESSAGE,INACTIVITY_MS}=require('../lib/away');
const {RaymonBot}=require('../lib/bot');const {Database}=require('../lib/database');const {executeCommand,commandMap}=require('../lib/commands');
function memory(){const data=new Map(),seen=new Set();return {get:(k,d=null)=>data.has(k)?data.get(k):d,set:(k,v)=>data.set(k,v),increment(){},stat:()=>0,claimMessage:k=>!seen.has(k)&&!!seen.add(k)};}
function fixture(t){
 let now=Date.now();const db=memory(),config={ownerNumber:'11111111111',prefix:'.'},away=new AwayReplies(config,db,{now:()=>now});away.start();t.after(()=>away.stop());
 const sent=[];const sock={user:{id:'11111111111:3@s.whatsapp.net',lid:'555@lid'},sendMessage:async(jid,body)=>{sent.push({jid,...body});return {key:{id:'reply'}};}};
 const message={key:{remoteJid:'22222222222@s.whatsapp.net',id:'incoming',fromMe:false},message:{conversation:'hello'},messageTimestamp:Math.floor(now/1000)};
 const ctx={config,db,away,sock,jid:message.key.remoteJid,message,sender:message.key.remoteJid,senderNumber:'22222222222',isGroup:false,botJid:'11111111111@s.whatsapp.net',logger:{warn(){},error(){}}};
 return {db,config,away,ctx,sent,advance:ms=>now+=ms,now:()=>now};
}
test('automatic away activates at 15 minutes; manual activity only restarts idle countdown',t=>{
 const f=fixture(t);f.advance(INACTIVITY_MS-1);assert.equal(f.away.reconcile().active,false);f.advance(1);assert.equal(f.away.reconcile().active,true);
 f.away.back();f.advance(600000);
 f.away.observeManual({...f.ctx.message,key:{...f.ctx.message.key,fromMe:true,id:'manual'},messageTimestamp:Math.floor(f.now()/1000)},'notify',f.now()-700000);
 f.advance(600000);assert.equal(f.away.reconcile().active,false);f.advance(300001);assert.equal(f.away.reconcile().active,true);
 const manual={...f.ctx.message,key:{...f.ctx.message.key,fromMe:true,id:'manual2'},messageTimestamp:Math.floor(f.now()/1000)};
 f.away.observeManual(manual,'notify',f.now()-1000);assert.equal(f.away.state().active,true);
 f.away.back();assert.equal(f.away.state().active,false);
});
test('timer itself activates away without requiring an incoming message',t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture(t);f.advance(INACTIVITY_MS);t.mock.timers.tick(INACTIVITY_MS);assert.equal(f.db.get('away.settings').active,true);t.mock.timers.reset();
});
test('every new DM receives the configured reply, including photo and audio messages',async t=>{
 const {away,ctx,sent}=fixture(t);away.setMessage('Busy at school. I will reply later.');away.setAway();
 for(const body of [{conversation:'Hello'},{conversation:'Are you there?'},{imageMessage:{}},{audioMessage:{}}])assert.equal(await away.handle({...ctx,message:{...ctx.message,message:body}},body.conversation||''),true);
 assert.equal(sent.length,4);assert.ok(sent.every(m=>m.text==='Busy at school. I will reply later.'&&m.jid===ctx.jid));
 away.back();assert.equal(await away.handle(ctx,'hello'),false);
});
test('groups, self chat, statuses, commands, protocol messages and known bots are excluded',async t=>{
 const {away,ctx,sent}=fixture(t);away.setAway();
 const cases=[{...ctx,isGroup:true,jid:'g@g.us'},{...ctx,jid:'status@broadcast'},{...ctx,jid:'11111111111@s.whatsapp.net'},{...ctx,jid:'555@lid'},
 {...ctx,message:{...ctx.message,key:{...ctx.message.key,fromMe:true}}},
 {...ctx,message:{...ctx.message,message:{protocolMessage:{}}}},
 {...ctx,sessions:{primary:{sock:{user:{id:ctx.jid}}},sessions:new Map()}}];
 for(const c of cases)assert.equal(await away.handle(c,'hello'),false);
 assert.equal(await away.handle(ctx,'.ping'),false);assert.equal(await away.handle(ctx,'. menu'),false);assert.equal(sent.length,0);
});
test('bot echoes, historical batches and stale manual events do not reset activity',t=>{
 const f=fixture(t);const start=f.now();const before=f.away.state().lastActivity;f.advance(100000);
 f.db.set('bot.sentIds',['sent-by-bot']);
 const outgoing=id=>({...f.ctx.message,key:{...f.ctx.message.key,id,fromMe:true},messageTimestamp:Math.floor(f.now()/1000)});
 f.away.observeManual(outgoing('sent-by-bot'),'notify',start);
 f.away.observeManual(outgoing('history'),'append',start);
 f.away.observeManual({...outgoing('old'),messageTimestamp:Math.floor((start-1000)/1000)},'notify',start);
 f.away.observeManual({...outgoing('protocol'),message:{protocolMessage:{}}},'notify',start);
 assert.equal(f.away.state().lastActivity,before);
});
test('owner commands use shared permissions, validate settings and stay registered for AI',async t=>{
 const f=fixture(t),ctx={...f.ctx,senderNumber:f.config.ownerNumber,logger:{error(){}}};
 for(const name of ['away','back','config','offlinereply']){assert.equal(commandMap.get(name).ownerOnly,true);assert.equal((await executeCommand(f.ctx,name)).ok,false);}
 assert.equal((await executeCommand(ctx,'config',['offlinemsg','At','school.'])).ok,true);assert.equal(f.away.state().message,'At school.');
 assert.equal((await executeCommand(ctx,'away',[],true)).ok,true);assert.equal(f.away.state().active,true);
 assert.equal((await executeCommand(ctx,'back')).ok,true);assert.equal(f.away.state().active,false);
 await executeCommand(ctx,'offlinereply',['off']);f.advance(INACTIVITY_MS+1);assert.equal(f.away.reconcile().active,false);
 await executeCommand(ctx,'offlinereply',['on']);await executeCommand(ctx,'offlinereply',['auto','off']);f.advance(INACTIVITY_MS+1);assert.equal(f.away.reconcile().active,false);
 await executeCommand(ctx,'config',['offlinemsg','reset']);assert.equal(f.away.state().message,DEFAULT_MESSAGE);
 assert.equal((await executeCommand(ctx,'config',['offlinemsg','x'.repeat(1001)])).ok,false);
});
test('settings, disabled flag and away status survive SQLite reopen and remain account-specific',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'raymon-away-'));let db,other;
 t.after(()=>{db?.close();other?.close();fs.rmSync(dir,{recursive:true,force:true});});
 db=await new Database(path.join(dir,'first.sqlite')).init();const service=new AwayReplies({prefix:'.'},db);service.start();service.setMessage('My custom message');service.setAway();service.stop();db.close();
 db=await new Database(path.join(dir,'first.sqlite')).init();const reopened=new AwayReplies({prefix:'.'},db);reopened.start();assert.equal(reopened.state().message,'My custom message');assert.equal(reopened.state().active,true);
 other=await new Database(path.join(dir,'second.sqlite')).init();const separate=new AwayReplies({prefix:'.'},other);separate.start();assert.equal(separate.state().active,false);assert.equal(separate.state().message,DEFAULT_MESSAGE);
 reopened.enable(false);reopened.stop();separate.stop();db.close();db=await new Database(path.join(dir,'first.sqlite')).init();assert.equal(db.get('away.settings').enabled,false);
});
test('full receive path prioritizes away over AI, rejects replay/offline messages and observes manual noncommands',async t=>{
 const f=fixture(t);f.away.setAway();const bot=new RaymonBot(f.config,f.db);bot.away=f.away;bot.startedAt=f.now();bot.sock=f.ctx.sock;bot.connected=true;
 let aiCalls=0;bot.ai={available:true,respond:async()=>{aiCalls++;return {type:'answer',text:'AI answer'};}};f.db.set('autoReply',true);f.db.set('mode','private');
 const event=(id,body={conversation:'Raymon hello'},extra={})=>({...f.ctx.message,key:{...f.ctx.message.key,id,...extra},message:body,messageTimestamp:Math.floor(f.now()/1000)});
 const incoming=event('fresh');await bot.onMessages({type:'notify',messages:[incoming]},bot.sock);assert.equal(f.sent.length,1);assert.equal(aiCalls,0);
 await bot.onMessages({type:'notify',messages:[incoming]},bot.sock);assert.equal(f.sent.length,1);
 await bot.onMessages({type:'append',messages:[event('history')]},bot.sock);
 await bot.onMessages({type:'notify',messages:[{...event('offline'),messageTimestamp:Math.floor(f.now()/1000)-20}]},bot.sock);assert.equal(f.sent.length,1);
 const old=f.away.state().lastActivity;f.advance(20000);await bot.onMessages({type:'notify',messages:[event('manual',{conversation:'My own normal message'},{fromMe:true})]},bot.sock);
 assert.ok(f.away.state().lastActivity>old);assert.equal(f.away.state().active,true);assert.equal(f.sent.length,1);
 f.db.set('mode','public');await bot.onMessages({type:'notify',messages:[event('second',{imageMessage:{}})]},bot.sock);assert.equal(f.sent.length,2);
 f.away.back();await bot.onMessages({type:'notify',messages:[event('third')]},bot.sock);assert.equal(aiCalls,1);
 await bot.stop();
});
