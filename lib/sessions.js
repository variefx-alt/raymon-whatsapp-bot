const path=require('node:path');
const fs=require('node:fs');
const {jidNormalizedUser}=require('@whiskeysockets/baileys');
const {Database}=require('./database');
const {GROUP_GAME_COMMANDS}=require('./games');
const {getPrefix}=require('./prefix');
const {isOwnerNumber}=require('./ownership');
const {setTimeout:wait}=require('node:timers/promises');
const validNumber=number=>typeof number==='string'&&/^[1-9]\d{7,14}$/.test(number);
class SessionManager{
 constructor(config,db,Bot,{DatabaseClass=Database,timeoutMs=180000,notificationDelayMs=500}={}){this.config=config;this.db=db;this.Bot=Bot;this.DatabaseClass=DatabaseClass;this.timeoutMs=timeoutMs;this.notificationDelayMs=notificationDelayMs;this.sessions=new Map();this.stopping=false;}
 bots(){return [this.primary,...[...this.sessions.values()].map(entry=>entry.bot)].filter(Boolean);}
 isBanned(number,jid){
  if(isOwnerNumber(this.config,number))return false;
  return (this.db.get?.('access.bans',[])||[]).some(entry=>!isOwnerNumber(this.config,entry.number)&&
   (entry.number===number||!!entry.lid&&entry.lid===jid));
 }
 async isSenderBanned(number,jid,sock){
  const normalized=jidNormalizedUser(jid||'');
  if(this.isBanned(number,normalized))return true;
  if(number||!normalized.endsWith('@lid')||!this.db.get?.('access.bans',[])?.length)return false;
  try{
   const phone=await sock?.signalRepository?.lidMapping?.getPNForLID?.(normalized);
   return !!phone&&this.isBanned(jidNormalizedUser(phone).split('@')[0],normalized);
  }catch{return false;}
 }
 setBan(number,banned,jid){
  const main=jidNormalizedUser(this.primary?.sock?.user?.id||'');
  if(isOwnerNumber(this.config,number)||number===this.config.pairingNumber||main===`${number}@s.whatsapp.net`)
   return {ok:false,message:'Both main owners and the main WhatsApp session are protected.'};
  const current=this.db.get('access.bans',[]);
  const existing=current.find(entry=>entry.number===number);
  const bot=this.sessions.get(number)?.bot;
  const alias=jidNormalizedUser((jid?.endsWith('@lid')?jid:bot?.sock?.user?.lid)||'');
  const lid=alias.endsWith('@lid')?alias:existing?.lid;
  const next=current.filter(entry=>entry.number!==number);
  if(banned)next.push({number,...(lid?{lid}:{})});
  this.db.set('access.bans',next);
  if(banned){
   bot?.deletedMessages?.clear();
   for(const game of bot?.games?.active?.values()||[])bot.games.cancel(game);
   if(bot)require('../commands/hack').cancelFor(bot.db);
  }else this.updates?.wake();
  return {ok:true,message:banned?`Bot access paused for +${number}. Any linked WhatsApp session stays connected.`:`Bot access restored for +${number}. Saved sessions can continue working.`};
 }
 ownerSocket(ctx){
  return !!ctx.sock&&isOwnerNumber(this.config,ctx.senderNumber)&&
   (ctx.sock===this.primary?.sock||ctx.sock===this.sessions.get(ctx.senderNumber)?.bot?.sock);
 }
 gameHost(jid){return this.bots().find(bot=>!bot.sessionPaused?.()&&!bot.games?.stopped&&bot.games?.active?.has(jid));}
 routeGroupGame(message,current,text,quotedId,prefix=current.config.prefix){
  const jid=message.key?.remoteJid;if(!jid?.endsWith('@g.us'))return null;
  if(text.startsWith(prefix)){
   const name=text.slice(prefix.length).trim().split(/\s+/)[0].toLowerCase();
   return GROUP_GAME_COMMANDS.has(name)?this.gameHost(jid):null;
  }
  // Include old question IDs so stale/wrong-turn replies stay silent after a game ends.
  if(quotedId)return this.bots().find(bot=>!bot.games?.stopped&&bot.games?.hasQuestion(jid,quotedId))||null;
  return null;
 }
 async executeGameCommand(ctx,name,args,natural){
  if(!ctx.isGroup||!GROUP_GAME_COMMANDS.has(name))return {ok:false,message:'Only group game commands can use this route.'};
  const host=this.gameHost(ctx.jid);
  if(!host||!host.connected||!host.sock?.sendMessage||host.stopping||host.socketClosed||host.loggedOut)return {ok:false,message:'The account hosting this group game is reconnecting. Try again when it is connected.'};
  if(!ctx.message?.key?.id)return {ok:false,message:'A verified game command message is required.'};
  const delegated=this.gameContext(ctx,host);
  const result=await require('./commands').executeCommand(delegated,name,args,natural);
  if(result?.message)await host.sock.sendMessage(ctx.jid,{text:result.message,...(result.mentions?{mentions:result.mentions}:{})},{quoted:delegated.message});
  return {...result,message:undefined,sent:true};
 }
 gameContext(ctx,host){
  // Preserve the verified sender. Never treat the child account's owner as this host's owner.
  const own=jidNormalizedUser(host.sock.user?.id||''),sender=jidNormalizedUser(ctx.sender||'');
  const fromMe=sender===own||!!ctx.senderNumber&&`${ctx.senderNumber}@s.whatsapp.net`===own;
  const message={...ctx.message,key:{...ctx.message.key,fromMe,participant:sender,...(ctx.senderNumber?{participantAlt:`${ctx.senderNumber}@s.whatsapp.net`}:{})}};
  return {...ctx,message,sock:host.sock,config:host.config,db:host.db,games:host.games,botJid:own,botLid:host.sock.user?.lid||host.authState?.creds?.me?.lid,isOwner:isOwnerNumber(host.config,ctx.senderNumber),connected:host.connected,currentSocket:()=>host.stopping||host.sessionPaused?.()?null:host.sock};
 }
 async executeGameReply(ctx,text,host){
  const question=ctx.quoted?.key?.id;
  if(!ctx.isGroup||!question||!host?.games?.hasQuestion(ctx.jid,question))return false;
  if(host.db.get('mode','private')==='private'&&!isOwnerNumber(host.config,ctx.senderNumber))return true;
  if(!host.connected||!host.sock?.sendMessage||host.stopping||host.socketClosed||host.loggedOut)return true;
  if(!this.claimGroupGame(ctx.message))return true;
  return host.games.reply(this.gameContext(ctx,host),text);
 }
 claimGroupGame(message){
  const {remoteJid,id}=message.key||{};
  if(!remoteJid?.endsWith('@g.us')||!id)return false;
  // Shared persistent claim: two linked sockets must not run the same group event.
  return this.db.claimMessage(`group-game:${remoteJid}:${id}`);
 }
 handlesSender(message,current,text='',isCommand=true){
  if(message.key.fromMe)return false;
  const candidates=[message.key.participant,message.key.participantAlt,...(message.key.remoteJid?.endsWith('@g.us')?[]:[message.key.remoteJid,message.key.remoteJidAlt])].filter(Boolean).map(jidNormalizedUser);
  for(const bot of [this.primary,...[...this.sessions.values()].map(s=>s.bot)].filter(Boolean)){
   if(bot===current||!bot.connected)continue;
   const own=bot.sock?.user?.id;if(!own)continue;
   if(jidNormalizedUser(own)!==`${bot.config.ownerNumber}@s.whatsapp.net`)continue;
   const identities=[own,bot.sock.user.lid,bot.authState?.creds?.me?.lid].filter(Boolean).map(jidNormalizedUser);
   const sender=candidates.find(id=>identities.includes(id));
   if(sender&&(isCommand||text.startsWith(getPrefix(bot.db,bot.config,sender,bot.config.ownerNumber))))return true;
  }
  return false;
 }
 authPath(number){return path.join(this.config.dataDir,'accounts',number,'auth');}
 readAuth(number){
  const file=path.join(this.authPath(number),'creds.json');
  if(!fs.existsSync(file))return null;
  try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch{throw new Error('Saved authentication could not be read. Preserve the account folder and check permissions.');}
 }
 remember(number){this.db.set('paired.accounts',[...new Set([...this.db.get('paired.accounts',[]),number])]);}
 forget(number){this.db.set('paired.accounts',this.db.get('paired.accounts',[]).filter(n=>n!==number));}
 savedNumbers(){
  const numbers=new Set(this.db.get('paired.accounts',[]).filter(validNumber));
  const directory=path.join(this.config.dataDir,'accounts');
  if(!fs.existsSync(directory))return numbers;
  for(const entry of fs.readdirSync(directory,{withFileTypes:true})){
   if(!entry.isDirectory()||!validNumber(entry.name)||numbers.has(entry.name))continue;
   if(this.db.get(`account.state:${entry.name}`)==='loggedOut'){numbers.add(entry.name);continue;}
   // A partially written pairing attempt must not be restored as an authorized user.
   try{
    const auth=this.readAuth(entry.name);
    if(auth?.registered&&jidNormalizedUser(auth.me?.id||'')===`${entry.name}@s.whatsapp.net`)numbers.add(entry.name);
   }catch{}
  }
  return numbers;
 }
 async restore({retry=false}={}){
  const result={online:0,needsPairing:0,failed:0,waiting:[]};
  for(const number of this.savedNumbers()){
   if(this.stopping)break;
   if(this.authPath(number)===this.config.authDir)continue;
   const stateKey=`account.state:${number}`,existing=this.sessions.get(number);
   if(existing?.bot?.connected){result.online++;continue;}
   try{
    if(existing?.ctx){result.waiting.push(number);continue;}
    if(this.db.get(stateKey)==='loggedOut'||fs.existsSync(path.join(this.authPath(number),'.logged-out'))||!this.readAuth(number)?.registered){
     result.needsPairing++;continue;
    }
    if(existing){
     if(retry&&!existing.closing)await existing.bot?.retrySavedConnection?.();
    }else await this.create(number);
    result.waiting.push(number);
   }catch{this.db.set(stateKey,'restoreFailed');result.failed++;}
  }
  return result;
 }
 async reconnect(ctx,{timeoutMs=8000}={}){
  if(!this.ownerSocket(ctx))
   return {ok:false,message:'Only a verified main bot owner can reconnect linked accounts.'};
  if(this.stopping||this.recovering)return {ok:false,message:'Session recovery is already running or the bot is shutting down.'};
  this.recovering=true;
  try{
   const result=await this.restore({retry:true});
   let reconnected=0;
   const deadline=Date.now()+timeoutMs;
   do{
    result.waiting=result.waiting.filter(number=>{
     if(this.sessions.get(number)?.bot?.connected){reconnected++;return false;}
     if(this.db.get(`account.state:${number}`)==='loggedOut'){result.needsPairing++;return false;}
     return true;
    });
    if(!result.waiting.length||this.stopping||Date.now()>=deadline)break;
    await wait(Math.min(200,Math.max(0,deadline-Date.now())));
   }while(true);
   this.updates?.wake();
   return {ok:true,message:`Reconnected: ${reconnected}\nAlready online: ${result.online}\nStill connecting: ${result.waiting.length}\nNeed pairing: ${result.needsPairing}\nCould not start: ${result.failed}`};
  }finally{this.recovering=false;}
 }
 async pair(ctx,number){
  if(!this.ownerSocket(ctx))return {ok:false,message:'Only a verified main bot owner can add accounts.'};
  if(!validNumber(number))return {ok:false,message:'Usage: .pair country-code-number (8–15 digits only, including country code).'};
  const own=this.primary?.sock?.user?.id;
  if(number===this.config.pairingNumber||(own&&jidNormalizedUser(own)===`${number}@s.whatsapp.net`)||this.sessions.has(number))return {ok:false,message:'That account is already linked, reconnecting, or has a pairing attempt running.'};
  if(this.stopping)return {ok:false,message:'The bot is shutting down. Try again after it restarts.'};
  if(this.sessions.size>=3)return {ok:false,message:'Maximum 3 additional accounts on this host.'};
  // Reserve synchronously, before database initialization yields.
  const entry={ctx,number};this.sessions.set(number,entry);
  try{
   const auth=this.readAuth(number),state=fs.existsSync(path.join(this.authPath(number),'.logged-out'))?'loggedOut':this.db.get(`account.state:${number}`);
   if(auth?.registered&&state!=='loggedOut'){
    await this.create(number,ctx,entry);
    return {ok:true,message:'Saved authentication found. Reconnecting this account; no new code is needed unless WhatsApp rejects it.'};
   }
   // Only an explicit .pair archives incomplete or explicitly rejected managed auth.
   // Never touch the primary AUTH_DIR, account database, or another account.
   const authDir=this.authPath(number);
   if(fs.existsSync(authDir))fs.renameSync(authDir,`${authDir}.backup-${Date.now()}-${require('node:crypto').randomUUID()}`);
   await this.create(number,ctx,entry);
   return {ok:true,message:'Pairing started. The code will appear in this chat. The account owner must approve it in WhatsApp Linked devices. This attempt expires in 3 minutes.'};
  }catch{
   await this.cleanup(number,entry);
   return {ok:false,message:'Pairing could not start. Check storage permissions and the account authentication folder, then retry .pair. Existing credentials were preserved.'};
  }
 }
 async notify(entry,text){
  if(!entry.ctx||this.stopping||entry.closing)return;
  // A reconnect replaces the primary socket. Never retain the old ctx.reply closure.
  for(let attempt=0;attempt<10;attempt++){
   if(this.stopping||entry.closing)throw new Error('Pairing attempt stopped');
   if(!entry.ctx)return;
   const primary=entry.ctx.config.ownerNumber===this.config.ownerNumber?this.primary:null;
   const sock=primary?primary.sock:entry.ctx.sock;
   if(sock?.sendMessage&&primary?.connected!==false){
    try{await sock.sendMessage(entry.ctx.jid,{text});return;}catch{}
   }
   if(attempt<9)await new Promise(resolve=>setTimeout(resolve,this.notificationDelayMs));
  }
  throw new Error('Pairing notification could not reach the requesting chat');
 }
 async create(number,ctx,entry){
  if(!entry){if(this.sessions.has(number))return;entry={number,ctx};this.sessions.set(number,entry);}
  const dataDir=path.join(this.config.dataDir,'accounts',number);
  try{
   const db=await new this.DatabaseClass(path.join(dataDir,'raymon.sqlite')).init();entry.db=db;
   if(this.stopping||entry.closing||this.sessions.get(number)!==entry){db.close();await this.cleanup(number,entry);return;}
   const bot=new this.Bot({...this.config,dataDir,authDir:this.authPath(number),ownerNumber:number,ownerNumber2:'',pairingNumber:number,sessionLabel:`additional-…${number.slice(-4)}`} ,db);
   entry.bot=bot;bot.sessions=this;
   bot.onPairCode=async code=>{
    if(this.sessions.get(number)!==entry||entry.closing)return;
    if(!entry.ctx)throw new Error('A new .pair request is required');
    await this.notify(entry,`Pairing code for ${number}: *${code}*\nOnly that number’s owner should enter it in WhatsApp → Linked devices → Link with phone number. Everyone in this chat can see the code.\nComplete linking before this attempt expires.`);
    entry.codeSent=true;
   };
   bot.onConnected=async()=>{
    if(this.sessions.get(number)!==entry||entry.closing)return;
    clearTimeout(entry.timer);this.remember(number);this.db.set(`account.state:${number}`,'connected');
    if(entry.ctx){try{await this.notify(entry,`${number} connected to RAYMON BOT.`);}catch{}entry.ctx=null;}
   };
   bot.onLoggedOut=async()=>{
    this.db.set(`account.state:${number}`,'loggedOut');this.forget(number);
    try{await this.notify(entry,'WhatsApp rejected this additional session (401). Automatic retries stopped. Credentials are retained. The main owner can use .pair with this number to authorize a fresh attempt.');}catch{}
    await this.cleanup(number,entry);
   };
   bot.onPairError=async message=>{
    if(bot.connected||entry.closing)return;
    try{await this.notify(entry,message);}catch{this.db.set(`account.state:${number}`,'notificationFailed');}
    await this.cleanup(number,entry);
   };
   if(ctx){
    entry.timer=setTimeout(()=>{void (async()=>{
     if(entry.closing||bot.connected)return;
     try{await this.notify(entry,entry.codeSent?'Pairing expired before linking completed. Request a new code with .pair.':'Pairing timed out: no code could be delivered. Check the number, WhatsApp connectivity and host logs, then retry .pair.');}catch{}
     if(!bot.connected)await this.cleanup(number,entry);
    })().catch(()=>{});},this.timeoutMs);entry.timer.unref();
   }
   await bot.start();
  }catch(error){await this.cleanup(number,entry);throw error;}
 }
 async cleanup(number,entry){
  if(entry.closing)return entry.closing;
  clearTimeout(entry.timer);
  entry.closing=(async()=>{try{await entry.bot?.stop();}finally{entry.db?.close();if(this.sessions.get(number)===entry)this.sessions.delete(number);}})();
  return entry.closing;
 }
 async stop(){this.stopping=true;await Promise.all([...this.sessions].map(([n,e])=>this.cleanup(n,e)));}
}
module.exports={SessionManager};
