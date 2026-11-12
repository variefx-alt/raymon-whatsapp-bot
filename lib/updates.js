const {jidNormalizedUser,generateMessageIDV2}=require('@whiskeysockets/baileys');
const {current,renderRelease}=require('./releases');
const {noticeParts}=require('./presentation');
const {createHash,randomUUID}=require('node:crypto');
const path=require('node:path');
const {isOwnerNumber}=require('./ownership');
const valid=jid=>typeof jid==='string'&&/^\d+@(s\.whatsapp\.net|lid)$/.test(jid);
const identities=values=>[...new Set(values.filter(Boolean).map(jid=>jidNormalizedUser(String(jid))).filter(valid))];
function rows(db,sql,params=[]){const stmt=db.db.prepare(sql);try{stmt.bind(params);const out=[];while(stmt.step())out.push(stmt.getAsObject());return out;}finally{stmt.free();}}
const accountId=bot=>bot.config.ownerNumber?`owner:${bot.config.ownerNumber}`:jidNormalizedUser(bot.sock?.user?.id||'')||bot.config.authDir;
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
     if(!existing||(rank[notice.state]||0)>(rank[existing.state]||0)||notice.state===existing.state&&(notice.part||0)>(existing.part||0))this.save({...notice,recipient:jid},false);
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
  const r={attempts:0,next_at:0,part:0,...record,updated_at:this.now()};
  this.db.db.run('INSERT INTO update_notices(release,recipient,state,message_id,account,attempts,next_at,updated_at,part) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(release,recipient) DO UPDATE SET state=excluded.state,message_id=excluded.message_id,account=excluded.account,attempts=excluded.attempts,next_at=excluded.next_at,updated_at=excluded.updated_at,part=excluded.part',[r.release,r.recipient,r.state,r.message_id,r.account,r.attempts,r.next_at,r.updated_at,r.part]);if(persist)this.db.persist();return r;
 }
 recover(){this.db.db.run("UPDATE update_notices SET state='unconfirmed',updated_at=? WHERE state='sending'",[this.now()]);this.db.persist();}
}

class UpdateAlerts{
 constructor(sessions,db,{release=current,initialDelayMs=5000,intervalMs=2000,timeoutMs=10000,now=Date.now,automatic=true}={}){
  this.sessions=sessions;this.store=new UpdateUsers(db,now);this.release=release;this.text=renderRelease(release);this.initialDelayMs=initialDelayMs;this.intervalMs=intervalMs;this.timeoutMs=timeoutMs;this.now=now;this.automatic=automatic;this.store.recover();
 }
 bots(){return [this.sessions.primary,...[...this.sessions.sessions.values()].map(entry=>entry.bot)].filter(Boolean);}
 route(account){
  const bots=this.bots();
  let bot=bots.find(item=>accountId(item)===account||item.config.authDir===account);
  if(!bot&&typeof account==='string'&&path.isAbsolute(account)){
   // Older databases stored an absolute auth path, which can change after redeployment.
   const number=account.match(/(?:^|\/)accounts\/(\d{8,15})\/auth$/)?.[1];
   bot=number?bots.find(item=>item!==this.sessions.primary&&item.config.ownerNumber===number):this.sessions.primary;
  }
  return bot?.connected&&!bot.stopping&&!bot.loggedOut&&!bot.socketClosed&&!bot.sessionPaused?.()&&bot.sock?.sendMessage?bot:null;
 }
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
 announce(ctx,text){
  if(!isOwnerNumber(this.sessions.config,ctx.senderNumber))return {ok:false,message:'Only a verified main bot owner can announce.'};
  text=String(text||'').trim();
  if(!text||text.length>3500)return {ok:false,message:'Usage: .announce message (1–3500 characters).'};
  if(!ctx.message?.key?.id)return {ok:false,message:'The announcement needs a verified command message.'};
  const source=createHash('sha256').update(JSON.stringify([ctx.senderNumber,ctx.message.key.id,ctx.message.key.remoteJid||ctx.jid])).digest('hex');
  const existing=this.store.db._one('SELECT id FROM announcements WHERE source=?',[source]);
  if(existing)return {ok:false,message:'That announcement has already been queued.'};
  const id=`announce-${randomUUID()}`,users=this.store.users(),db=this.store.db;
  db.db.run('BEGIN');try{
   db.db.run('INSERT INTO announcements(id,source,body,created_at) VALUES(?,?,?,?)',[id,source,`📣 *RAYMON BOT — ANNOUNCEMENT*\n\n${text}`,this.now()]);
   for(const user of users)this.store.save({release:id,recipient:user.jid,state:'pending',message_id:'',account:user.account},false);
   db.db.run('COMMIT');db.persist();
  }catch(error){try{db.db.run('ROLLBACK');}catch{}throw error;}
  this.wake();return {ok:true,count:users.length};
 }
 manualWork(){return rows(this.store.db,"SELECT n.*,a.body FROM update_notices n JOIN announcements a ON a.id=n.release WHERE n.state='pending' ORDER BY a.created_at,n.recipient");}
 banned(user){
  return user?.aliases.some(jid=>this.sessions.isBanned?.(jid.endsWith('@s.whatsapp.net')?jid.split('@')[0]:null,jid));
 }
 hasWork(){
  const users=this.store.users();
  if(this.manualWork().some(n=>this.route(n.account)&&!this.banned(users.find(user=>user.jid===n.recipient))))return true;
  return users.some(user=>{
   const notice=this.store.notice(this.release.id,user.jid);
   return user.enabled&&!this.banned(user)&&(!notice||notice.state==='pending')&&this.route(notice?.account||user.account);
  });
 }
 async step(){
  const users=this.store.users();
  const work=[...this.manualWork().map(n=>({id:n.release,text:n.body,user:users.find(u=>u.jid===n.recipient),manual:true})),...users.filter(u=>u.enabled).map(user=>({id:this.release.id,text:this.text,user,manual:false}))];
  for(const job of work){
   let user=job.user;if(this.stopped)return;if(!user||this.banned(user))continue;
   let notice=this.store.notice(job.id,user.jid);if(notice&&notice.state!=='pending')continue;
   if(notice?.next_at>this.now())continue;
   const bot=this.route(notice?.account||user.account);if(!bot)continue;
   const sock=bot.sock;
   user=await this.verifiedUser(user,bot);
   if(!user||this.banned(user)||(!job.manual&&!user.enabled)||this.stopped||this.route(notice?.account||user.account)!==bot||bot.sock!==sock)continue;
   notice=this.store.notice(job.id,user.jid);
   if(notice&&notice.state!=='pending'||notice?.next_at>this.now())continue;
   const target=user.aliases.find(id=>id.endsWith('@s.whatsapp.net'))||user.jid;
   const parts=noticeParts(job.text),part=notice?.part||0;
   // Reserve durably BEFORE each external send. Never replay an ambiguous crash.
   notice=this.store.save({...notice,release:job.id,recipient:user.jid,state:'sending',message_id:notice?.message_id||generateMessageIDV2(sock.user?.id),account:accountId(bot),attempts:(notice?.attempts||0)+1,part});
   let timer;
   try{
    await Promise.race([sock.sendMessage(target,parts[part],{messageId:notice.message_id}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('UPDATE_SEND_TIMEOUT')),this.timeoutMs);})]);
    this.store.save({...notice,...(part+1<parts.length?{state:'pending',part:part+1,message_id:'',attempts:0,next_at:0}:{state:'sent'})});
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
