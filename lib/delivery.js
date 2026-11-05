const fs=require('node:fs');
const path=require('node:path');
const {jidNormalizedUser,proto,generateMessageIDV2}=require('@whiskeysockets/baileys');
function normalizeTarget(jid){return /@(s\.whatsapp\.net|lid)$/.test(jid)?jidNormalizedUser(jid):jid;}

// ONLY messages sent by this account, never incoming media. Keep the original
// protobuf (including media references) for WhatsApp's authenticated retry path.
class RetryMessages{
 constructor({directory,now=Date.now,maxItems=500,maxBytes=8*1024*1024,ttl=15*60000,onError=()=>{}}={}){
  this.items=new Map();this.now=now;this.maxItems=maxItems;this.maxBytes=maxBytes;this.ttl=ttl;this.onError=onError;
  this.file=directory?path.join(directory,'.outgoing-retry.json'):null;
  if(this.file){
   try{
    if(fs.statSync(this.file).size>maxBytes*2)throw Error('Cache exceeds limit');
    const saved=JSON.parse(fs.readFileSync(this.file,'utf8'));
    if(saved.version!==1||!Array.isArray(saved.items))throw Error('Invalid cache');
    for(const entry of saved.items){
     if(typeof entry.jid!=='string'||typeof entry.id!=='string'||!Number.isFinite(entry.at)||typeof entry.data!=='string')continue;
     if(this.now()-entry.at>=this.ttl||entry.at>this.now())continue;
     const bytes=Buffer.from(entry.data,'base64');proto.Message.decode(bytes);
     this.items.set(this.key({remoteJid:entry.jid,id:entry.id}),{jid:entry.jid,id:entry.id,at:entry.at,bytes});
    }
    this.prune();this.persist();
   }catch(error){if(error.code!=='ENOENT')this.onError();this.items.clear();}
   this.timer=setInterval(()=>{if(this.prune())this.persist();},60000);this.timer.unref?.();
  }
 }
 key(k){return JSON.stringify([normalizeTarget(k.remoteJid||''),k.id||'']);}
 put(message,target){
  if(!message?.key?.id||!message.message)return;
  const jid=normalizeTarget(target||message.key.remoteJid||'');if(!jid)return;
  try{
   const bytes=Buffer.from(proto.Message.encode(message.message).finish());if(bytes.length>this.maxBytes)return;
   const key=this.key({remoteJid:jid,id:message.key.id});
   this.items.delete(key);this.items.set(key,{jid,id:message.key.id,at:this.now(),bytes});
   this.prune();this.persist();
  }catch{this.onError();}
 }
 get(key){
  if(this.prune())this.persist();
  const item=this.items.get(this.key(key));return item?proto.Message.decode(item.bytes):undefined;
 }
 async resolve(key,sock){
  const exact=this.get(key);if(exact)return exact;
  const jid=normalizeTarget(key?.remoteJid||''),mapping=sock?.signalRepository?.lidMapping;
  const method=jid.endsWith('@s.whatsapp.net')?'getLIDForPN':jid.endsWith('@lid')?'getPNForLID':null;
  if(!method||!mapping?.[method])return undefined;
  try{
   const alias=await mapping[method](jid);
   // Never search by message ID alone: a verified peer mapping is required.
   if(alias)return this.get({...key,remoteJid:alias});
  }catch{this.onError();}
  return undefined;
 }
 prune(){
  let changed=false,total=0;
  for(const [key,item]of this.items){
   if(this.now()-item.at>=this.ttl||item.at>this.now()){this.items.delete(key);changed=true;}
   else total+=item.bytes.length;
  }
  while(this.items.size>this.maxItems||total>this.maxBytes){const [key,item]=this.items.entries().next().value;this.items.delete(key);total-=item.bytes.length;changed=true;}
  return changed;
 }
 persist(){
  if(!this.file)return;
  const tmp=this.file+'.tmp';
  try{
   fs.mkdirSync(path.dirname(this.file),{recursive:true,mode:0o700});
   fs.writeFileSync(tmp,JSON.stringify({version:1,items:[...this.items.values()].map(({bytes,...item})=>({...item,data:bytes.toString('base64')}))}),{mode:0o600});
   fs.chmodSync(tmp,0o600);fs.renameSync(tmp,this.file);
  }catch{try{fs.unlinkSync(tmp);}catch{}this.onError();}
 }
 close(){clearInterval(this.timer);this.prune();this.persist();}
}

// rc14 sendMessage ignores useUserDevicesCache; use the supported socket store.
class DeviceCache{
 constructor({now=Date.now,ttl=30000,maxItems=4096}={}){this.items=new Map();this.now=now;this.ttl=ttl;this.maxItems=maxItems;}
 get(key){const item=this.items.get(key);if(!item)return undefined;if(this.now()-item.at>=this.ttl){this.items.delete(key);return undefined;}return item.value;}
 set(key,value){this.items.delete(key);this.items.set(key,{value,at:this.now()});while(this.items.size>this.maxItems)this.items.delete(this.items.keys().next().value);return true;}
 del(key){return this.items.delete(key);}
 flushAll(){this.items.clear();}
}
function installDelivery(sock,db,cache){
 const send=sock.sendMessage.bind(sock);
 sock.sendMessage=async(jid,content,options={})=>{
  const target=normalizeTarget(jid),messageId=options.messageId||generateMessageIDV2(sock.user?.id);
  db.set('bot.sentIds',[...db.get('bot.sentIds',[]),messageId].slice(-1000));
  const sent=await send(target,content,{...options,messageId});cache.put(sent,target);return sent;
 };
}
module.exports={RetryMessages,DeviceCache,installDelivery,normalizeTarget};
