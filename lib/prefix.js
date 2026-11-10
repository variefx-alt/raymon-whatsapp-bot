const {jidNormalizedUser}=require('@whiskeysockets/baileys');

const validPrefix=value=>typeof value==='string'&&/^[!./#$%&*+,:;=?@^_~-]{1,3}$/.test(value);

function keys(sender,number){
  const jid=jidNormalizedUser(sender||'');
  const phone=/^\d{8,15}$/.test(number||'')?`${number}@s.whatsapp.net`:'';
  return [...new Set([phone,jid].filter(id=>/^\d+@(s\.whatsapp\.net|lid)$/.test(id)))].map(id=>'command.prefix:'+id);
}

function getPrefix(db,config,sender,number){
  let latest;
  for(const key of keys(sender,number)){
    const setting=db?.get(key,null);
    if(validPrefix(setting?.value)&&(!latest||setting.at>latest.at))latest=setting;
  }
  return latest?.value||config?.prefix||'.';
}

function setPrefix(db,sender,number,value){
  const ids=keys(sender,number);
  if(!ids.length||!validPrefix(value))return false;
  const at=Math.max(Date.now(),...ids.map(key=>(db.get(key,null)?.at||0)+1));
  const setting={value,at};
  for(const key of ids)db.set(key,setting);
  return true;
}

module.exports={validPrefix,getPrefix,setPrefix};
