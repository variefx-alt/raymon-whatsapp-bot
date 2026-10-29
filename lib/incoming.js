const {jidNormalizedUser}=require('@whiskeysockets/baileys');
function claimIncoming(message,type,startedAt,db){
  if(type!=='notify'||!message.key?.id||!message.key.remoteJid)return false;
  const raw=message.messageTimestamp;
  let timestamp=Number(raw?.toNumber?raw.toNumber():raw);
  if(timestamp>1e12)timestamp=Math.floor(timestamp/1000);
  if(!Number.isFinite(timestamp)||timestamp<Math.floor(startedAt/1000))return false;
  const key=JSON.stringify([jidNormalizedUser(message.key.remoteJid),jidNormalizedUser(message.key.participant||''),message.key.id,!!message.key.fromMe]);
  // Claim durably before effects: a crash must not replay an action.
  return db.claimMessage(key);
}
module.exports={claimIncoming};
