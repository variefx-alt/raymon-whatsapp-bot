const path=require('node:path');
const fs=require('node:fs');
const {jidNormalizedUser}=require('@whiskeysockets/baileys');
const {Database}=require('./database');
class SessionManager{
 constructor(config,db,Bot,{DatabaseClass=Database,timeoutMs=180000,notificationDelayMs=500}={}){this.config=config;this.db=db;this.Bot=Bot;this.DatabaseClass=DatabaseClass;this.timeoutMs=timeoutMs;this.notificationDelayMs=notificationDelayMs;this.sessions=new Map();this.stopping=false;}
 handlesSender(message,current){
  if(message.key.fromMe)return false;
  const candidates=[message.key.participant,message.key.participantAlt,...(message.key.remoteJid?.endsWith('@g.us')?[]:[message.key.remoteJid,message.key.remoteJidAlt])].filter(Boolean).map(jidNormalizedUser);
  for(const bot of [this.primary,...[...this.sessions.values()].map(s=>s.bot)].filter(Boolean)){
   if(bot===current||!bot.connected)continue;
   const own=bot.sock?.user?.id;if(!own)continue;
   if(jidNormalizedUser(own)!==`${bot.config.ownerNumber}@s.whatsapp.net`)continue;
   const identities=[own,bot.sock.user.lid,bot.authState?.creds?.me?.lid].filter(Boolean).map(jidNormalizedUser);
   if(candidates.some(id=>identities.includes(id)))return true;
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
 async restore(){
  for(const number of new Set(this.db.get('paired.accounts',[]))){
   if(!/^[1-9]\d{7,14}$/.test(number)||this.stopping)continue;
   try{
    if(this.db.get(`account.state:${number}`)==='loggedOut')continue;
    if(fs.existsSync(path.join(this.authPath(number),'.logged-out'))||!this.readAuth(number)?.registered){this.db.set(`account.state:${number}`,'needsPairing');continue;}
    await this.create(number);
   }catch{this.db.set(`account.state:${number}`,'restoreFailed');}
  }
 }
 async pair(ctx,number){
  if(!this.config.ownerNumber||ctx.config.ownerNumber!==this.config.ownerNumber||ctx.senderNumber!==this.config.ownerNumber)return {ok:false,message:'Only the verified main bot owner can add accounts.'};
  if(!/^[1-9]\d{7,14}$/.test(number||''))return {ok:false,message:'Usage: .pair country-code-number (8–15 digits only, including country code).'};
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
   const bot=new this.Bot({...this.config,dataDir,authDir:this.authPath(number),ownerNumber:number,pairingNumber:number,sessionLabel:`additional-…${number.slice(-4)}`} ,db);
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
