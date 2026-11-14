const test=require('node:test');const assert=require('node:assert/strict');
const {TurnGames,scramble}=require('../lib/games');const {QUESTIONS,RIDDLES,WORDS}=require('../lib/game-data');
const {commandMap,executeCommand}=require('../lib/commands');
function fixture(t,{group=true}={}){
 let now=Date.now(),nextId=0;const map=new Map([['mode','public']]),points=new Map(),wins=new Map(),sent=[];
 const db={get:(k,d)=>map.has(k)?map.get(k):d,set:(k,v)=>map.set(k,v),increment(){},score:(key,n,won=false)=>{points.set(key,(points.get(key)||0)+n);if(won)wins.set(key,(wins.get(key)||0)+1);},leaderboard:()=>[]};
 const config={ownerNumber:'11111111111',prefix:'.'},engine=new TurnGames(config,db,{now:()=>now,random:()=>.2});t.after(()=>engine.stop());
 const sock={user:{id:'99999999999@s.whatsapp.net',lid:'999@lid'},sendMessage:async(jid,body)=>{const key={id:'prompt-'+(++nextId),remoteJid:jid};sent.push({key,jid,...body});return {key};}};
 function ctx(number='11111111111',extra={}){return {db,config,games:engine,sock,isGroup:group,jid:group?'group@g.us':'11111111111@s.whatsapp.net',senderNumber:number,sender:number+'@s.whatsapp.net',message:{key:{id:'cmd-'+number,participant:number+'@s.whatsapp.net'}},isOwner:number===config.ownerNumber,isGroupAdmin:async()=>false,logger:{warn(){},error(){}},...extra};}
 const quote=(number,text,id=engine.active.get(ctx().jid)?.questionId,extra={})=>engine.reply(ctx(number,{quoted:{key:{id,remoteJid:ctx().jid},participant:sock.user.id},...extra}),text);
 return {db,config,engine,sent,ctx,quote,points,wins,advance:ms=>now+=ms};
}
async function begin(f,type='quiz',rounds='1'){
 assert.equal((await f.engine.start(f.ctx(),type,[rounds,'10'])).ok,true);
 await f.engine.join(f.ctx('22222222222'));await f.engine.join(f.ctx('33333333333'));
 assert.equal((await f.engine.begin(f.ctx())).ok,true);return f.engine.active.get(f.ctx().jid);
}
test('all game data has valid answers and scramble preserves letters without exposing the original',()=>{
 assert.ok(QUESTIONS.length>=40);assert.ok(RIDDLES.length>=15);
 assert.equal(new Set(QUESTIONS.map(q=>q.q)).size,QUESTIONS.length);
 for(const q of QUESTIONS){assert.equal(q.choices.length,4);assert.match(q.a,/^[A-D]$/);}
 for(const word of WORDS){const shuffled=scramble(word,()=>0);assert.notEqual(shuffled,word.toUpperCase());assert.equal([...shuffled].sort().join(''),[...word.toUpperCase()].sort().join(''));}
});
test('registration follows join order, deduplicates PN/LID identities and restricts begin/stop',async t=>{
 const f=fixture(t);await f.engine.start(f.ctx(),'quiz',[]);
 assert.equal((await f.engine.begin(f.ctx())).ok,false);
 await f.engine.join(f.ctx('22222222222'));
 const same=f.ctx('',{sender:'222@lid',message:{key:{participant:'222@lid',participantAlt:'22222222222@s.whatsapp.net'}}});assert.equal((await f.engine.join(same)).ok,false);
 await f.engine.join(f.ctx('33333333333'));
 assert.equal((await f.engine.begin(f.ctx('44444444444'))).ok,false);assert.equal((await f.engine.stopGame(f.ctx('44444444444'))).ok,false);
 await f.engine.begin(f.ctx());const g=f.engine.active.get(f.ctx().jid);assert.equal(g.players[0].key,'22222222222@s.whatsapp.net');
 assert.ok(f.sent.at(-1).mentions.includes(g.players[0].jid));assert.match(f.sent.at(-1).text,/@22222222222/);
});
test('wrong-player and stale replies are silent; valid answer advances exactly once and records scores/wins',async t=>{
 const f=fixture(t),g=await begin(f);const first=g.questionId,answer=g.answer,count=f.sent.length;
 assert.equal(await f.quote('33333333333',answer),true);assert.equal(f.sent.length,count);assert.equal(f.points.size,0);
 assert.equal(await f.quote('22222222222',answer,'unrelated'),false);
 await Promise.all([f.quote('22222222222',answer,first),f.quote('22222222222',answer,first)]);
 assert.equal(g.turn,1);assert.equal(f.points.get('22222222222@s.whatsapp.net'),1);assert.match(f.sent.at(-1).text,/@33333333333/);
 const after=f.sent.length;await f.quote('22222222222',g.answer,first);assert.equal(f.sent.length,after);
 await f.quote('33333333333','definitely wrong');assert.equal(f.engine.count(),0);assert.equal(f.wins.get('22222222222@s.whatsapp.net'),1);assert.match(f.sent.at(-1).text,/RESULTS/);
 await f.quote('22222222222',answer,first);assert.equal(f.engine.count(),0);
});
test('timeout reveals the answer and moves to next player, then next round',async t=>{
 const f=fixture(t),g=await begin(f,'trivia','2');f.advance(10001);await f.quote('22222222222','anything');assert.equal(g.turn,1);assert.equal(g.index,1);assert.ok(f.sent.some(s=>s.text.includes('Time expired')));
 await f.quote('33333333333',g.answer);assert.equal(g.round,1);assert.equal(g.index,0);assert.match(f.sent.at(-1).text,/Round 2\/2/);
});
test('actual timer expires a turn and a stopped game cannot schedule later questions',async t=>{
 const f=fixture(t);t.mock.timers.enable({apis:['setTimeout']});const g=await begin(f);f.advance(10000);t.mock.timers.tick(10000);await f.engine.queues.get(g.jid);assert.equal(g.turn,1);
 await f.engine.stopGame(f.ctx());const count=f.sent.length;t.mock.timers.tick(100000);await Promise.resolve();assert.equal(f.sent.length,count);t.mock.timers.reset();
});
test('guess permits multiple hints only for the current player; other game types accept direct replies',async t=>{
 const f=fixture(t),g=await begin(f,'guess');const id=g.questionId;await f.quote('22222222222',String(g.answer===1?2:1));assert.equal(g.turn,0);assert.match(f.sent.at(-1).text,/Too low|Too high/);
 await f.quote('22222222222',String(g.answer),id);assert.equal(g.turn,1);
 for(const type of ['riddle','scramble']){await f.engine.stopGame(f.ctx());const next=await begin(f,type);const answer=next.answer==='your name'?'my name':next.answer;
 await f.quote('22222222222',answer);assert.equal(next.turn,1);}
});
test('DM games start immediately and account engines cannot share prompts or timers',async t=>{
 const a=fixture(t,{group:false}),b=fixture(t,{group:false});await a.engine.start(a.ctx(),'scramble',[]);
 const g=a.engine.active.get(a.ctx().jid);assert.equal(g.players.length,1);assert.equal(b.engine.count(),0);assert.equal(b.engine.hasQuestion(g.jid,g.questionId),false);
 await a.quote('11111111111',g.answer);assert.equal(a.engine.count(),0);assert.equal(a.wins.get('11111111111@s.whatsapp.net'),1);
});
test('delivery failures cancel games; private mode prevents other users from scoring',async t=>{
 const f=fixture(t);f.ctx().sock.sendMessage=async()=>{throw Error('closed');};assert.equal((await f.engine.start(f.ctx(),'quiz',[])).ok,false);assert.equal(f.engine.count(),0);
 const other=fixture(t),g=await begin(other);other.db.set('mode','private');await other.quote('22222222222',g.answer);assert.equal(other.points.size,0);
});
test('all five game commands share turn engine and legacy answers remain available',async t=>{
 const f=fixture(t);for(const name of ['quiz','trivia','guess','riddle','scramble','join','begin','gamestop','answer','triviaanswer','riddleanswer'])assert.equal(typeof commandMap.get(name)?.execute,'function');
 assert.equal((await executeCommand(f.ctx(),'quiz',['start','2','10'])).ok,true);assert.equal((await executeCommand(f.ctx('22222222222'),'join')).ok,true);
 assert.equal((await executeCommand(f.ctx(),'begin')).ok,true);const g=f.engine.active.get(f.ctx().jid);
 assert.equal((await executeCommand(f.ctx('22222222222'),'answer',[g.answer])).sent,true);assert.equal(g.turn,1);
});
test('quoted bot LID supplied by auth state is accepted when socket user lacks a LID',async t=>{
 const f=fixture(t),g=await begin(f);delete f.ctx().sock.user.lid;
 const c=f.ctx('22222222222',{botLid:'777@lid',quoted:{key:{id:g.questionId,remoteJid:g.jid},participant:'777@lid'}});
 await f.engine.reply(c,g.answer);assert.equal(g.turn,1);assert.equal(f.points.get('22222222222@s.whatsapp.net'),1);
});
