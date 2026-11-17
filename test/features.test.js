const test=require('node:test');
const assert=require('node:assert/strict');
const {RaymonBot,acceptSelfCommand}=require('../lib/bot');
const {StatusReactions}=require('../lib/status');
const {commandMap,executeCommand,helpText}=require('../lib/commands');
const {quotedMedia}=require('../commands/media').mediaHelpers;
function db(){const map=new Map();return {get:(k,d)=>map.has(k)?map.get(k):d,set:(k,v)=>map.set(k,v),increment:k=>map.set(k,(map.get(k)||0)+1),wasStatusProcessed:k=>map.has('done:'+k),markStatusProcessed:k=>map.set('done:'+k,true),stat:k=>map.get(k)||0};}
test('public commands react with lightning; owner controls stay protected',async()=>{
 const database=db();database.set('mode','public');const sent=[];
 const ctx={db:database,config:{ownerNumber:'111'},senderNumber:'222',sender:'222@s.whatsapp.net',jid:'group@g.us',isGroup:true,message:{key:{id:'cmd'}},sock:{sendMessage:async(...a)=>sent.push(a)},logger:{error(){}}};
 assert.equal((await executeCommand(ctx,'ping')).ok,true);assert.equal(sent[0][1].react.text,'⚡');
 assert.equal((await executeCommand(ctx,'mode',['private'])).ok,false);assert.equal(database.get('mode'),'public');
});
test('owner prefix commands work in groups and other DMs but not statuses',()=>{
 const sock={user:{id:'111@s.whatsapp.net'}};const config={ownerNumber:'111',prefix:'.'};
 for(const remoteJid of ['123@g.us','222@s.whatsapp.net'])assert.equal(acceptSelfCommand({key:{id:'test',fromMe:true,remoteJid},message:{conversation:'.ping'}},sock,config),true);
 assert.equal(acceptSelfCommand({key:{id:'test',remoteJid:'status@broadcast'},message:{conversation:'.ping'}},sock,config),false);
});
test('view-once wrappers and flagged media are rejected',async()=>{
 for(const message of [{viewOnceMessage:{message:{imageMessage:{}}}},{ephemeralMessage:{message:{viewOnceMessageV2:{message:{videoMessage:{}}}}}},{imageMessage:{viewOnce:true}}]){
 assert.throws(()=>quotedMedia({quoted:{message}}),/View-once/);
 const result=await commandMap.get('vv').execute({config:{},quoted:{message}},[]);assert.equal(result.ok,false);
 }
});
test('status includes recipient, records success afterward and prevents duplicates',async()=>{
 const database=db();database.set('statusReact',true);database.set('statusView',true);const sent=[];
 const sock={readMessages:async()=>sent.push('read'),sendMessage:async(j,c,o)=>{assert.equal(database.wasStatusProcessed('one:222@s.whatsapp.net'),false);sent.push(o);}};
 const bot=Object.create(RaymonBot.prototype);Object.assign(bot,{db:database,config:{statusEmojis:['❤️']},sock,connected:true});
 bot.statusHandler=new StatusReactions(bot,{ackTimeoutMs:5,spacingMs:0});
 const msg={key:{remoteJid:'status@broadcast',id:'one',participant:'222@s.whatsapp.net'},message:{videoMessage:{}}};
 await bot.handleStatus(msg,sock);await bot.handleStatus(msg,sock);
 assert.equal(sent.length,2);assert.deepEqual(sent[1].statusJidList,['222@s.whatsapp.net']);assert.equal(database.stat('status.reactions'),1);
});
test('failed status delivery is not marked processed',async()=>{
 const database=db();database.set('statusReact',true);
 const sock={sendMessage:async()=>{throw Error('failure');}};const bot=Object.create(RaymonBot.prototype);Object.assign(bot,{db:database,config:{statusEmojis:['❤️']},sock,connected:true});
 bot.statusHandler=new StatusReactions(bot,{ackTimeoutMs:5,spacingMs:0});
 await bot.handleStatus({key:{remoteJid:'status@broadcast',id:'bad',participant:'222@s.whatsapp.net'},message:{imageMessage:{}}},sock);
 assert.equal(database.wasStatusProcessed('bad:222@s.whatsapp.net'),false);assert.equal(database.stat('status.failures'),1);
});
test('help retains descriptions and permission notes',()=>{assert.match(helpText('kick'),/Group admin/);assert.match(helpText('Media tools'),/\.vv/);});
test('category lists show only command names and honor the active prefix',()=>{
 const media=[...commandMap.values()].filter(command=>command.category==='Media tools'&&!command.hidden);
 assert.deepEqual(helpText('Media tools',{prefix:'!'}).split('\n'),
  ['╭────〈 *MEDIA TOOLS* 〉',...media.map(command=>'│ !'+command.name),'╰────────────────●']);
 assert.match(helpText('!savestatus',{prefix:'!'}),/Usage: !savestatus/);
 assert.match(helpText('!savestatus',{prefix:'!'}),/Save an image\/video status/);
});
test('menu sends the supplied image with the menu as its caption',async()=>{
 let sent;await commandMap.get('menu').execute({db:db(),config:{},jid:'self',message:{},sock:{sendMessage:async(...args)=>{if(!sent)sent=args;}}});
 assert.match(sent[1].image.url,/assets\/menu-still.jpg$/);assert.match(sent[1].caption,/RAYMON BOT/);
});
test('group admin check matches the paired account LID without granting non-admins access',async()=>{
 const bot=Object.create(RaymonBot.prototype);Object.assign(bot,{config:{ownerNumber:'111'},db:db(),authState:{creds:{me:{lid:'444@lid'}}}});
 const sock={user:{id:'111:2@s.whatsapp.net'},groupMetadata:async()=>({participants:[{id:'444@lid',admin:'admin'},{id:'222@lid',admin:null}]} )};
 const ctx=bot.getCtx({key:{remoteJid:'group@g.us',fromMe:true,participant:'444@lid'},message:{conversation:'.kick'}},sock);
 assert.equal(await ctx.isGroupAdmin(ctx.sender,ctx.jid),true);assert.equal(await ctx.isGroupAdmin('222@lid',ctx.jid),false);
});
test('pair validates owner context, numbers, duplicates and session cap',async()=>{
 const {SessionManager}=require('../lib/sessions');const manager=new SessionManager({ownerNumber:'111',pairingNumber:'111'},db(),class{});
 const ctx={config:{ownerNumber:'111'}};assert.equal((await manager.pair(ctx,'bad')).ok,false);
 assert.equal((await manager.pair({config:{ownerNumber:'222'}},'12345678901')).ok,false);
 manager.sessions.set('12345678901',{});assert.equal((await manager.pair(ctx,'12345678901')).ok,false);
 manager.sessions.set('2',{});manager.sessions.set('3',{});assert.equal((await manager.pair(ctx,'12345678902')).ok,false);
});

test('vv sends available media to each requester DM and honors owner disable',async()=>{
 const {forwardAvailableMedia}=require('../commands/media').mediaHelpers;
 const database=db();let downloads=0;const sent=[];
 const ctx={config:{ownerNumber:'111',maxMediaBytes:500},sender:'111@s.whatsapp.net',senderNumber:'111',db:database,quoted:{message:{viewOnceMessageV2:{message:{imageMessage:{mediaKey:Buffer.from('key'),directPath:'/media',viewOnce:true}}}}},sock:{sendMessage:async(...args)=>sent.push(args)}};
 const download=async()=>{downloads++;return Buffer.from('image');};
 assert.equal((await forwardAvailableMedia(ctx,[],download)).ok,true);assert.equal(sent[0][0],'111@s.whatsapp.net');assert.equal(sent[0][1].viewOnce,undefined);
 await commandMap.get('disable').execute(ctx,['.vv']);assert.equal((await forwardAvailableMedia(ctx,[],download)).ok,false);assert.equal(downloads,1);
 await commandMap.get('enable').execute(ctx,['.vv']);assert.equal((await forwardAvailableMedia({...ctx,senderNumber:'222',sender:'222@s.whatsapp.net'},[],download)).ok,true);assert.equal(sent.at(-1)[0],'222@s.whatsapp.net');
 assert.equal((await forwardAvailableMedia(ctx,['222'],download)).ok,false);
 const unavailable={...ctx,quoted:{message:{imageMessage:{viewOnce:true}}}};assert.equal((await forwardAvailableMedia(unavailable,[],download)).ok,false);
});

test('vv dispatcher metadata never replaces the download function',async()=>{
 const database=db();database.set('mode','public');
 const ctx={db:database,config:{ownerNumber:'111',maxMediaBytes:1000},senderNumber:'111',sender:'111@s.whatsapp.net',jid:'111@s.whatsapp.net',isGroup:false,logger:{error(){},warn(){}},quoted:{message:{imageMessage:{mediaKey:Buffer.alloc(32),url:'https://example.com/unavailable'}}},sock:{sendMessage:async()=>{}}};
 const result=await executeCommand(ctx,'vv',[]);
 assert.equal(result.ok,false);assert.match(result.message,/MEDIA_LOCATION_MISSING/);assert.doesNotMatch(result.message,/MEDIA_TYPE_ERROR/);
});

test('vv dm retrieves recent self-sent private media only from Message Yourself',async()=>{
 const {RaymonBot}=require('../lib/bot');
 const {forwardAvailableMedia}=require('../commands/media').mediaHelpers;
 const bot={config:{ownerNumber:'111'},db:db()};
 const self='111@s.whatsapp.net',peer='222@s.whatsapp.net',sent=[];
 const media={mediaKey:Buffer.from('key'),directPath:'/available',viewOnce:true};
 const now=Date.now();
 const remember=(key,stamp=now)=>RaymonBot.prototype.rememberOwnViewOnce.call(bot,{
  key:{id:'media',remoteJid:peer,fromMe:true,...key},messageTimestamp:Math.floor(stamp/1000),message:{imageMessage:media}
 },'111');
 try{
  remember({fromMe:false});
  remember({remoteJid:'group@g.us'});
  remember({},now-5*60_000);
  assert.equal(bot.lastOwnViewOnce,undefined);
  remember({});
  const ctx={config:bot.config,db:bot.db,isOwner:true,sender:self,botJid:self,jid:self,
   message:{key:{fromMe:true}},recentOwnViewOnce:()=>bot.lastOwnViewOnce?.media,
   sock:{sendMessage:async(target,payload)=>sent.push({target,payload})}};
  const download=async item=>{assert.equal(item.message,media);return Buffer.from('image');};
  assert.equal((await forwardAvailableMedia({...ctx,jid:peer},['dm'],download)).ok,false);
  assert.equal((await forwardAvailableMedia({...ctx,message:{key:{fromMe:false}}},['dm'],download)).ok,false);
  assert.equal((await forwardAvailableMedia(ctx,['dm'],download)).ok,true);
  assert.equal(sent.length,1);
  assert.equal(sent[0].target,self);
 }finally{clearTimeout(bot.ownViewOnceTimer);}
});
