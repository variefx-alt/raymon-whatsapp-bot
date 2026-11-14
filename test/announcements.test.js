const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Database}=require('../lib/database');
const {UpdateAlerts,accountId}=require('../lib/updates');
const {executeCommand,helpText,commandMap}=require('../lib/commands');
const {assets,sendList,noticeParts}=require('../lib/presentation');
const {GeminiAssistant}=require('../commands/ai');
async function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'raymon-announce-')),file=path.join(root,'db.sqlite');
 let db=await new Database(file).init();const sent=[],owner='11111111111';
 const bot={config:{ownerNumber:owner,authDir:path.join(root,'auth')},db,connected:true,log:{warn(){}}};
 bot.sock={user:{id:owner+'@s.whatsapp.net'},sendMessage:async(jid,body,options={})=>{sent.push({jid,...body,options});return {key:{id:'sent'}};}};
 const sessions={config:bot.config,primary:bot,sessions:new Map()};
 let service=new UpdateAlerts(sessions,db,{automatic:false});sessions.updates=service;
 function ctx(number=owner){return {db,sock:bot.sock,config:bot.config,sessions,updates:service,senderNumber:number,sender:number+'@s.whatsapp.net',jid:'group@g.us',isGroup:true,message:{key:{id:'command-'+number,remoteJid:'group@g.us'}},logger:{error(){},warn(){}}};}
 t.after(async()=>{await service.stop();db.close();fs.rmSync(root,{recursive:true,force:true});});
 async function restart(){await service.stop();db.close();db=await new Database(file).init();bot.db=db;service=new UpdateAlerts(sessions,db,{automatic:false});sessions.updates=service;return service;}
 return {get db(){return db;},get service(){return service;},bot,sessions,sent,ctx,restart};
}
test('announce is hidden and only the configured main owner can initiate it; AI cannot broadcast',async t=>{
 const f=await fixture(t),outsider=f.ctx('22222222222');
 assert.equal((await executeCommand(outsider,'announce',['Hello'])).ok,false);
 const child={...outsider,config:{ownerNumber:'22222222222'}};
 assert.equal((await executeCommand(child,'announce',['Hello'])).ok,false);
 assert.equal((await executeCommand(f.ctx(),'announce',['Hello'],true)).ok,false);
 assert.doesNotMatch(helpText(),/\.announce/);assert.equal(helpText('announce',outsider),'');
 assert.match(helpText('announce',f.ctx()),/Main owner/);
 assert.equal(commandMap.get('announce').hidden,true);assert.equal(f.service.manualWork().length,0);
 let request;const ai=new GeminiAssistant({},f.db,{models:{generateContent:async input=>{request=input;return {text:'{"type":"answer","text":"Hello"}'};}}});
 await ai.respond({...f.ctx(),commandMap},'What commands are available?');assert.doesNotMatch(request.config.systemInstruction,/announce:|\.announce/);
});
test('manual announcements ignore opt-outs, snapshot registered users, send only DMs and include the announcement artwork',async t=>{
 const f=await fixture(t);f.service.settings(f.ctx('22222222222'),false);f.service.settings(f.ctx('33333333333'),false);
 const result=await executeCommand(f.ctx(),'announce',['Maintenance','tonight']);assert.equal(result.ok,true);assert.match(result.message,/3 registered/);
 f.sent.length=0;for(let i=0;i<3;i++)await f.service.run();
 assert.equal(f.sent.length,3);assert.ok(f.sent.every(m=>m.jid.endsWith('@s.whatsapp.net')&&m.image.url===assets.announcement&&m.caption.includes('Maintenance tonight')));
 await executeCommand(f.ctx(),'announce',['Duplicate']);assert.equal(f.service.manualWork().length,0);
});
test('queued announcements persist through restart and wait for their own account without resetting preferences',async t=>{
 const f=await fixture(t);f.service.settings(f.ctx('22222222222'),false);
 const result=f.service.announce(f.ctx(),'Server maintenance');assert.equal(result.ok,true);
 f.bot.connected=false;await f.service.run();assert.equal(f.sent.length,0);
 const service=await f.restart();assert.equal(service.store.users()[0].enabled,false);await service.run();assert.equal(f.sent.length,0);
 f.bot.connected=true;await service.run();assert.equal(f.sent.length,1);await service.run();assert.equal(f.sent.length,1);
 assert.equal(service.announce(f.ctx(),'Repeated').ok,false);
});
test('long announcement text uses a caption and complete continuation, each durably tracked across restart',async t=>{
 const f=await fixture(t);f.service.settings(f.ctx('22222222222'),false);const text='Test announcement '+ '😀'.repeat(1200);
 f.service.announce(f.ctx(),text);await f.service.run();assert.equal(f.sent.length,1);assert.ok(f.sent[0].caption.length<=900);
 const service=await f.restart();await service.run();assert.equal(f.sent.length,2);assert.equal(f.sent[1].image,undefined);
 assert.equal(f.sent.map(m=>m.caption||m.text).join(''),`📣 *RAYMON BOT — ANNOUNCEMENT*\n\n${text}`);
 await service.run();assert.equal(f.sent.length,2);
});
test('bad announcement inputs fail before creating jobs, and ambiguous sends are never blindly repeated',async t=>{
 const f=await fixture(t);assert.equal(f.service.announce(f.ctx(),'').ok,false);assert.equal(f.service.announce(f.ctx(),'x'.repeat(3501)).ok,false);
 f.service.settings(f.ctx('22222222222'),false);f.service.announce(f.ctx(),'Hello');let attempts=0;
 f.bot.sock.sendMessage=async()=>{attempts++;throw Error('Connection closed');};await f.service.run();await f.restart();await f.service.run();assert.equal(attempts,1);
});
test('two simultaneous list responses alternate still and animation, preserve all text and persist the next choice',async t=>{
 const f=await fixture(t),ctx=f.ctx(),text='List '+ 'x'.repeat(2200);
 await Promise.all([sendList(ctx,text),sendList(ctx,'Second list')]);
 assert.equal(f.sent.length,2);assert.equal(f.sent[0].image.url,assets.still);assert.equal(f.sent[0].caption,text);
 assert.equal(f.sent[1].video.url,assets.animation);assert.equal(f.sent[1].gifPlayback,true);
 await sendList(ctx,'Third');await f.restart();await sendList(f.ctx(),'Fourth');assert.equal(f.sent.at(-1).video.url,assets.animation);
 assert.equal(f.sent.some(m=>m.image?.url===assets.announcement),false);
});
test('failed list sends do not advance rotation; private dashboard target and mentions are retained',async t=>{
 const f=await fixture(t),ctx=f.ctx();const send=ctx.sock.sendMessage;ctx.sock.sendMessage=async()=>{throw Error('Send failed');};
 await assert.rejects(sendList(ctx,'List'));assert.equal(f.db.get('presentation.next',0),0);ctx.sock.sendMessage=send;
 await sendList(ctx,'Private list',{target:'11111111111@s.whatsapp.net',mentions:['22222222222@s.whatsapp.net']});
 assert.equal(f.sent[0].jid,'11111111111@s.whatsapp.net');assert.equal(f.sent[0].options.quoted,undefined);assert.deepEqual(f.sent[0].mentions,['22222222222@s.whatsapp.net']);
});
test('list replies encode the configured WhatsApp channel on image, GIF and text messages',async t=>{
 const f=await fixture(t),ctx=f.ctx();
 const {generateWAMessageContent}=require('@whiskeysockets/baileys');
 const channelUrl='https://whatsapp.com/channel/0029VbAgWFtJf05e9WdnO71D';
 const mentions=['22222222222@s.whatsapp.net'];
 let lookups=0;
 ctx.config={...ctx.config,channelUrl};
 ctx.sock.newsletterMetadata=async(type,invite)=>{
  assert.deepEqual([type,invite],['invite','0029VbAgWFtJf05e9WdnO71D']);
  lookups++;
  return {id:'120363123456789012@newsletter',thread_metadata:{name:{text:'Raymon Channel'}}};
 };
 await sendList(ctx,'Image list',{mentions});
 await sendList(ctx,'Animated list',{mentions});
 await sendList(ctx,'Text list',{mentions,artwork:false});
 assert.equal(lookups,1);
 const options={upload:async()=>({mediaUrl:'https://example.invalid/mock-media',directPath:'/mock-media'})};
 for(const [index,key] of ['imageMessage','videoMessage','extendedTextMessage'].entries()){
  const {jid,options:sendOptions,...body}=f.sent[index];
  const message=await generateWAMessageContent(body,options);
  assert.deepEqual(message[key].contextInfo.mentionedJid,mentions);
  assert.equal(message[key].contextInfo.isForwarded,true);
  assert.equal(message[key].contextInfo.forwardedNewsletterMessageInfo.newsletterJid,'120363123456789012@newsletter');
 }
 ctx.config={...ctx.config,channelUrl:'https://whatsapp.com/channel/unavailable'};
 ctx.sock.newsletterMetadata=async()=>{throw Error('Metadata unavailable');};
 await sendList(ctx,'Still available');
 assert.equal(f.sent.at(-1).caption,'Still available');
 assert.equal(f.sent.at(-1).contextInfo,undefined);
});
test('announcement and list media are distinct, bundled and renderable without FFmpeg on the host',()=>{
 for(const file of Object.values(assets))assert.ok(fs.statSync(file).size>1000);
 assert.notEqual(assets.announcement,assets.still);assert.match(assets.animation,/\.mp4$/);
 const text='a'.repeat(899)+'😀'.repeat(1800);const parts=noticeParts(text);assert.equal(parts.map(m=>m.caption||m.text).join(''),text);assert.ok(parts[0].caption.length<=900);
});
test('installed Baileys encodes the actual bundled animation and announcement image using a mocked upload',async()=>{
 const {generateWAMessageContent}=require('@whiskeysockets/baileys');
 const options={upload:async()=>({mediaUrl:'https://example.invalid/mock-media',directPath:'/mock-media'})};
 const video=await generateWAMessageContent({video:{url:assets.animation},gifPlayback:true,mimetype:'video/mp4',seconds:6,width:540,height:304,jpegThumbnail:fs.readFileSync(path.join(__dirname,'../assets/menu-animation-thumb.jpg')),caption:'Menu animation'},options);
 assert.equal(video.videoMessage.gifPlayback,true);assert.equal(video.videoMessage.width,540);assert.equal(video.videoMessage.height,304);assert.equal(Number(video.videoMessage.fileLength),fs.statSync(assets.animation).size);
 const photo=await generateWAMessageContent(noticeParts('Announcement test')[0],options);
 assert.equal(photo.imageMessage.caption,'Announcement test');assert.equal(Number(photo.imageMessage.fileLength),fs.statSync(assets.announcement).size);assert.ok(photo.imageMessage.jpegThumbnail.length);
});
test('existing notice tables migrate additively without resetting settings, scores or delivery history',async t=>{
 const f=await fixture(t),db=f.db;
 db.set('mode','public');db.score('22222222222@s.whatsapp.net',7,true);
 db.db.run('DROP TABLE update_notices');
 db.db.run('CREATE TABLE update_notices (release TEXT NOT NULL,recipient TEXT NOT NULL,state TEXT NOT NULL,message_id TEXT NOT NULL,account TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL DEFAULT 0,updated_at INTEGER NOT NULL,PRIMARY KEY(release,recipient))');
 db.db.run('INSERT INTO update_notices VALUES(?,?,?,?,?,?,?,?)',['legacy','22222222222@s.whatsapp.net','sent','legacy-id',accountId(f.bot),1,0,1]);db.persist();
 await f.restart();assert.equal(f.db.get('mode'),'public');assert.equal(f.db.scoreFor('22222222222@s.whatsapp.net').points,7);
 const notice=f.service.store.notice('legacy','22222222222@s.whatsapp.net');assert.equal(notice.state,'sent');assert.equal(notice.message_id,'legacy-id');assert.equal(notice.part,0);
});
test('manual announcements route recipients across isolated linked accounts and do not change their subscriptions',async t=>{
 const f=await fixture(t),child={config:{ownerNumber:'33333333333',authDir:'isolated-child'},connected:true,db:f.db};
 child.sock={user:{id:'33333333333@s.whatsapp.net'},sendMessage:async(jid,body)=>{f.sent.push({jid,...body,child:true});}};f.sessions.sessions.set('33333333333',{bot:child});
 f.service.settings(f.ctx('22222222222'),false);
 f.service.store.register(['44444444444@s.whatsapp.net'],accountId(child));
 f.service.store.preference('44444444444@s.whatsapp.net',false);
 f.service.announce(f.ctx(),'An update for both accounts');await f.service.run();await f.service.run();
 assert.equal(f.sent.length,2);assert.equal(f.sent.find(m=>m.jid==='44444444444@s.whatsapp.net').child,true);
 assert.ok(f.service.store.users().every(u=>!u.enabled));assert.equal(f.bot.connected,true);assert.equal(child.connected,true);
});

test('complete menu and help each arrive as exactly one media caption, including actual Baileys encoding',async t=>{
 const f=await fixture(t),ctx=f.ctx();const {generateWAMessageContent}=require('@whiskeysockets/baileys');
 const options={upload:async()=>({mediaUrl:'https://example.invalid/mock-media',directPath:'/mock-media'})};
 for(const name of ['menu','help']){
  f.sent.length=0;const result=await executeCommand(ctx,name,[]);assert.equal(result.sent,true);
  const responses=f.sent.filter(m=>!m.react);assert.equal(responses.length,1);
  const body=responses[0];assert.ok(body.caption.includes('\n│ .delete\n'));assert.doesNotMatch(body.caption,/reply to message|[┌┐└┘]/);
  assert.ok(body.caption.includes('.menu'));assert.ok(!body.text);
  const encoded=await generateWAMessageContent(body,options);
  assert.equal((encoded.imageMessage||encoded.videoMessage).caption,body.caption);
 }
});
