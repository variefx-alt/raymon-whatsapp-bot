const {jidNormalizedUser,generateMessageIDV2}=require('@whiskeysockets/baileys');
const {current,renderRelease}=require('./releases');
const valid=jid=>typeof jid==='string'&&/^\d+@(s\.whatsapp\.net|lid)$/.test(jid);
const identities=values=>[...new Set(values.filter(Boolean).map(jid=>jidNormalizedUser(String(jid))).filter(valid))];
function rows(db,sql,params=[]){const stmt=db.db.prepare(sql);try{stmt.bind(params);const out=[];while(stmt.step())out.push(stmt.getAsObject());return out;}finally{stmt.free();}}
const accountId=bot=>bot.config.authDir||jidNormalizedUser(bot.sock?.user?.id||'');
class UpdateUsers{
 constructor(db,now=Date.now){this.db=db;this.now=now;}
 users(){return rows(this.db,'SELECT * FROM update_users ORDER BY seen_at,jid').map(row=>({...row,aliases:JSON.parse(row.aliases),enabled:!!row.enabled}));}
 register(ids,account){
  ids=identities(ids);if(!ids.length||!account)return null;
  const matches=this.users().filter(user=>user.aliases.some(id=>ids.includes(id))),first=matches[0];
  const aliases=identities([...ids,...matches.flatMap(user=>user.aliases)]),jid=first?.jid||aliases.find(id=>id.endsWith('@s.whatsapp.net'))||aliases[0];
  const enabled=matches.every(user=>user.enabled);
  this.db.db.run('BEGIN');
  try{
   this.db.db.run('INSERT INTO update_users(jid,aliases,enabled,account,seen_at) VALUES(?,?,?,?,?) ON CONFLICT(jid) DO UPDATE SET aliases=excluded.aliases,enabled=excluded.enabled,account=excluded.account,seen_at=excluded.seen_at',[jid,JSON.stringify(aliases),enabled?1:0,account,this.now()]);
   // Coalesce a previously separate PN/LID record without losing an opt-out or notice.
   for(const other of matches.filter(user=>user.jid!==jid)){
    for(const notice of rows(this.db,'SELECT * FROM update_notices WHERE recipient=?',[other.jid])){
     const existing=this.notice(notice.release,jid),rank={sent:5,sending:4,unconfirmed:4,failed:3,pending:1};
     if(!existing||(rank[notice.state]||0)>(rank[existing.state]||0))this.save({...notice,recipient:jid},false);
    }
    this.db.db.run('DELETE FROM update_notices WHERE recipient=?',[other.jid]);this.db.db.run('DELETE FROM update_users WHERE jid=?',[other.jid]);
   }
   this.db.db.run('COMMIT');this.db.persist();
  }catch(error){try{this.db.db.run('ROLLBACK');}catch{}throw error;}
  return {jid,aliases,enabled,account,seen_at:this.now()};
 }
 preference(jid,enabled){this.db.db.run('UPDATE update_users SET enabled=? WHERE jid=?',[enabled?1:0,jid]);this.db.persist();}
 importPlayers(players,account){
  const known=new Set(this.users().flatMap(user=>user.aliases)),ids=identities(players.map(player=>player.user)).filter(id=>!known.has(id));
  if(!ids.length)return;
  this.db.db.run('BEGIN');try{
   for(const jid of ids)this.db.db.run('INSERT OR IGNORE INTO update_users(jid,aliases,enabled,account,seen_at) VALUES(?,?,1,?,?)',[jid,JSON.stringify([jid]),account,this.now()]);
   this.db.db.run('COMMIT');this.db.persist();
  }catch(error){try{this.db.db.run('ROLLBACK');}catch{}throw error;}
 }
 notice(release,recipient){return this.db._one('SELECT * FROM update_notices WHERE release=? AND recipient=?',[release,recipient]);}
 save(record,persist=true){
  const r={attempts:0,next_at:0,...record,updated_at:this.now()};
  this.db.db.run('INSERT INTO update_notices(release,recipient,state,message_id,account,attempts,next_at,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(release,recipient) DO UPDATE SET state=excluded.state,message_id=excluded.message_id,account=excluded.account,attempts=excluded.attempts,next_at=excluded.next_at,updated_at=excluded.updated_at',[r.release,r.recipient,r.state,r.message_id,r.account,r.attempts,r.next_at,r.updated_at]);if(persist)this.db.persist();return r;
 }
 recover(){this.db.db.run("UPDATE update_notices SET state='unconfirmed',updated_at=? WHERE state='sending'",[this.now()]);this.db.persist();}
}

class UpdateAlerts{
 constructor(sessions,db,{release=current,initialDelayMs=5000,intervalMs=2000,timeoutMs=10000,now=Date.now,automatic=true}={}){
  this.sessions=sessions;this.store=new UpdateUsers(db,now);this.release=release;this.text=renderRelease(release);this.initialDelayMs=initialDelayMs;this.intervalMs=intervalMs;this.timeoutMs=timeoutMs;this.now=now;this.automatic=automatic;this.store.recover();
 }
 bots(){return [this.sessions.primary,...[...this.sessions.sessions.values()].map(entry=>entry.bot)].filter(Boolean);}
 route(account){return this.bots().find(bot=>accountId(bot)===account&&bot.connected&&!bot.stopping&&!bot.loggedOut&&!bot.socketClosed&&bot.sock?.sendMessage);}
 connected(bot){
  if(this.stopped)return;
  const owner=`${bot.config.ownerNumber}@s.whatsapp.net`,self=jidNormalizedUser(bot.sock?.user?.id||'');
  if(valid(owner))this.store.register([owner,...(owner===self?[self,bot.sock.user?.lid,bot.authState?.creds?.me?.lid]:[])],accountId(bot));
  // Scores are evidence of actual game use; ordinary contacts/group membership are not.
  this.store.importPlayers(bot.db.leaderboard?.(5000)||[],accountId(bot));
  this.wake(this.initialDelayMs);
 }
 register(ctx){
  const bot=this.bots().find(item=>item.sock===ctx.sock);if(!bot)return null;
  const ids=[ctx.sender,ctx.senderNumber?`${ctx.senderNumber}@s.whatsapp.net`:null];
  if(ctx.message?.key?.fromMe){const own=jidNormalizedUser(bot.sock?.user?.id||'');if(ids.some(id=>jidNormalizedUser(id||'')===own))ids.push(bot.sock.user?.lid,bot.authState?.creds?.me?.lid);}
  else ids.push(ctx.message?.key?.participantAlt,...(!ctx.isGroup?[ctx.message?.key?.remoteJidAlt]:[]));
  const user=this.store.register(ids,accountId(bot));this.wake();return user;
 }
 settings(ctx,enabled){const user=this.register(ctx);if(!user)throw Error('User identity unavailable');if(typeof enabled==='boolean'){this.store.preference(user.jid,enabled);user.enabled=enabled;}return user;}
 wake(delay=this.intervalMs){if(!this.automatic||this.stopped||this.timer||this.running)return;this.timer=setTimeout(()=>{this.timer=null;void this.run().catch(()=>this.warn());},delay);this.timer.unref?.();}
 warn(){this.sessions.primary?.log?.warn('Update notice processing failed. Recipient and message details were suppressed.');}
 async verifiedUser(user,bot){
  const hasPn=user.aliases.some(id=>id.endsWith('@s.whatsapp.net')),hasLid=user.aliases.some(id=>id.endsWith('@lid'));
  const mapping=bot.sock?.signalRepository?.lidMapping,method=hasPn?'getLIDForPN':'getPNForLID';
  if(!(hasPn&&hasLid)&&mapping?.[method]){
   let timer;
   try{
    const source=user.aliases.find(id=>hasPn?id.endsWith('@s.whatsapp.net'):id.endsWith('@lid'));
    const alias=await Promise.race([mapping[method](source),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),3000);})]);
    if(valid(jidNormalizedUser(alias||'')))return this.store.register([...user.aliases,alias],user.account);
   }catch{}finally{clearTimeout(timer);}
  }
  return this.store.users().find(item=>item.jid===user.jid);
 }
 async run(){
  if(this.stopped||this.running)return;this.running=this.step();
  try{return await this.running;}finally{this.running=null;if(!this.stopped&&this.hasWork())this.wake();}
 }
 hasWork(){return this.store.users().some(user=>{const notice=this.store.notice(this.release.id,user.jid);return user.enabled&&(!notice||notice.state==='pending')&&this.route(notice?.account||user.account);});}
 async step(){
  for(let user of this.store.users()){
   if(this.stopped)return;if(!user.enabled)continue;
   let notice=this.store.notice(this.release.id,user.jid);if(notice&&notice.state!=='pending')continue;
   if(notice?.next_at>this.now())continue;
   const bot=this.route(notice?.account||user.account);if(!bot)continue;
   user=await this.verifiedUser(user,bot);
   if(!user?.enabled||this.stopped||!this.route(notice?.account||user.account))continue;
   notice=this.store.notice(this.release.id,user.jid);
   if(notice&&notice.state!=='pending'||notice?.next_at>this.now())continue;
   const sock=bot.sock,target=user.aliases.find(id=>id.endsWith('@s.whatsapp.net'))||user.jid;
   // Reserve durably BEFORE the external send. Never replay an ambiguous crash.
   notice=this.store.save({...notice,release:this.release.id,recipient:user.jid,state:'sending',message_id:notice?.message_id||generateMessageIDV2(sock.user?.id),account:accountId(bot),attempts:(notice?.attempts||0)+1});
   let timer;
   try{
    await Promise.race([sock.sendMessage(target,{text:this.text},{messageId:notice.message_id}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('UPDATE_SEND_TIMEOUT')),this.timeoutMs);})]);
    this.store.save({...notice,state:'sent'});
   }catch(error){
    const safeRetry=error?.output?.statusCode===429||error?.statusCode===429||['ENOTFOUND','EAI_AGAIN','ECONNREFUSED'].includes(error?.code);
    this.store.save({...notice,state:safeRetry&&notice.attempts<3?'pending':safeRetry?'failed':'unconfirmed',next_at:this.now()+30000*notice.attempts});
    this.warn();
   }finally{clearTimeout(timer);}
   return; // One private notice per worker turn, with spacing between users.
  }
 }
 async stop(){this.stopped=true;clearTimeout(this.timer);this.timer=null;await this.running;}
}
module.exports={UpdateAlerts,UpdateUsers,accountId};
