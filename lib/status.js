const {jidNormalizedUser,generateMessageIDV2,normalizeMessageContent}=require('@whiskeysockets/baileys');
const PN=/^\d+@s\.whatsapp\.net$/,LID=/^\d+@lid$/;
const normalize=jid=>typeof jid==='string'?jidNormalizedUser(jid):'';
async function bounded(work,ms=8000){let timer;try{return await Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('STATUS_TIMEOUT')),ms);})]);}finally{clearTimeout(timer);}}

async function statusAudience(sock,key,ownLid){
 const ids=[key.participant,key.participantAlt].map(normalize),mapping=sock.signalRepository?.lidMapping;
 const selfLid=normalize(ownLid||sock.user?.lid),selfPn=normalize(sock.user?.id);
 let pn=ids.find(id=>PN.test(id)),lid=ids.find(id=>LID.test(id));
 if(LID.test(selfLid)){
  if(!lid&&pn&&mapping?.getLIDForPN)lid=normalize(await bounded(mapping.getLIDForPN(pn)));
  if(!LID.test(lid||''))throw Error('STATUS_RECIPIENT_UNRESOLVED');
  return {author:lid,recipients:[...new Set([lid,selfLid])],phone:pn?.split('@')[0]};
 }
 if(!pn&&lid&&mapping?.getPNForLID)pn=normalize(await bounded(mapping.getPNForLID(lid)));
 if(!PN.test(pn||''))throw Error('STATUS_RECIPIENT_UNRESOLVED');
 return {author:pn,recipients:[...new Set([pn,PN.test(selfPn)?selfPn:null].filter(Boolean))],phone:pn.split('@')[0]};
}

class StatusReactions{
 constructor(bot,{ackTimeoutMs=12000,spacingMs=1500}={}){
  this.bot=bot;this.db=bot.db;this.ackTimeoutMs=ackTimeoutMs;this.spacingMs=spacingMs;this.pending=new Set();this.acks=new Map();this.tail=Promise.resolve();
  // Previous-process requests have no live waiter. Never reinterpret them as delivery.
  const abandoned=this.db.get('status.pendingAcks',[]);
  for(const _ of abandoned)this.db.increment('status.unconfirmed');
  if(abandoned.length){this.db.set('status.pendingAcks',[]);this.db.set('status.lastResult','Previous-process reaction requests remain unconfirmed.');}
 }
 active(sock){return !this.stopped&&!this.bot.stopping&&!this.bot.loggedOut&&!this.bot.sessionPaused?.()&&this.bot.connected&&sock===this.bot.sock&&!this.bot.socketClosed;}
 ownLid(sock){return this.bot.authState?.creds?.me?.lid||sock.user?.lid;}
 waitAck(id,sock){
  let resolve;const promise=new Promise(r=>{resolve=r;});
  const entry={sock,promise,outcome:null};
  entry.finish=(state,code)=>{
   if(entry.outcome)return;entry.outcome={state,code};clearTimeout(entry.timer);this.acks.delete(id);
   this.db.set('status.pendingAcks',this.db.get('status.pendingAcks',[]).filter(value=>value!==id));
   if(state==='accepted'){this.db.increment('status.accepted');this.db.set('status.lastResult','Server accepted the reaction. A visible native like is not confirmed.');}
   if(state==='rejected'){this.db.increment('status.rejected');this.db.set('status.lastResult',`Server rejected the reaction${code?` (${code})`:''}. No like is confirmed.`);}
   if(state==='unconfirmed'){this.db.increment('status.unconfirmed');this.db.set('status.lastResult','No server acceptance received. The reaction/like is unconfirmed.');}
   resolve(entry.outcome);
  };
  this.db.set('status.pendingAcks',[...this.db.get('status.pendingAcks',[]),id].slice(-100));
  this.acks.set(id,entry);entry.timer=setTimeout(()=>entry.finish('unconfirmed'),this.ackTimeoutMs);
  return entry;
 }
 ack(node,sock){
  const entry=this.acks.get(node?.attrs?.id);
  if(!entry||entry.sock!==sock||!this.active(sock)||node.attrs.from!=='status@broadcast')return;
  const error=node.attrs.error;
  entry.finish(error&&error!=='0'?'rejected':'accepted',/^\d{3}$/.test(String(error))?String(error):null);
 }
 detach(sock){for(const entry of [...this.acks.values()])if(entry.sock===sock)entry.finish('unconfirmed');}
 async stop(){this.stopped=true;for(const entry of [...this.acks.values()])entry.finish('unconfirmed');await this.tail;}
 handle(message,sock){
  const key=message.key;if(key?.fromMe||!key?.id||!key?.participant||key.remoteJid!=='status@broadcast')return Promise.resolve();
  const own=[sock.user?.id,this.ownLid(sock)].map(normalize);
  if(own.includes(normalize(key.participant))||key.participantAlt&&own.includes(normalize(key.participantAlt)))return Promise.resolve();
  const m=normalizeMessageContent(message.message)||{};
  if(!m.imageMessage&&!m.videoMessage&&!m.extendedTextMessage&&!m.audioMessage)return Promise.resolve();
  this.db.increment('status.received');
  if(!this.db.get('statusReact',false)&&!this.db.get('statusView',false))return Promise.resolve();
  const preferred=[key.participant,key.participantAlt].map(normalize).find(jid=>LID.test(jid))||normalize(key.participant);
  const token=`${key.id}:${preferred}`,original=`${key.id}:${key.participant}`;
  if(this.db.wasStatusProcessed(original)||this.db.wasStatusProcessed(token)||this.pending.has(token))return Promise.resolve();
  if(this.pending.size>=100){this.db.increment('status.queueFull');return Promise.resolve();}
  this.pending.add(token);
  this.tail=this.tail.then(()=>this.process(message,sock,token,original)).catch(()=>{
   this.db.increment('status.failures');this.db.set('status.lastResult','Status processing failed; no delivery is confirmed.');
   this.bot.log?.warn('Status processing failed; private message details were suppressed.');
  }).finally(()=>this.pending.delete(token));
  return this.tail;
 }
 async process(message,sock,token,original){
  if(!this.active(sock))return;
  // Respect number exclusions even when WhatsApp supplies an LID as the author.
  const key=message.key,exclusions=this.db.get('statusExclusions',[]);
  if(exclusions.length){
   let pn=[key.participant,key.participantAlt].map(normalize).find(jid=>PN.test(jid));
   if(!pn&&sock.signalRepository?.lidMapping?.getPNForLID)pn=normalize(await bounded(sock.signalRepository.lidMapping.getPNForLID(normalize(key.participant))));
   if(!pn){this.db.increment('status.exclusionUnresolved');this.db.set('status.lastResult','Skipped: contact exclusions could not be verified.');return;}
   if(exclusions.includes(pn.split('@')[0]))return;
  }
  const wait=this.spacingMs-(Date.now()-(this.lastAttempt||0));if(wait>0)await new Promise(r=>setTimeout(r,wait));
  if(!this.active(sock))return;
  if(!this.db.get('statusReact',false)&&!this.db.get('statusView',false))return;
  const hourly=this.db.get('status.attempts',[]).filter(t=>Date.now()-t<3600000);
  if(hourly.length>=30){this.db.increment('status.rateLimited');return;}
  this.lastAttempt=Date.now();this.db.set('status.attempts',[...hourly,this.lastAttempt]);
  let viewed=false;
  if(this.db.get('statusView',false)){
   try{await bounded(sock.readMessages([key]));this.db.increment('status.views');viewed=true;}
   catch{this.db.increment('status.viewFailures');this.db.set('status.lastResult','Status view request failed; viewing is not confirmed.');}
  }
  if(!this.active(sock))return;
  if(!this.db.get('statusReact',false)){
   if(viewed){this.db.markStatusProcessed(token);this.db.markStatusProcessed(original);this.db.set('status.lastResult','View request submitted; no reaction requested.');}return;
  }
  let audience;
  try{audience=await statusAudience(sock,key,this.ownLid(sock));}
  catch{this.db.increment('status.failures');this.db.set('status.lastResult','Reaction not sent: WhatsApp status recipient could not be resolved.');return;}
  if(!this.active(sock)||!this.db.get('statusReact',false))return;
  const canonical=`${key.id}:${audience.author}`;
  if(this.db.wasStatusProcessed(canonical))return;
  const style=this.db.get('statusReactionStyle','heart'),emojis=this.db.get('statusEmojis',this.bot.config.statusEmojis)||['❤️'];
  const emoji=style==='heart'?'❤️':this.db.get('statusEmojiMode','random')==='fixed'?this.db.get('statusEmoji','❤️'):emojis[Math.floor(Math.random()*emojis.length)]||'❤️';
  const id=generateMessageIDV2(sock.user?.id),receipt=this.waitAck(id,sock);
  this.db.set('status.lastResult','Sending status reaction; awaiting server acceptance.');
  try{
   await bounded(sock.sendMessage('status@broadcast',{react:{text:emoji,key:{remoteJid:'status@broadcast',id:key.id,participant:key.participant,fromMe:false}}},{messageId:id,statusJidList:audience.recipients}));
   this.db.increment('status.reactions');if(style==='heart')this.db.increment('status.heartRequests');
   // Submission deduplication is distinct from a delivery confirmation.
   for(const item of new Set([token,original,canonical]))this.db.markStatusProcessed(item);
   await receipt.promise;
  }catch{
   if(receipt.outcome?.state==='accepted')return;
   receipt.finish('sendFailed');this.db.increment('status.failures');
   this.db.set('status.lastResult','WhatsApp reaction send failed. No like is confirmed.');
  }
 }
}
module.exports={StatusReactions,statusAudience};
