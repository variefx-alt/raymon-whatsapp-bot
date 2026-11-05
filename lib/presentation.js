const path=require('node:path');
const fs=require('node:fs');
const {chunks}=require('./text');
const assets={announcement:path.join(__dirname,'../assets/announcements.jpg'),still:path.join(__dirname,'../assets/menu-still.jpg'),animation:path.join(__dirname,'../assets/menu-animation.mp4')};
const lists=new Set(['menu','help','dashboard','settings','groups','groupinfo','botinfo','botstats','status','statusstats','leaderboard']);
const queues=new WeakMap();
function noticeParts(text){const parts=chunks(String(text),900);return [{image:{url:assets.announcement},caption:parts.shift()||'RAYMON BOT'},...chunks(parts.join('')).map(text=>({text}))];}
async function sendNotice(ctx,text){for(const body of noticeParts(text))await ctx.sock.sendMessage(ctx.jid,body);return {ok:true,sent:true};}
function sendList(ctx,text,{target=ctx.jid,mentions=[]}={}){
 const previous=queues.get(ctx.db)||Promise.resolve();
 const pending=previous.catch(()=>{}).then(async()=>{
  const index=ctx.db.get('presentation.next',0)===1?1:0,file=index?assets.animation:assets.still;
  const parts=chunks(String(text),900),caption=parts.shift()||'RAYMON BOT';
  const opts=target===ctx.jid&&ctx.message?{quoted:ctx.message}:{};
  if(fs.existsSync(file)){
   const body=index?{video:{url:file},gifPlayback:true,mimetype:'video/mp4',seconds:6,width:540,height:304,jpegThumbnail:fs.readFileSync(path.join(__dirname,'../assets/menu-animation-thumb.jpg')),caption,mentions}:{image:{url:file},caption,mentions};
   await ctx.sock.sendMessage(target,body,opts);
   ctx.db.set('presentation.next',index?0:1);
   for(const part of chunks(parts.join('')))await ctx.sock.sendMessage(target,{text:part,mentions});
  }else{
   ctx.logger?.warn?.('List artwork is unavailable. Sending the complete text instead.');
   for(const part of chunks(String(text)))await ctx.sock.sendMessage(target,{text:part,mentions},opts);
  }
  return {ok:true,sent:true};
 });
 queues.set(ctx.db,pending);return pending;
}
module.exports={assets,lists,noticeParts,sendList,sendNotice};
