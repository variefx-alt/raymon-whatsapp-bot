const {jidNormalizedUser}=require('@whiskeysockets/baileys');
const INACTIVITY_MS=15*60*1000;
const DEFAULT_MESSAGE='I’m currently unavailable. This is an automatic reply from my bot. I’ll respond when I’m back.';
const KEY='away.settings';
function content(message){
 let m=message||{};
 for(let i=0;i<8;i++){
  const wrapped=m.ephemeralMessage||m.viewOnceMessage||m.viewOnceMessageV2||m.viewOnceMessageV2Extension||m.documentWithCaptionMessage;
  if(!wrapped?.message)break;m=wrapped.message;
 }
 return m;
}
function userContent(message){
 return Object.keys(content(message)).some(k=>['conversation','extendedTextMessage','imageMessage','videoMessage','audioMessage','documentMessage','stickerMessage','contactMessage','contactsArrayMessage','locationMessage','liveLocationMessage','reactionMessage','pollCreationMessage','pollCreationMessageV2','pollCreationMessageV3','eventMessage'].includes(k));
}
function timestamp(message){const raw=message.messageTimestamp;let value=Number(raw?.toNumber?raw.toNumber():raw);if(value<1e12)value*=1000;return value;}
function knownBot(ctx){
 const normalize=id=>jidNormalizedUser(id||'');
 const candidates=[ctx.sender,ctx.message.key.participant,ctx.message.key.participantAlt,ctx.message.key.remoteJid,ctx.message.key.remoteJidAlt].filter(Boolean).map(normalize);
 const bots=[ctx.sessions?.primary,...[...(ctx.sessions?.sessions?.values()||[])].map(e=>e.bot)].filter(Boolean);
 return bots.some(bot=>[bot.sock?.user?.id,bot.sock?.user?.lid,bot.authState?.creds?.me?.lid].filter(Boolean).map(normalize).some(id=>candidates.includes(id)));
}
class AwayReplies{
 constructor(config,db,{now=Date.now}={}){this.config=config;this.db=db;this.now=now;this.stopped=false;}
 state(){return this.db.get(KEY,{enabled:true,automatic:true,active:false,message:DEFAULT_MESSAGE,lastActivity:this.now()});}
 save(state){this.db.set(KEY,state);return state;}
 start(){this.stopped=false;if(!this.db.get(KEY))this.save(this.state());this.reconcile();}
 reconcile(){
  const state=this.state();
  if(state.enabled&&state.automatic&&!state.active&&this.now()-state.lastActivity>=INACTIVITY_MS){state.active=true;this.save(state);}
  this.schedule(state);return state;
 }
 schedule(state){
  clearTimeout(this.timer);this.timer=null;
  if(this.stopped||!state.enabled||!state.automatic||state.active)return;
  this.timer=setTimeout(()=>{this.timer=null;this.reconcile();},Math.max(1,state.lastActivity+INACTIVITY_MS-this.now()));this.timer.unref();
 }
 observeManual(message,type,startedAt){
  if(type!=='notify'||!message.key?.fromMe||!message.key.id||!/@(s\.whatsapp\.net|lid|g\.us)$/.test(message.key.remoteJid||'')||!userContent(message.message))return;
  const at=timestamp(message);
  if(!Number.isFinite(at)||at<Math.floor(startedAt/1000)*1000||this.db.get('bot.sentIds',[]).includes(message.key.id))return;
  const state=this.state();state.lastActivity=Math.max(state.lastActivity,Math.min(at,this.now()));this.save(state);this.schedule(state);
 }
 setAway(){const state=this.state();state.enabled=true;state.active=true;this.save(state);this.schedule(state);return state;}
 back(){const state=this.state();state.active=false;state.lastActivity=this.now();this.save(state);this.schedule(state);return state;}
 enable(enabled){const state=this.state();state.enabled=enabled;if(!enabled)state.active=false;state.lastActivity=this.now();this.save(state);this.schedule(state);return state;}
 automatic(enabled){const state=this.state();state.automatic=enabled;this.save(state);return this.reconcile();}
 setMessage(text){
  const message=String(text||'').trim();
  if(!message||message.length>1000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(message))throw new Error('Use a message of 1–1000 characters without control characters.');
  const state=this.state();state.message=message;this.save(state);return state;
 }
 async handle(ctx,text){
  const key=ctx.message.key;
  if(key.fromMe||ctx.isGroup||!/@(s\.whatsapp\.net|lid)$/.test(ctx.jid)||String(text||'').trim().startsWith(ctx.prefix||this.config.prefix)||!userContent(ctx.message.message))return false;
  const identities=[ctx.sock.user?.id,ctx.sock.user?.lid,ctx.botJid].filter(Boolean).map(jidNormalizedUser);
  if([ctx.jid,ctx.message.key.remoteJidAlt].filter(Boolean).some(jid=>identities.includes(jidNormalizedUser(jid)))||knownBot(ctx))return false;
  const state=this.reconcile();if(!state.enabled||!state.active)return false;
  try{await ctx.sock.sendMessage(ctx.jid,{text:state.message});}catch{ctx.logger?.warn?.('Away reply could not be delivered.');}
  // Suppress the AI response even when delivery fails, avoiding duplicate responses.
  return true;
 }
 stop(){this.stopped=true;clearTimeout(this.timer);this.timer=null;}
}
module.exports={AwayReplies,DEFAULT_MESSAGE,INACTIVITY_MS,userContent};
