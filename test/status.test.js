const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {StatusReactions,statusAudience}=require('../lib/status');
const {Database}=require('../lib/database');
const {executeCommand,commandMap}=require('../lib/commands');
const {RaymonBot}=require('../lib/bot');

function fixture(t,{ack='accepted',mapping,selfLid,sendFailure=false,viewFailure=false}={}){
 const values=new Map([['statusReact',true],['statusView',true]]),sent=[],read=[];
 const db={get:(k,d)=>values.has(k)?values.get(k):d,set:(k,v)=>values.set(k,v),increment:k=>values.set(k,(values.get(k)||0)+1),stat:k=>values.get(k)||0,wasStatusProcessed:k=>values.has('done:'+k),markStatusProcessed:k=>values.set('done:'+k,true)};
 const bot={config:{statusEmojis:['🔥']},db,connected:true,log:{warn(){}}};let engine,signal;
 const sentReady=new Promise(resolve=>{signal=resolve;});
 const sock={user:{id:'111:2@s.whatsapp.net',lid:selfLid},signalRepository:{lidMapping:mapping},readMessages:async keys=>{read.push(keys);if(viewFailure)throw Error('private failure');},sendMessage:async(jid,body,options)=>{
  sent.push({jid,body,options});signal();if(sendFailure)throw Error('private failure');
  if(ack)engine.ack({attrs:{id:options.messageId,from:'status@broadcast',...(ack==='rejected'?{error:'479'}:{})}},sock);
 }};bot.sock=sock;engine=new StatusReactions(bot,{ackTimeoutMs:15,spacingMs:0});t.after(()=>engine.stop());
 return {bot,sock,engine,db,sent,read,sentReady};
}
const status=(id='status-1',participant='222@s.whatsapp.net',extra={})=>({key:{remoteJid:'status@broadcast',id,participant,...extra},message:{imageMessage:{}}});
test('heart mode views then submits a fixed heart through the status API with server acceptance separated',async t=>{
 const f=fixture(t);await f.engine.handle(status(),f.sock);
 assert.equal(f.read.length,1);assert.equal(f.sent.length,1);assert.equal(f.sent[0].jid,'status@broadcast');assert.equal(f.sent[0].body.react.text,'❤️');
 assert.deepEqual(f.sent[0].options.statusJidList,['222@s.whatsapp.net','111@s.whatsapp.net']);
 assert.equal(f.db.stat('status.reactions'),1);assert.equal(f.db.stat('status.heartRequests'),1);assert.equal(f.db.stat('status.accepted'),1);
 assert.equal(f.db.get('status.pendingAcks').length,0);assert.match(f.db.get('status.lastResult'),/visible native like is not confirmed/);
});
test('LID accounts resolve all recipients and never submit a mixed PN/LID audience',async t=>{
 const f=fixture(t,{selfLid:'999:2@lid',mapping:{getLIDForPN:async pn=>{assert.equal(pn,'222@s.whatsapp.net');return '888:5@lid';}}});
 await f.engine.handle(status(),f.sock);assert.deepEqual(f.sent[0].options.statusJidList,['888@lid','999@lid']);
 assert.equal(f.sent[0].body.react.key.participant,'222@s.whatsapp.net');
});
test('existing participant LID is retained and unresolved recipient fails without sending a DM',async t=>{
 const f=fixture(t,{selfLid:'999@lid'});await f.engine.handle(status('one','888@lid'),f.sock);
 assert.deepEqual(f.sent[0].options.statusJidList,['888@lid','999@lid']);
 await f.engine.handle(status('two','333@s.whatsapp.net'),f.sock);assert.equal(f.sent.length,1);assert.equal(f.db.stat('status.failures'),1);assert.match(f.db.get('status.lastResult'),/recipient could not be resolved/);
});
test('legacy PN accounts map an LID status author back to PN when necessary',async()=>{
 const audience=await statusAudience({user:{id:'111:3@s.whatsapp.net'},signalRepository:{lidMapping:{getPNForLID:async()=> '222:0@s.whatsapp.net'}}},{participant:'888@lid'});
 assert.deepEqual(audience.recipients,['222@s.whatsapp.net','111@s.whatsapp.net']);
});
test('server rejection cannot be overwritten by a send-resolved success message',async t=>{
 const f=fixture(t,{ack:'rejected'});await f.engine.handle(status(),f.sock);
 assert.equal(f.db.stat('status.accepted'),0);assert.equal(f.db.stat('status.rejected'),1);assert.match(f.db.get('status.lastResult'),/rejected.*479/);
 await f.engine.handle(status(),f.sock);assert.equal(f.sent.length,1);
});
test('missing acknowledgement expires as unconfirmed, never as accepted or delivered',async t=>{
 const f=fixture(t,{ack:null});await f.engine.handle(status(),f.sock);
 assert.equal(f.db.stat('status.unconfirmed'),1);assert.equal(f.db.stat('status.accepted'),0);assert.equal(f.engine.acks.size,0);assert.equal(f.db.get('status.pendingAcks').length,0);
});
test('send failure removes its waiter and does not count a submitted heart',async t=>{
 const f=fixture(t,{sendFailure:true});await f.engine.handle(status(),f.sock);
 assert.equal(f.db.stat('status.reactions'),0);assert.equal(f.db.stat('status.heartRequests'),0);assert.equal(f.db.stat('status.failures'),1);assert.equal(f.engine.acks.size,0);
});
test('contact exclusions work through PN aliases and fail closed if the alias is unknown',async t=>{
 const f=fixture(t,{selfLid:'999@lid',mapping:{getPNForLID:async()=> '222@s.whatsapp.net'}});f.db.set('statusExclusions',['222']);
 await f.engine.handle(status('one','888@lid'),f.sock);assert.equal(f.read.length,0);assert.equal(f.sent.length,0);
 const g=fixture(t,{selfLid:'999@lid'});g.db.set('statusExclusions',['222']);await g.engine.handle(status('two','888@lid'),g.sock);
 assert.equal(g.sent.length,0);assert.equal(g.read.length,0);assert.equal(g.db.stat('status.exclusionUnresolved'),1);
});
test('disabled features, own statuses and unsupported events cannot generate reactions',async t=>{
 const f=fixture(t);f.db.set('statusReact',false);f.db.set('statusView',false);await f.engine.handle(status(),f.sock);
 f.db.set('statusReact',true);await f.engine.handle(status('self','111@s.whatsapp.net'),f.sock);await f.engine.handle(status('from-me','222@s.whatsapp.net',{fromMe:true}),f.sock);
 await f.engine.handle({key:status().key,message:{reactionMessage:{}}},f.sock);assert.equal(f.sent.length,0);assert.equal(f.read.length,0);
});
test('duplicate and PN/LID alias events are submitted only once, including concurrent deliveries',async t=>{
 const f=fixture(t,{selfLid:'999@lid'}),a=status('same','222@s.whatsapp.net',{participantAlt:'888@lid'}),b=status('same','888@lid',{participantAlt:'222@s.whatsapp.net'});
 await Promise.all([f.engine.handle(a,f.sock),f.engine.handle(b,f.sock)]);await f.engine.handle(b,f.sock);assert.equal(f.sent.length,1);
});
test('view failures do not block a valid heart; custom emoji mode is preserved',async t=>{
 const f=fixture(t,{viewFailure:true});f.db.set('statusReactionStyle','emoji');f.db.set('statusEmojiMode','fixed');f.db.set('statusEmoji','🔥');
 await f.engine.handle(status(),f.sock);assert.equal(f.sent[0].body.react.text,'🔥');assert.equal(f.db.stat('status.viewFailures'),1);assert.equal(f.db.stat('status.views'),0);assert.equal(f.db.stat('status.heartRequests'),0);assert.equal(f.db.stat('status.accepted'),1);
});
test('rate cap and stale sockets do not send requests',async t=>{
 const f=fixture(t);f.db.set('status.attempts',Array(30).fill(Date.now()));await f.engine.handle(status(),f.sock);assert.equal(f.db.stat('status.rateLimited'),1);assert.equal(f.sent.length,0);
 f.db.set('status.attempts',[]);f.bot.sock={};await f.engine.handle(status('stale'),f.sock);assert.equal(f.sent.length,0);
});
test('disconnect releases pending acknowledgement and stale or duplicate acknowledgements are ignored',async t=>{
 const f=fixture(t,{ack:null}),job=f.engine.handle(status(),f.sock);
 await f.sentReady;
 assert.equal(f.engine.acks.size,1);const id=f.sent[0].options.messageId;
 f.engine.ack({attrs:{id,from:'status@broadcast'}},{});assert.equal(f.db.stat('status.accepted'),0);
 f.engine.detach(f.sock);await job;f.engine.ack({attrs:{id,from:'status@broadcast'}},f.sock);
 assert.equal(f.db.stat('status.unconfirmed'),1);assert.equal(f.db.stat('status.accepted'),0);
});
test('old-process pending acknowledgements are classified unconfirmed after restart',async t=>{
 const f=fixture(t);await f.engine.stop();f.db.set('status.pendingAcks',['old-1','old-2']);
 const next=new StatusReactions(f.bot,{spacingMs:0});t.after(()=>next.stop());assert.equal(f.db.stat('status.unconfirmed'),2);assert.deepEqual(f.db.get('status.pendingAcks'),[]);
});
test('status acknowledgement wait does not block the incoming message batch',async()=>{
 let queued=0;const bot={away:{observeManual(){}},games:{},config:{},db:{},handleStatus:()=>{queued++;return new Promise(()=>{});}};
 let timer;try{await Promise.race([RaymonBot.prototype.onMessages.call(bot,{type:'notify',messages:[status()]},{}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Message batch blocked')),100);})]);}finally{clearTimeout(timer);}
 assert.equal(queued,1);
});
test('heart controls use verified-owner permissions and persist per-account settings',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'raymon-status-db-'));
 const file=path.join(root,'main.sqlite');let db=await new Database(file).init();t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
 const ctx={db,config:{ownerNumber:'111'},senderNumber:'222',sender:'222@s.whatsapp.net',logger:{error(){}}};db.set('mode','public');
 assert.equal((await executeCommand(ctx,'statuslike',['on'])).ok,false);assert.equal(db.get('statusReact'),false);
 ctx.senderNumber='111';assert.equal((await executeCommand(ctx,'statuslike',['on'])).ok,true);assert.equal(db.get('statusView'),true);assert.equal(db.get('statusReactionStyle'),'heart');
 assert.equal((await commandMap.get('setemoji').execute(ctx,['fixed','🔥'])).ok,true);assert.equal(db.get('statusReactionStyle'),'emoji');
 await executeCommand(ctx,'statuslike',['on']);db.close();db=await new Database(file).init();ctx.db=db;
 assert.equal(db.get('statusReactionStyle'),'heart');assert.equal(db.get('statusReact'),true);assert.equal(db.get('statusEmoji'),'🔥');
 const result=await executeCommand(ctx,'statusstats');assert.match(result.message,/Server acceptance does[\s\S]*not confirm a visible[\s\S]*native like/);
 await executeCommand(ctx,'statuslike',['off']);assert.equal(db.get('statusReact'),false);assert.equal(db.get('statusView'),true);
});
