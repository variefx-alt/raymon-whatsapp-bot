const {isOwnerNumber,isOwnerJid}=require('./ownership');
const {jidNormalizedUser}=require('@whiskeysockets/baileys');
const {QUESTIONS,RIDDLES,WORDS}=require('./game-data');
const {listChannelContext}=require('./presentation');
const TYPES=['quiz','trivia','guess','riddle','scramble'];
const GROUP_GAME_COMMANDS=new Set([...TYPES,'join','leave','begin','gamestop','quizstop','answer','triviaanswer','riddleanswer']);
const norm=text=>String(text).normalize('NFKC').toLowerCase().trim().replace(/[.!?]+$/,'').replace(/\s+/g,' ');
function shuffle(items,random=Math.random){const out=[...items];for(let i=out.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[out[i],out[j]]=[out[j],out[i]];}return out;}
function scramble(word,random=Math.random){let out=shuffle([...word],random).join('');if(out===word){for(let i=1;i<word.length;i++){out=word.slice(i)+word.slice(0,i);if(out!==word)break;}}return out.toUpperCase();}
function actor(ctx){
 const ids=[ctx.sender,ctx.message?.key?.participant,ctx.message?.key?.participantAlt,ctx.senderNumber?`${ctx.senderNumber}@s.whatsapp.net`:null].filter(Boolean).map(jidNormalizedUser);
 const key=ctx.senderNumber?`${ctx.senderNumber}@s.whatsapp.net`:jidNormalizedUser(ctx.sender);
 return {key,jid:key,aliases:[...new Set([...ids,key])],points:0};
}
const same=(a,b)=>a.aliases.some(id=>b.aliases.includes(id));
class TurnGames{
 constructor(config,db,{now=Date.now,random=Math.random}={}){this.config=config;this.db=db;this.now=now;this.random=random;this.active=new Map();this.queues=new Map();this.questions=new Map();this.stopped=false;}
 count(){return this.active.size;}
 summary(jid){const g=this.active.get(jid);return g?`${g.type}: ${g.phase}, ${g.players.length} player(s), round ${Math.min(g.round+1,g.rounds)}/${g.rounds}`:null;}
 hasQuestion(jid,id){return !!id&&(this.questions.get(jid)?.has(id)||this.db.get(`games.questions:${jid}`,[]).includes(id));}
 remember(jid,id){let ids=this.questions.get(jid);if(!ids){ids=new Set();this.questions.set(jid,ids);}if(!ids.size)for(const previous of this.db.get(`games.questions:${jid}`,[]))ids.add(previous);ids.add(id);while(ids.size>1000)ids.delete(ids.values().next().value);this.db.set(`games.questions:${jid}`,[...ids]);if(this.questions.size>100)for(const chat of this.questions.keys()){if(!this.active.has(chat)){this.questions.delete(chat);break;}}}
 queue(jid,task){
 const next=(this.queues.get(jid)||Promise.resolve()).then(task,task);this.queues.set(jid,next);
 const done=()=>{if(this.queues.get(jid)===next)this.queues.delete(jid);};next.then(done,done);return next;
 }
 async send(g,text,mentions=[],list=false){
  if(this.stopped)throw new Error('Game service stopped');
  const sock=g.ctx.currentSocket?g.ctx.currentSocket():g.ctx.sock;
  if(!sock)throw new Error('Game connection unavailable');
  const contextInfo=list?await listChannelContext({...g.ctx,config:this.config,sock}):undefined;
  return sock.sendMessage(g.jid,{text,...(mentions.length?{mentions}:{}),...(contextInfo?{contextInfo}:{})});
 }
 cancel(g){clearTimeout(g.timer);g.phase='ended';if(this.active.get(g.jid)===g)this.active.delete(g.jid);}
 later(g,delay,token,lobby=false){
 clearTimeout(g.timer);g.timer=setTimeout(()=>{void this.queue(g.jid,async()=>{
  if(this.stopped||this.active.get(g.jid)!==g||g.token!==token)return;
  if(this.db.get('mode','private')==='private'&&!g.players.every(p=>isOwnerJid(this.config,p.key))){this.cancel(g);return;}
  try{if(lobby){this.cancel(g);await this.send(g,'Game registration expired. Start a new game when everyone is ready.');}else await this.expire(g);}catch{this.cancel(g);g.ctx.logger?.warn?.('Game stopped after a delivery failure.');}
 }).catch(()=>{});},delay);g.timer.unref?.();
 }
 async control(ctx,g){return ctx.isOwner||isOwnerNumber(this.config,ctx.senderNumber)||same(actor(ctx),g.host)||ctx.isGroup&&await ctx.isGroupAdmin(ctx.sender,ctx.jid);}
 async start(ctx,type,args=[]){return this.queue(ctx.jid,async()=>{
  if(this.stopped)return {ok:false,message:'Game service is stopping.'};
  if(!TYPES.includes(type))return {ok:false,message:'Unknown game.'};
  if(this.active.has(ctx.jid))return {ok:false,message:'A game is already active here. Use .join, .begin, or .gamestop.'};
  const other=ctx.isGroup&&ctx.sessions?.gameHost?.(ctx.jid);
  if(other&&other.games!==this)return {ok:false,message:'A game is already active here. Use .join, .begin, or .gamestop.'};
  if(this.active.size>=20)return {ok:false,message:'Too many active games on this account. Try again later.'};
  const rounds=args[0]===undefined?(ctx.isGroup?3:1):Number(args[0]);const seconds=args[1]===undefined?30:Number(args[1]);
  if(args.length>2||!Number.isInteger(rounds)||rounds<1||rounds>10||!Number.isInteger(seconds)||seconds<10||seconds>180)return {ok:false,message:`Usage: .${type} start [rounds 1–10] [seconds 10–180]`};
  const g={type,jid:ctx.jid,ctx,host:actor(ctx),players:[],phase:'lobby',rounds,seconds,round:0,index:0,turn:0,token:0,bank:shuffle(type==='riddle'?RIDDLES:type==='scramble'?WORDS:QUESTIONS,this.random)};
  this.active.set(ctx.jid,g);
  try{
   if(!ctx.isGroup){g.players.push(actor(ctx));g.phase='active';await this.next(g);return {ok:true,sent:true};}
   await this.send(g,`🎮 *${type.toUpperCase()} — Registration open*\nRounds: ${rounds} • Time per turn: ${seconds}s\nSend .join to register (maximum 50 players).\nThe host sends .begin when everyone has joined.\nOrder follows registration. Reply directly to your own question.\nRegistration closes after 5 minutes.`);
   this.later(g,300000,g.token,true);return {ok:true,sent:true};
  }catch{this.cancel(g);return {ok:false,message:'Could not send the game prompt. The game was cancelled; try again.'};}
 });}
 async join(ctx){return this.queue(ctx.jid,async()=>{
  const g=this.active.get(ctx.jid);if(!g||g.phase!=='lobby')return {ok:false,message:'There is no open registration. Start a game first.'};
  const player=actor(ctx);if(g.players.some(p=>same(p,player)))return {ok:false,message:'You are already registered.'};
  if(g.players.length>=50)return {ok:false,message:'Registration is full (50 players).'};
  g.players.push(player);return {ok:true,message:`@${player.jid.split('@')[0]} registered — player ${g.players.length}.`,mentions:[player.jid]};
 });}
 async leave(ctx){return this.queue(ctx.jid,async()=>{
  const g=this.active.get(ctx.jid);if(!g||g.phase!=='lobby')return {ok:false,message:'You can leave only during registration.'};
  const index=g.players.findIndex(p=>same(p,actor(ctx)));if(index<0)return {ok:false,message:'You are not registered.'};g.players.splice(index,1);return {ok:true,message:'You left this game’s registration.'};
 });}
 async begin(ctx){return this.queue(ctx.jid,async()=>{
  const g=this.active.get(ctx.jid);if(!g||g.phase!=='lobby')return {ok:false,message:'There is no game waiting to begin.'};
  if(!await this.control(ctx,g))return {ok:false,message:'Only the host, account owner, or a group admin can begin this game.'};
  if(!g.players.length)return {ok:false,message:'At least one player must .join before the game begins.'};
  if(this.db.get('mode','private')==='private'&&g.players.some(p=>!isOwnerJid(this.config,p.key)))return {ok:false,message:'This account is now private. Use public mode to begin a game with other players.'};
  clearTimeout(g.timer);g.phase='active';this.db.increment('games.started');
  try{await this.next(g);return {ok:true,sent:true};}catch{this.cancel(g);return {ok:false,message:'Could not send the question. Game cancelled.'};}
 });}
 async stopGame(ctx){return this.queue(ctx.jid,async()=>{
  const g=this.active.get(ctx.jid);if(!g)return {ok:true,message:'No active game in this chat.'};
  if(!await this.control(ctx,g))return {ok:false,message:'Only the host, account owner, or a group admin can stop this game.'};
  this.cancel(g);return {ok:true,list:true,message:`Game stopped.\n${this.results(g)}`,mentions:g.players.map(p=>p.jid)};
 });}
 results(g){return `🏆 *${g.type.toUpperCase()} results*\n${[...g.players].sort((a,b)=>b.points-a.points).map((p,i)=>`${i+1}. @${p.jid.split('@')[0]} — ${p.points} point(s)`).join('\n')||'No registered players.'}`;}
 async next(g){
  if(this.stopped||this.active.get(g.jid)!==g)return;
  if(g.turn>=g.players.length*g.rounds){
   this.cancel(g);const highest=Math.max(...g.players.map(p=>p.points));if(highest>0)for(const p of g.players)if(p.points===highest)this.db.score(p.key,0,true);
   this.db.increment('games.completed');this.db.increment(`games.completed:${g.type}`);
   await this.send(g,this.results(g),g.players.map(p=>p.jid),true);return;
  }
  g.index=g.turn%g.players.length;g.round=Math.floor(g.turn/g.players.length);const p=g.players[g.index];
  let prompt;const item=g.bank[g.turn%g.bank.length];
  if(g.type==='guess'){g.answer=1+Math.floor(this.random()*20);prompt='I picked a whole number from 1 to 20. Guess it.\nYou may keep guessing during your turn; reply to this original question for each guess.';g.answers=[String(g.answer)];}
  else if(g.type==='scramble'){g.answer=item;g.answers=[norm(item)];prompt=`Rearrange these letters to find the word:\n*${scramble(item,this.random)}*`;}
  else if(g.type==='riddle'){g.answer=item.a;g.answers=(item.aliases||[item.a]).map(norm);prompt=item.q;}
  else{g.answer=item.choices['ABCD'.indexOf(item.a)].replace(/^[A-D]\.\s*/,'');g.answers=[norm(item.a),norm(g.answer)];prompt=`${item.q}\n${item.choices.join('\n')}\nAnswer with the letter or answer text.`;}
  g.phase='sending';g.token++;const sent=await this.send(g,`@${p.jid.split('@')[0]}\n*${g.type.toUpperCase()} — Your turn*\nRound ${g.round+1}/${g.rounds} • Player ${g.index+1}/${g.players.length}\n\n${prompt}\n\nReply directly to this question. Time: ${g.seconds} seconds.`,[p.jid]);
  if(!sent?.key?.id)throw new Error('Question message ID unavailable');
  g.questionId=sent.key.id;this.remember(g.jid,g.questionId);g.phase='active';g.deadline=this.now()+g.seconds*1000;this.later(g,g.seconds*1000,g.token);
 }
 async expire(g){
  if(g.phase!=='active')return;g.phase='advancing';clearTimeout(g.timer);
  await this.send(g,`⏰ Time expired. Answer: ${g.answer}`);g.turn++;await this.next(g);
 }
 async reply(ctx,text,{legacy=false}={}){
  const quote=ctx.quoted?.key?.id;const known=this.hasQuestion(ctx.jid,quote);
  if(!legacy&&!known)return false;
  return this.queue(ctx.jid,async()=>{
   const g=this.active.get(ctx.jid);if(!g||g.phase!=='active')return known||legacy;
   if(!legacy&&quote!==g.questionId)return true;
   if(ctx.quoted?.key?.remoteJid&&![ctx.jid,ctx.message?.key?.remoteJidAlt].filter(Boolean).includes(ctx.quoted.key.remoteJid))return true;
   const quoteSender=ctx.quoted?.participant;
   const liveSock=ctx.currentSocket?ctx.currentSocket():ctx.sock;
   if(quoteSender&&![liveSock?.user?.id,liveSock?.user?.lid,ctx.botJid,ctx.botLid].filter(Boolean).map(jidNormalizedUser).includes(jidNormalizedUser(quoteSender)))return true;
   const p=g.players[g.index];if(!same(p,actor(ctx)))return true;
   if(this.db.get('mode','private')==='private'&&!isOwnerNumber(this.config,ctx.senderNumber))return true;
   if(this.now()>=g.deadline){try{await this.expire(g);}catch{this.cancel(g);}return true;}
   try{
    let answer=norm(text);if(g.type==='quiz'||g.type==='trivia')answer=answer.replace(/^option\s+/,'').replace(/[.)]$/,'');
    if(g.type==='riddle')answer=answer.replace(/^(?:(?:it is|it's)\s+)?(?:a|an|the)\s+/,'');
    if(g.type==='guess'){
     if(!/^\d+$/.test(answer)||Number(answer)<1||Number(answer)>20){await this.send(g,'Reply with a whole number from 1 to 20.');return true;}
     if(Number(answer)!==g.answer){await this.send(g,`${Number(answer)<g.answer?'Too low':'Too high'}. Reply to your original question again before the timer expires.`);return true;}
    }
    const correct=g.type==='guess'||g.answers.includes(answer);g.phase='advancing';clearTimeout(g.timer);
    if(correct){p.points++;this.db.score(p.key,1);}
    await this.send(g,`${correct?'✅ Correct!':'❌ Incorrect.'} Answer: ${g.answer}`);g.turn++;await this.next(g);
   }catch{this.cancel(g);ctx.logger?.warn?.('Game stopped after an answer-processing failure.');}
   return true;
  });
 }
 stop(){this.stopped=true;for(const g of [...this.active.values()])this.cancel(g);this.questions.clear();}
}
module.exports={TurnGames,TYPES,GROUP_GAME_COMMANDS,norm,shuffle,scramble,actor};
