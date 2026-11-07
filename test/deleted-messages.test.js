const test=require('node:test');
const assert=require('node:assert/strict');
const {proto,WAMessageStubType,generateWAMessageContent}=require('@whiskeysockets/baileys');
const {DeletedMessages}=require('../lib/deleted-messages');
const {RaymonBot}=require('../lib/bot');
const {executeCommand}=require('../lib/commands');
const {forwardAvailableMedia}=require('../commands/media').mediaHelpers;

const peer='222@s.whatsapp.net';
const group='12345@g.us';
const text={conversation:'keep this sample'};

function fixture(t,ownerNumber='111',download){
  const settings=new Map();
  const sent=[];
  const db={get:(key,fallback)=>settings.get(key)??fallback,set:(key,value)=>settings.set(key,value),increment(){},stat(){return 0;},group(){return {subject:'Test group'};},claimMessage(){return true;}};
  const sock={user:{id:`${ownerNumber}@s.whatsapp.net`},async sendMessage(jid,body){sent.push({jid,...body});}};
  const bot=Object.assign(Object.create(RaymonBot.prototype),{db,sock,config:{ownerNumber,prefix:'.'},startedAt:Date.now()-5000,connected:true,ai:{available:false},away:{observeManual(){},async handle(){return false;}},games:{hasQuestion(){return false;}}});
  const cache=new DeletedMessages(bot,download);
  bot.deletedMessages=cache;
  t.after(()=>cache.clear());
  const ctx={db,config:bot.config,senderNumber:ownerNumber,deletedMessages:cache,sock,jid:peer,isGroup:false};
  return {bot,cache,ctx,sent,sock,toggle:choice=>executeCommand(ctx,'delete',['msg',choice])};
}

function incoming(id,remoteJid=peer,message=text,key={}){
  return {key:{id,remoteJid,...key},message,messageTimestamp:Math.floor(Date.now()/1000)};
}

function update(message){
  return {key:message.key,update:{message:null,messageStubType:WAMessageStubType.REVOKE}};
}

test('the owner toggle is off by default and leaves the existing group delete command intact',async t=>{
  const f=fixture(t);
  const msg=incoming('1');
  f.cache.observe([msg],f.sock);
  assert.equal((await executeCommand({...f.ctx,senderNumber:'222'},'delete',['msg','on'])).ok,false);
  assert.equal((await executeCommand(f.ctx,'delete',['msg','on'],true)).ok,false);
  assert.equal((await f.toggle('maybe')).ok,false);
  assert.equal((await f.toggle('on')).ok,true);
  await f.cache.updates([update(msg)],f.sock);
  assert.equal(f.sent.length,0);
  const admin={...f.ctx,db:{...f.ctx.db,get:(key,fallback)=>key==='mode'?'public':f.ctx.db.get(key,fallback)},senderNumber:'222',isGroup:true,jid:group,isGroupAdmin:async()=>true,quoted:{key:{id:'quoted'}}};
  assert.equal((await executeCommand(admin,'delete')).ok,true);
  assert.equal(f.sent[0].delete.id,'quoted');
});

test('fresh DM and group revokes deliver only to the receiving linked account owner, once',async t=>{
  const a=fixture(t);
  const b=fixture(t,'333');
  await a.toggle('on');
  await b.toggle('on');
  const dm=incoming('same','444@lid',text,{remoteJidAlt:peer});
  const gm=incoming('same',group,{extendedTextMessage:{text:'group sample'}},{participant:peer});
  await a.bot.onMessages({type:'notify',messages:[dm,gm]},a.sock);
  const dmRevoke=update(incoming('same',peer));
  await b.cache.updates([dmRevoke,update(gm)],b.sock);
  await a.cache.updates([dmRevoke,update(gm)],a.sock);
  await a.bot.onMessages({type:'notify',messages:[dm,gm]},a.sock);
  await a.cache.updates([dmRevoke,update(gm)],a.sock);
  assert.equal(b.sent.length,0);
  assert.equal(a.sent.length,2);
  assert.ok(a.sent.every(message=>message.jid==='111@s.whatsapp.net'));
  assert.match(a.sent[0].text,/Private chat[\s\S]*keep this sample/);
  assert.match(a.sent[1].text,/Test group[\s\S]*group sample/);
});

test('raw revokes work and history, expired messages and protected media do not enter recovery',async t=>{
  const f=fixture(t);
  await f.toggle('on');
  const old={...incoming('old'),messageTimestamp:1};
  const history=incoming('history');
  await f.bot.onMessages({type:'append',messages:[history]},f.sock);
  const candidates=[old,incoming('status','status@broadcast'),incoming('own',peer,text,{fromMe:true}),incoming('once',peer,{viewOnceMessageV2:{message:text}}),incoming('ephemeral',peer,{ephemeralMessage:{message:text}})];
  f.cache.observe(candidates,f.sock);
  await f.cache.updates([history,...candidates].map(update),f.sock);
  assert.equal(f.sent.length,0);
  const msg=incoming('original');
  const revoke=incoming('revoke',peer,{protocolMessage:{type:proto.Message.ProtocolMessage.Type.REVOKE,key:{id:msg.key.id}}});
  await f.bot.onMessages({type:'notify',messages:[msg,revoke]},f.sock);
  assert.equal(f.sent.length,1);
  assert.match(f.sent[0].text,/keep this sample/);
  await f.cache.updates([update(msg)],f.sock);
  assert.equal(f.sent.length,1);
});

test('turning recovery off clears pending entries and stops a media download from sending',async t=>{
  let finish;
  const f=fixture(t,'111',()=>new Promise(resolve=>{finish=resolve;}));
  await f.toggle('on');
  const photo=incoming('photo',peer,{imageMessage:{mediaKey:Buffer.alloc(32),directPath:'/image'}});
  f.cache.observe([photo,incoming('pending')],f.sock);
  const running=f.cache.updates([update(photo)],f.sock);
  await f.toggle('off');
  await f.toggle('on');
  finish(Buffer.from('photo'));
  await running;
  await f.cache.updates([update(incoming('pending'))],f.sock);
  assert.equal(f.sent.length,0);
});

test('.vv turns an available quoted voice note into one playable DM with no confirmation',async t=>{
  const f=fixture(t);
  const audio=Buffer.from('mock Ogg bytes');
  const message={ptt:true,viewOnce:true,mediaKey:Buffer.alloc(32),directPath:'/audio',mimetype:'audio/ogg; codecs=opus'};
  const result=await forwardAvailableMedia({...f.ctx,sender:peer,quoted:{message:{viewOnceMessageV2Extension:{message:{audioMessage:message}}}}},[],async media=>{
    assert.equal(media.type,'audio');
    return audio;
  });
  assert.deepEqual(result,{ok:true,sent:true});
  assert.deepEqual(f.sent,[{jid:peer,audio,ptt:true,mimetype:'audio/ogg; codecs=opus'}]);
  const encoded=await generateWAMessageContent({...f.sent[0],waveform:new Uint8Array(64),seconds:1},{upload:async()=>({mediaUrl:'https://mmg.whatsapp.net/test',directPath:'/test'})});
  assert.equal(encoded.audioMessage.ptt,true);
  assert.ok(!encoded.audioMessage.viewOnce);
});
