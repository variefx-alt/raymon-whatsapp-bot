const {jidNormalizedUser}=require('@whiskeysockets/baileys');
function normalizeTarget(jid){return /@(s\.whatsapp\.net|lid)$/.test(jid)?jidNormalizedUser(jid):jid;}
class RetryMessages{
 constructor(){this.items=new Map();}
 key(k){return `${normalizeTarget(k.remoteJid||'')}:${k.id||''}`;}
 put(message){if(!message?.key?.id||!message.message)return;this.prune();this.items.set(this.key(message.key),{message:message.message,at:Date.now()});while(this.items.size>150)this.items.delete(this.items.keys().next().value);}
 get(key){this.prune();return this.items.get(this.key(key))?.message;}
 prune(){const now=Date.now();for(const [k,v]of this.items)if(now-v.at>600000)this.items.delete(k);}
}
function installDelivery(sock,db,cache){
 const send=sock.sendMessage.bind(sock);
 sock.sendMessage=async(jid,content,options={})=>{
  const {generateMessageIDV2}=require('@whiskeysockets/baileys');
  const messageId=options.messageId||generateMessageIDV2(sock.user?.id);
  db.set('bot.sentIds',[...db.get('bot.sentIds',[]),messageId].slice(-1000));
  const sent=await send(normalizeTarget(jid),content,{...options,messageId,useUserDevicesCache:false});
  cache.put(sent);return sent;
 };
}
module.exports={RetryMessages,installDelivery,normalizeTarget};
