const path=require('node:path');
const {jidNormalizedUser}=require('@whiskeysockets/baileys');
const {Database}=require('./database');
class SessionManager{
 constructor(config,db,Bot){this.config=config;this.db=db;this.Bot=Bot;this.sessions=new Map();}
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
 async restore(){for(const number of this.db.get('paired.accounts',[]))await this.create(number);}
 async pair(ctx,number){
  if(ctx.config.ownerNumber!==this.config.ownerNumber) return {ok:false,message:'Only the main bot owner can add accounts.'};
  if(!/^[1-9]\d{7,14}$/.test(number||''))return {ok:false,message:'Usage: .pair country-code-number (digits only)'};
  if(number===this.config.pairingNumber||this.sessions.has(number))return {ok:false,message:'That account is already linked or has a pairing attempt running.'};
  if(this.sessions.size>=3)return {ok:false,message:'Maximum 3 additional accounts on this host.'};
  await this.create(number,ctx);
  return {ok:true,message:'Pairing started. The code will appear here when WhatsApp makes it available. Only the number’s owner should enter it in Linked devices.'};
 }
 async create(number,ctx){
  const dataDir=path.join(this.config.dataDir,'accounts',number);
  const db=await new Database(path.join(dataDir,'raymon.sqlite')).init();
  const bot=new this.Bot({...this.config,dataDir,authDir:path.join(dataDir,'auth'),ownerNumber:number,pairingNumber:number},db);
  bot.sessions=this;this.sessions.set(number,{bot,db});
  bot.onPairCode=async code=>{if(ctx)await ctx.reply(`⚡ Pairing code for ${number}: *${code}*\nEnter it only in that account’s WhatsApp → Linked devices → Link with phone number. This chat can see the code.`);};
  bot.onConnected=async()=>{this.db.set('paired.accounts',[...new Set([...this.db.get('paired.accounts',[]),number])]);if(ctx){await ctx.reply(`✅ ${number} connected to RAYMON BOT.`);ctx=null;}};
  bot.onLoggedOut=async()=>{this.db.set('paired.accounts',this.db.get('paired.accounts',[]).filter(n=>n!==number));await bot.stop();this.sessions.delete(number);db.close();};
  if(ctx){const timer=setTimeout(async()=>{if(!bot.connected){await bot.stop();this.sessions.delete(number);db.close();await ctx.reply('Pairing expired. Use .pair again.');}},180000);timer.unref();bot.pairTimeout=timer;}
  await bot.start();
 }
 async stop(){for(const {bot,db} of this.sessions.values()){await bot.stop();db.close();}this.sessions.clear();}
}
module.exports={SessionManager};
