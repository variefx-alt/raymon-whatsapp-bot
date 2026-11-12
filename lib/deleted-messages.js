const {jidNormalizedUser,proto,WAMessageStubType}=require('@whiskeysockets/baileys');
const {downloadVerifiedMedia}=require('./media-download');

const setting='deletedMessages.enabledAt';
const retentionMs=30*60*1000;
const maxEntries=500;
const usage='Usage: .delete msg on or .delete msg off';

const deletedMessagesCommand={
  name:'delete msg',description:'Send recently deleted messages to your private chat',
  usage:'.delete msg on|off',category:'Owner controls',ownerOnly:true,prefixOnly:true,
  async execute(ctx,args){
    const choice=args[0]?.toLowerCase();
    if(args.length!==1||!['on','off'].includes(choice))return {ok:false,message:usage};
    const enabled=choice==='on';
    if(enabled){if(!ctx.db.get(setting,0))ctx.db.set(setting,Date.now());}
    else {ctx.db.set(setting,0);ctx.deletedMessages?.clear();}
    return {ok:true,message:enabled?'Deleted-message copies are ON for this account. Recent messages deleted for everyone will go to your private chat.':'Deleted-message copies are OFF for this account.'};
  }
};

function chatIds(key){
  const chat=jidNormalizedUser(key?.remoteJid||'');
  if(/^\d+(?:-\d+)?@g\.us$/.test(chat))return [chat];
  if(!/^\d+@(s\.whatsapp\.net|lid)$/.test(chat))return [];
  const alt=jidNormalizedUser(key.remoteJidAlt||'');
  return alt!==chat&&/^\d+@(s\.whatsapp\.net|lid)$/.test(alt)?[chat,alt]:[chat];
}

function copyContent(message){
  if(!message||message.ephemeralMessage||message.viewOnceMessage||message.viewOnceMessageV2||message.viewOnceMessageV2Extension)return null;
  const text=message.conversation||message.extendedTextMessage?.text;
  if(text&&!message.extendedTextMessage?.contextInfo?.expiration)return {text:text.slice(0,8192)};
  for(const type of ['image','video','audio','sticker','document']){
    const media=message[`${type}Message`];
    if(!media||media.viewOnce||media.contextInfo?.expiration||!media.mediaKey?.length)continue;
    const {mediaKey,fileSha256,url,directPath,mimetype,ptt,fileName,caption}=media;
    return {type,message:{mediaKey,fileSha256,url:url?.slice(0,4096),directPath:directPath?.slice(0,4096)},mimetype:mimetype?.slice(0,128),ptt:ptt===true,fileName:fileName?.slice(0,255),caption:caption?.slice(0,750)};
  }
  return null;
}

class DeletedMessages {
  constructor(bot,download=downloadVerifiedMedia){
    this.bot=bot;
    this.download=download;
    this.entries=new Map();
    this.generation=0;
    this.inFlight=0;
  }
  clear(){
    this.entries.clear();
    this.generation++;
    clearInterval(this.timer);
    this.timer=null;
  }
  prune(now){
    for(const [id,entry] of this.entries){
      if(entry.expires<=now)this.entries.delete(id);
    }
    if(!this.entries.size){clearInterval(this.timer);this.timer=null;}
  }
  observe(messages,sock){
    const enabledAt=this.bot.db.get(setting,0);
    if(!enabledAt||!/^\d+$/.test(this.bot.config.ownerNumber||''))return;
    const now=Date.now();
    this.prune(now);
    for(const item of messages){
      if(!item)continue;
      const {key,message,messageTimestamp}=item;
      if(!key?.id||key.fromMe)continue;
      const chats=chatIds(key);
      if(!chats.length)continue;
      const timestamp=Number(messageTimestamp);
      const seconds=timestamp>1e12?timestamp/1000:timestamp;
      if(!Number.isFinite(seconds)||seconds<Math.floor(Math.max(enabledAt,this.bot.startedAt,now-retentionMs)/1000))continue;
      const revoke=message?.protocolMessage;
      if(revoke?.type===proto.Message.ProtocolMessage.Type.REVOKE){
        // The outer key identifies the actual chat; the protocol key supplies the original ID.
        void this.recover({...key,id:revoke.key?.id},sock);
        continue;
      }
      const content=copyContent(message);
      if(!content)continue;
      const id=JSON.stringify([chats[0],key.id]);
      if(this.entries.has(id))continue;
      const sender=jidNormalizedUser(key.participantAlt||key.participant||(!chats[0].endsWith('@g.us')?chats[0]:''));
      this.entries.set(id,{chats,messageId:key.id,content,expires:now+retentionMs,sender});
      if(this.entries.size>maxEntries)this.entries.delete(this.entries.keys().next().value);
    }
    if(this.entries.size&&!this.timer){
      this.timer=setInterval(()=>this.prune(Date.now()),60_000);
      this.timer.unref();
    }
  }
  async updates(updates,sock){
    for(const {key,update} of updates){
      if(update?.messageStubType===WAMessageStubType.REVOKE&&update.key?.fromMe!==true){
        await this.recover(key,sock);
      }
    }
  }
  async recover(key,sock){
    const {bot}=this;
    const generation=this.generation;
    const enabledAt=bot.db.get(setting,0);
    const active=()=>enabledAt&&generation===this.generation&&bot.db.get(setting,0)===enabledAt&&sock===bot.sock&&!bot.socketClosed&&!bot.stopping&&!bot.sessionPaused?.();
    if(!active()||!key?.id||key.fromMe||!/^\d+$/.test(bot.config.ownerNumber||''))return;
    const chats=chatIds(key);
    if(!chats.length)return;
    let entry;
    for(const candidate of this.entries.values()){
      if(candidate.messageId===key.id&&candidate.chats.some(chat=>chats.includes(chat))){entry=candidate;break;}
    }
    if(!entry?.content||entry.expires<=Date.now())return;
    const {content,sender}=entry;
    entry.content=null; // Keep only the lookup key until expiry to absorb duplicate events.
    if(!content.text){if(this.inFlight>=3)return;this.inFlight++;}
    try{
      const target=`${bot.config.ownerNumber}@s.whatsapp.net`;
      const group=chats[0].endsWith('@g.us');
      const subject=group?String(bot.db.group?.(chats[0])?.subject||'Group chat').replace(/[\r\n]+/g,' ').slice(0,100):'Private chat';
      const label=`🗑️ Deleted message · ${subject}\nFrom: ${sender.split('@')[0]||'Unknown sender'}`;
      if(content.text){await sock.sendMessage(target,{text:`${label}\n\n${content.text}`});return;}
      const data=await this.download(content,Math.min(bot.config.maxMediaBytes||8*1024*1024,8*1024*1024));
      if(!active())return;
      const {type,mimetype,ptt,fileName,caption}=content;
      if(type==='audio'||type==='sticker'){
        await sock.sendMessage(target,{text:label});
        if(active())await sock.sendMessage(target,type==='audio'?{audio:data,ptt,mimetype:mimetype||'audio/ogg; codecs=opus'}:{sticker:data});
      }else{
        const body={[type]:data,caption:caption?`${label}\n\n${caption}`:label};
        if(type==='document')Object.assign(body,{fileName:fileName||'deleted-file',mimetype:mimetype||'application/octet-stream'});
        await sock.sendMessage(target,body);
      }
    }catch{
      bot.log?.warn('Could not deliver a deleted-message copy.');
    }finally{if(!content.text)this.inFlight--;}
  }
}

module.exports={DeletedMessages,deletedMessagesCommand};
