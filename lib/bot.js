const fs=require('node:fs');
const {claimIncoming}=require('./incoming');
const path=require('node:path');
const pino=require('pino');
const qrcode=require('qrcode-terminal');
const {RetryMessages,installDelivery}=require('./delivery');
const {makeWASocket,useMultiFileAuthState,DisconnectReason,jidNormalizedUser,Browsers,generateMessageIDV2}=require('@whiskeysockets/baileys');
const {executeCommand,commandMap,isOwner}=require('./commands');
const {GeminiAssistant}=require('../commands/ai');

const logger=pino({level:process.env.LOG_LEVEL||'info',redact:{paths:['*.token','*.password','*.apiKey'],censor:'[REDACTED]'}});
const flood=new Map(),lastStatusReaction=new Map();

class RaymonBot {
  constructor(config,db){this.startedAt=Date.now();this.config=config;this.db=db;this.sock=null;this.connected=false;this.reconnectTimer=null;this.stopping=false;this.pairingRequested=false;this.ai=new GeminiAssistant(config,db);this.recentStatus=[];}
  async start(){
    const backup=`${this.config.authDir}.pre-v7`;
    if(fs.existsSync(path.join(this.config.authDir,'creds.json'))&&!fs.existsSync(backup)){
      fs.cpSync(this.config.authDir,backup,{recursive:true,errorOnExist:true,force:false});fs.chmodSync(backup,0o700);
      logger.info('Private authentication backup created before Baileys v7 migration.');
    }
    fs.mkdirSync(this.config.authDir,{recursive:true,mode:0o700});fs.chmodSync(this.config.authDir,0o700);
    logger.info('Starting RAYMON BOT. Authentication will not be printed.');
    // One-time activation explicitly requested by the owner for this release.
    if(!this.db.get('release.public-status-v1',false)){
      this.db.set('mode','public');this.db.set('statusReact',true);this.db.set('statusView',true);
      this.db.set('release.public-status-v1',true);
    }
    await this.connect();
  }
  async connect(){
    if(this.stopping)return;
    try{
      const {state,saveCreds}=await useMultiFileAuthState(this.config.authDir);
      this.authState=state;
      this.retryMessages??=new RetryMessages();
      const sock=makeWASocket({getMessage:async key=>this.retryMessages.get(key),auth:state,logger:pino({level:'silent'}),markOnlineOnConnect:false,browser:Browsers.ubuntu('Chrome'),syncFullHistory:false,generateHighQualityLinkPreview:false});
      installDelivery(sock,this.db,this.retryMessages);
      this.sock=sock;this.pairingRequested=false;this.socketClosed=false;
      sock.ws.on('CB:ack,class:message',node=>{
        const pending=this.db.get('status.pendingAcks',[]);
        if(!pending.includes(node.attrs.id))return;
        this.db.set('status.pendingAcks',pending.filter(id=>id!==node.attrs.id));
        this.db.increment(node.attrs.error?'status.rejected':'status.accepted');
        this.db.set('status.lastResult',node.attrs.error?`Server rejected reaction (${node.attrs.error}).`:'Server accepted reaction; visible delivery is not confirmed.');
      });
      sock.ev.on('creds.update',async()=>{try{await saveCreds();}catch(e){logger.error({err:e},'Could not persist WhatsApp auth state');}});
      sock.ev.on('connection.update',update=>this.onConnection(update,sock).catch(()=>logger.error('Connection event failed.')));
      sock.ev.on('messages.upsert',data=>this.onMessages(data,sock).catch(e=>logger.error({err:e},'Message handler failed')));
      sock.ev.on('group-participants.update',data=>this.onParticipants(data,sock).catch(e=>logger.error({err:e},'Group event handler failed')));
      sock.ev.on('groups.update',updates=>{for(const u of updates)if(u.id){const c=this.db.group(u.id);if(u.subject)c.subject=u.subject;this.db.setGroup(u.id,c);}});
    }catch(error){logger.error({err:error},'WhatsApp initialization failed');this.scheduleReconnect();}
  }
  async onConnection({connection,lastDisconnect,qr},sock){
    if(this.stopping||sock!==this.sock||this.socketClosed)return;
    if(connection==='connecting')logger.info('Connecting to WhatsApp…');
    // A QR event confirms the transport is ready for initial pairing.
    if(qr&&connection!=='close'&&!this.authState.creds.registered){
      if(this.config.pairingNumber){
        if(!this.pairingRequested){
          this.pairingRequested=true;
          try{
            const code=await sock.requestPairingCode(this.config.pairingNumber);
            if(this.onPairCode)await this.onPairCode(code);else if(sock===this.sock&&!this.socketClosed&&!this.stopping)console.log(`\nWhatsApp pairing code: ${code}\nEnter it in WhatsApp > Linked devices > Link with phone number instead.\n`);
          }catch{
            if(sock===this.sock&&!this.socketClosed&&!this.stopping)logger.warn('Pairing code request failed. Restart to retry, or clear PAIRING_NUMBER to use QR pairing.');
          }
        }
      }else{console.log('Scan in WhatsApp > Linked devices > Link a device:');qrcode.generate(qr,{small:true});}
    }
    if(connection==='open'){this.connected=true;this.reconnectAttempt=0;if(this.pairTimeout)clearTimeout(this.pairTimeout);if(this.onConnected)await this.onConnected();logger.info('RAYMON BOT connected to WhatsApp.');}
    if(connection==='close'){
      this.connected=false;this.socketClosed=true;
      const code=lastDisconnect?.error?.output?.statusCode;
      if(code===DisconnectReason.loggedOut){if(this.onLoggedOut)await this.onLoggedOut();logger.error('WhatsApp rejected the saved session (401). Stop the bot, rename AUTH_DIR (default data/auth) to a private backup, then start to pair again. Keep data/raymon.sqlite.');return;}
      logger.warn({statusCode:code},'WhatsApp disconnected; reconnecting.');this.scheduleReconnect();
    }
  }
  scheduleReconnect(){if(this.stopping||this.reconnectTimer)return;this.reconnectAttempt=(this.reconnectAttempt||0)+1;const delay=Math.min(30000,1000*2**Math.min(this.reconnectAttempt,5))+Math.floor(Math.random()*1000);this.reconnectTimer=setTimeout(()=>{this.reconnectTimer=null;this.connect();},delay);}
  getCtx(message,sock){
    const jid=message.key.remoteJid;const isGroup=jid.endsWith('@g.us');const sender=message.key.fromMe?sock.user?.id||'':message.key.participant||jid;const senderPn=message.key.fromMe?sock.user?.id:(message.key.participantAlt||message.key.remoteJidAlt||sender);const senderNumber=String(senderPn||'').endsWith('@lid')?'':String(senderPn.split('@')[0]).split(':')[0].replace(/\D/g,'');
      const botJid=sock.user?.id?jidNormalizedUser(sock.user.id):'';
    const quoted=extractQuoted(message);
    const ctx={config:this.config,db:this.db,sock,message,jid,isGroup,sender,senderNumber,botJid,sessions:this.sessions,quoted,quotedMessage:quoted?.message||null,isOwner:senderNumber===this.config.ownerNumber,connected:this.connected,ai:this.ai,logger,commandCount:this.db.stat('commands.total'),groupCount:this._groupCount||0,commandMap,
      isActive:()=>!this.stopping&&this.connected&&this.sock===sock,
      reply:async text=>sock.sendMessage(jid,{text},{quoted:message}),
      isGroupAdmin:async(user,group)=>{try{
        const md=await sock.groupMetadata(group);
        const aliases=new Set([user].filter(Boolean).map(jidNormalizedUser));
        if(jidNormalizedUser(user)===botJid){for(const id of [sock.user?.lid,this.authState?.creds?.me?.lid])if(id)aliases.add(jidNormalizedUser(id));}
        if(user===sender){for(const id of [message.key.participant,message.key.participantAlt])if(id)aliases.add(jidNormalizedUser(id));}
        return md.participants.some(p=>[p.id,p.lid,p.phoneNumber,p.jid].filter(Boolean).some(id=>aliases.has(jidNormalizedUser(id)))&&['admin','superadmin'].includes(p.admin));
      }catch{return false;}},
      executeCommand:(name,args,natural)=>executeCommand(ctx,name,args,natural)};
    return ctx;
  }
  async onMessages({messages,type},sock){
    if(type!=='notify')return; // Never execute historical commands on restart.
    for(const message of messages||[]){if(!message?.message)continue;
      // Cache only outgoing messages for resend; never retain received view-once media.
      if(message.key.fromMe)this.retryMessages?.put(message);
      if(message.key.fromMe){
        if(!acceptSelfCommand(message,sock,this.config,this.db.get('bot.sentIds',[])))continue;
        this.selfCommandsSeen??=new Set();
        if(this.selfCommandsSeen.has(message.key.id))continue;
        this.selfCommandsSeen.add(message.key.id);
        if(this.selfCommandsSeen.size>1000)this.selfCommandsSeen.delete(this.selfCommandsSeen.values().next().value);
      }
      if(message.key.remoteJid==='status@broadcast'){await this.handleStatus(message,sock);continue;}
      if(!claimIncoming(message,type,this.startedAt,this.db))continue;
      const jid=message.key.remoteJid;if(!jid)continue;
      this.db.increment('messages.received');
      const ctx=this.getCtx(message,sock);ctx.groupCount=this._groupCount||0;
      const text=extractText(message.message).trim();
      // A linked sender handles its own prefix command; the receiving bot stays silent.
      if(text.startsWith(this.config.prefix)&&this.sessions?.handlesSender(message,this))continue;
      if(ctx.isGroup&&this.db.get('mode','private')==='public'){await this.moderateIncoming(ctx,text);}
      if(!text)continue;
      if(this.db.get('mode','private')==='private'&&!ctx.isOwner)continue;
      if(text.startsWith(this.config.prefix)){
        let [name,...args]=text.slice(this.config.prefix.length).trim().split(/\s+/);if(!name)continue;
        if(name.toLowerCase()==='quiz'&&args[0]?.toLowerCase()==='stop')name='quizstop';
        this.db.increment('commands.total');
        const outcome=await executeCommand(ctx,name,args,false);
        if(outcome?.message&&!outcome.sentToOwner)await sock.sendMessage(jid,{text:outcome.message,...(outcome.mentions?{mentions:outcome.mentions}:{})},{quoted:message});
        continue;
      }
      const botJid=ctx.botJid;
      const botNumber=String(botJid.split('@')[0]).split(':')[0];
      const mentioned=(message.message.extendedTextMessage?.contextInfo?.mentionedJid||[]).some(x=>jidNormalizedUser(x)===botJid||x.split('@')[0]===botNumber);
      const replied=ctx.quoted?.participant&&jidNormalizedUser(ctx.quoted.participant)===botJid;
      const named=/\braymon(?:\s+bot)?\b/i.test(text);
      const explicit=mentioned||replied||named;
      const autoPrivate=!ctx.isGroup&&this.db.get('autoReply',false);
      if(!explicit&&!autoPrivate)continue;
      if(this.db.get('mode','private')==='private'&&!ctx.isOwner)continue;
      if(ctx.isGroup&&!explicit)continue;
      if(!this.ai.available){if(explicit)await ctx.reply('I’m RAYMON BOT 🤖. Gemini isn’t configured yet; the owner can add GEMINI_API_KEY in the host settings.');continue;}
      const cleaned=text.replace(/@\d+/g,'').replace(/\braymon(?:\s+bot)?\b[:,]?/ig,'').trim()||text;
      const result=await this.ai.respond(ctx,cleaned,{allowCommands:true});
      if(result.type==='command'){
        const outcome=await executeCommand(ctx,result.name,Array.isArray(result.args)?result.args:[],true);
        if(outcome?.message)await sock.sendMessage(jid,{text:outcome.message,...(outcome.mentions?{mentions:outcome.mentions}:{})},{quoted:message});
      }else if(result.text)await ctx.reply(result.text);
    }
  }
  async handleStatus(message,sock){
    if(message.key?.fromMe||!message.key?.id||!message.key?.participant)return;
    const m=message.message||{};
    if(!m.imageMessage&&!m.videoMessage&&!m.extendedTextMessage&&!m.audioMessage)return;
    this.db.increment('status.received');
    if(!this.db.get('statusReact',false)&&!this.db.get('statusView',false))return;
    const number=message.key.participant.split('@')[0].replace(/\D/g,'');
    if(this.db.get('statusExclusions',[]).includes(number))return;
    const key=`${message.key.id}:${message.key.participant}`;
    this.statusPending??=new Set();
    if(this.db.wasStatusProcessed(key)||this.statusPending.has(key))return;
    if(this.statusPending.size>=100){this.db.increment('status.queueFull');return;}
    this.statusPending.add(key);
    this.statusQueue=(this.statusQueue||Promise.resolve()).then(async()=>{
      if(this.stopping||sock!==this.sock||!this.connected)return;
      const hourly=this.db.get('status.attempts',[]).filter(t=>Date.now()-t<3600000);
      if(hourly.length>=30){this.db.increment('status.rateLimited');return;}
      if(!this.db.get('statusReact',false)&&!this.db.get('statusView',false))return;
      this.db.set('status.attempts',[...hourly,Date.now()]);
      try{
        if(this.db.get('statusView',false)){
          await sock.readMessages([message.key]);this.db.increment('status.views');
        }
        if(this.db.get('statusReact',false)){
          const emojis=this.db.get('statusEmojis',this.config.statusEmojis);
          const emoji=this.db.get('statusEmojiMode','random')==='fixed'?this.db.get('statusEmoji','❤️'):emojis[Math.floor(Math.random()*emojis.length)]||'❤️';
          const messageId=generateMessageIDV2(sock.user?.id);
          this.db.set('status.pendingAcks',[...this.db.get('status.pendingAcks',[]),messageId].slice(-100));
          await sock.sendMessage('status@broadcast',{react:{text:emoji,key:message.key}},{messageId,statusJidList:[...new Set([sock.user?.id&&jidNormalizedUser(sock.user.id),message.key.participant].filter(Boolean))]});
          this.db.increment('status.reactions');
        }
        this.db.markStatusProcessed(key);
        this.db.set('status.lastResult','Submitted successfully; delivery depends on WhatsApp.');
      }catch{
        this.db.increment('status.failures');this.db.set('status.lastResult','WhatsApp rejected or failed the request. Check the linked account.');
        logger.warn('Status view/reaction failed; no contact message was sent.');
      }
      await new Promise(resolve=>setTimeout(resolve,1500));
    }).catch(()=>logger.warn('Status queue failed.')).finally(()=>this.statusPending.delete(key));
    return this.statusQueue;
  }
  async moderateIncoming(ctx,text){
    const cfg=this.db.group(ctx.jid);if(!Object.keys(cfg).length)return;
    const sender=ctx.sender;if(await ctx.isGroupAdmin(sender,ctx.jid)||sender===ctx.botJid)return;
    const history=flood.get(`${ctx.jid}:${sender}`)||[];const now=Date.now();const recent=history.filter(t=>now-t<8000);recent.push(now);flood.set(`${ctx.jid}:${sender}`,recent);
    const floodHit=cfg.antiflood&&recent.length>=6;const dupKey=`${ctx.jid}:${sender}:last`;const prev=flood.get(dupKey);const spamHit=cfg.antispam&&text&&prev?.text===text&&now-prev.time<30000;
    if(text)flood.set(dupKey,{text,time:now});
    const linkHit=cfg.antilink&&/(https?:\/\/|www\.|wa\.me\/|chat\.whatsapp\.com\/)/i.test(text);
    if(!(floodHit||spamHit||linkHit)||!await ctx.isGroupAdmin(ctx.botJid,ctx.jid))return;
    try{await ctx.sock.sendMessage(ctx.jid,{delete:ctx.message.key});await ctx.sock.sendMessage(ctx.jid,{text:`🚫 @${sender.split('@')[0]}: ${linkHit?'links are disabled':spamHit?'repeated messages are blocked':'please slow down'}.`,mentions:[sender]});}catch(e){logger.warn({err:e},'Could not apply group moderation; bot may lack admin rights.');}
  }
  async onParticipants(update,sock){
    if(this.db.get('mode','private')!=='public')return;
    const cfg=this.db.group(update.id);if(!update.participants?.length)return;
    for(const item of update.participants){const participant=typeof item==='string'?item:item.id;if(!participant)continue;const name=`@${participant.split('@')[0]}`;if(update.action==='add'&&cfg.welcome)await sock.sendMessage(update.id,{text:`👋 Welcome ${name}!${cfg.rules?`\nPlease read the group rules with .rules.`:''}`,mentions:[participant]});if(update.action==='remove'&&cfg.goodbye)await sock.sendMessage(update.id,{text:`Goodbye ${name} 👋`,mentions:[participant]});}
  }
  async getGroupCount(sock){if(this.groupCountAt&&Date.now()-this.groupCountAt<60000)return this._groupCount||0;try{const groups=await sock.groupFetchAllParticipating();this._groupCount=Object.keys(groups).length;this.groupCountAt=Date.now();return this._groupCount;}catch{return this._groupCount||0;}}
  async stop(){this.stopping=true;require('../commands/hack').cancelFor(this.db);if(this.reconnectTimer)clearTimeout(this.reconnectTimer);if(this.pairTimeout)clearTimeout(this.pairTimeout);try{this.sock?.end(new Error('Shutdown'));}catch{} }
}

function extractQuoted(message){const raw=message.message||{};const m=raw.ephemeralMessage?.message||raw;const base=m.extendedTextMessage?.contextInfo||m.imageMessage?.contextInfo||m.videoMessage?.contextInfo||m.documentMessage?.contextInfo;return base?.quotedMessage?{message:base.quotedMessage,participant:base.participant,sender:base.participant,key:{remoteJid:base.remoteJid||message.key.remoteJid,id:base.stanzaId,participant:base.participant,fromMe:base.participant===message.key.remoteJid}}:null;}
function extractText(message){const m=message.ephemeralMessage?.message||message.viewOnceMessage?.message||message.viewOnceMessageV2?.message||message;return m.conversation||m.extendedTextMessage?.text||m.imageMessage?.caption||m.videoMessage?.caption||m.documentMessage?.caption||m.buttonsResponseMessage?.selectedButtonId||m.listResponseMessage?.singleSelectReply?.selectedRowId||m.templateButtonReplyMessage?.selectedId||'';}

function acceptSelfCommand(message,sock,config,sentIds=[]){
  const ownerJid=`${config.ownerNumber}@s.whatsapp.net`;
  const ownJid=jidNormalizedUser(sock.user?.id||'');
  if(!config.ownerNumber||ownJid!==ownerJid)return false;
  const remote=jidNormalizedUser(message.key.remoteJid||'');
  const ownLid=sock.user?.lid?jidNormalizedUser(sock.user.lid):null;
  if(!/@(s\.whatsapp\.net|lid|g\.us)$/.test(remote))return false;
  if(!message.key.id||sentIds.includes(message.key.id))return false;
  return extractText(message.message).trim().startsWith(config.prefix);
}
module.exports={RaymonBot,extractText,extractQuoted,logger,acceptSelfCommand};
