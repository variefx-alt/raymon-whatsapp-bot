const test=require('node:test');
const assert=require('node:assert/strict');
const {HackSequence,LINES,cancelFor}=require('../commands/hack');
const {executeCommand,commandMap,helpText}=require('../lib/commands');
function context(extra={}){
 const data=new Map([['mode','public']]),sent=[];
 return {jid:'chat@s.whatsapp.net',sender:'user@s.whatsapp.net',senderNumber:'222',config:{ownerNumber:'111'},isGroup:false,
 db:{get:(k,d)=>data.has(k)?data.get(k):d,set:(k,v)=>data.set(k,v),increment(){}},
 sock:{sendMessage:async(jid,body)=>sent.push({jid,...body})},logger:{warn(){},error(){}},isGroupAdmin:async()=>false,sent,...extra};
}
test('hack sends exactly 100 distinct ordered lines to the invoking chat',async()=>{
 const waits=[],ctx=context(),engine=new HackSequence({wait:async ms=>{waits.push(ms);}});
 assert.equal(LINES.length,100);assert.equal(new Set(LINES).size,100);
 assert.equal((await engine.execute(ctx)).sent,true);
 await engine.active.get(ctx.jid).done;
 assert.equal(ctx.sent.length,100);
 ctx.sent.forEach((m,i)=>{assert.equal(m.jid,ctx.jid);assert.equal(m.text,LINES[i]);assert.doesNotMatch(m.text,/^\[\d+\/\d+\]/);assert.doesNotMatch(m.text,/simulation|raymon|\p{Extended_Pictographic}/iu);});
 assert.equal(engine.active.size,0);assert.equal(waits.length,99);assert.ok(waits.every(ms=>ms===250));
 assert.equal((await new HackSequence().execute(ctx)).ok,false); // DB cooldown survives runner replacement.
});
test('hack cancellation prevents later sends and restricts who can stop it',async()=>{
 const engine=new HackSequence(),ctx=context();await engine.execute(ctx);
 const stranger={...ctx,sender:'other',senderNumber:'333'};
 assert.equal((await engine.execute(stranger,['stop'])).ok,false);
 assert.equal((await engine.execute(ctx)).ok,false);
 assert.equal((await engine.execute(ctx,['stop'])).ok,true);
 assert.equal(ctx.sent.length,1);assert.equal(engine.active.size,0);
});
test('any group member can start; usage and per-account concurrency remain enforced',async()=>{
 const engine=new HackSequence();const ctx=context({isGroup:true,jid:'group@g.us'});
 assert.equal((await engine.execute(ctx,['123456'])).ok,false);
 assert.equal((await engine.execute(ctx)).sent,true);const other=context({jid:'second'});await engine.execute(other);
 assert.equal((await engine.execute(context({jid:'third'}))).ok,false);
 await engine.execute(ctx,['stop']);await engine.execute(other,['stop']);
});
test('send failures and inactive connection terminate without retrying or resuming',async()=>{
 let attempts=0;const ctx=context({sock:{sendMessage:async()=>{attempts++;throw Error('offline');}}});
 const engine=new HackSequence({wait:async()=>{}});await engine.execute(ctx);
 await engine.active.get(ctx.jid).done;assert.equal(attempts,1);assert.equal(engine.active.size,0);
 const inactive=context({isActive:()=>false});await engine.execute(inactive);await new Promise(resolve=>setImmediate(resolve));assert.equal(inactive.sent.length,0);
});
test('real dispatcher registers hack, enforces private mode and allows AI execution',async()=>{
 assert.ok(commandMap.has('hack'));assert.match(helpText('hack'),/fictional/);
 const ctx=context();ctx.db.set('mode','private');assert.equal((await executeCommand(ctx,'hack')).ok,false);
 ctx.db.set('mode','public');assert.equal((await executeCommand(ctx,'hack',[],true)).sent,true);
 assert.equal(ctx.sent.length,1);assert.equal((await executeCommand(ctx,'hack',['stop'],true)).ok,true);
 cancelFor(ctx.db);
});
