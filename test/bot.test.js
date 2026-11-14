const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {Database}=require('../lib/database');
const {commandMap,executeCommand}=require('../lib/commands');
const {GeminiAssistant}=require('../commands/ai');
const {imageToSticker,stickerToImage}=require('../commands/media').mediaHelpers;
const sharp=require('sharp');

async function dbFixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'raymon-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return new Database(path.join(dir,'test.sqlite')).init();}
function context(db,{number='2348000000000',mode='private'}={}){db.set('mode',mode);return {config:{ownerNumber:'2348000000000',statusEmojis:['❤️']},db,senderNumber:number,sender:`${number}@s.whatsapp.net`,jid:`${number}@s.whatsapp.net`,isGroup:false,groupOnly:false,groupCount:0,commandCount:0,connected:true,ai:{available:false},logger:{error(){}},reply:async()=>{},isGroupAdmin:async()=>false,sock:{}};}

test('command registry has unique names and required metadata',()=>{
  assert.ok(commandMap.size>=35);
  for(const [name,c] of commandMap){assert.equal(c.name,name);assert.ok(c.description);assert.ok(c.usage);assert.equal(typeof c.execute,'function');}
});

test('owner-only settings reject non-owner and private mode rejects everyone else',async t=>{
  const db=await dbFixture(t);let ctx=context(db,{number:'2348111111111'});
  let result=await executeCommand(ctx,'mode',['public']);assert.equal(result.ok,false);assert.equal(db.get('mode'),'private');
  db.set('mode','public');result=await executeCommand(ctx,'dashboard',[]);assert.equal(result.ok,false);
  result=await executeCommand(ctx,'owner',[]);assert.equal(result.message,'owned by HITMAN AKA Raymon requested by NAMELESS');
  result=await executeCommand(ctx,'ping',[]);assert.equal(result.ok,true);
  db.set('mode','private');result=await executeCommand(ctx,'ping',[]);assert.equal(result.ok,false);
});

test('owner can change and persist mode across a database reopen',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'raymon-db-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const file=path.join(dir,'state.sqlite');
  let db=await new Database(file).init();const ctx=context(db);const result=await executeCommand(ctx,'mode',['public']);assert.equal(result.ok,true);db.close();
  db=await new Database(file).init();assert.equal(db.get('mode'),'public');assert.equal(db.get('statusReact'),false);db.close();
});

test('menu and categorized help execute without import-cycle failures',async t=>{
  const db=await dbFixture(t);const ctx=context(db);const menu=await executeCommand(ctx,'menu',[]);assert.equal(menu.ok,true);assert.match(menu.message,/RAYMON BOT — COMMAND MENU/);assert.match(menu.message,/OWNER CONTROLS/);
  const help=await executeCommand(ctx,'help',['AI']);assert.equal(help.ok,true);assert.match(help.message,/\.ai your question/);
});
test('prefix is personal, persists after restart, and is used by the incoming command path',async t=>{
 const {RaymonBot}=require('../lib/bot'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'raymon-prefix-'));
 const file=path.join(dir,'bot.sqlite');
 let db=await new Database(file).init();
 t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});
 const sent=[],config={name:'RAYMON BOT',prefix:'.',ownerNumber:'2348000000000',statusEmojis:[]};
 const sock={user:{id:`${config.ownerNumber}:1@s.whatsapp.net`},sendMessage:async(jid,body)=>sent.push({jid,...body})};
 const first='2348111111111@s.whatsapp.net',second='2348222222222@s.whatsapp.net';
 let bot=new RaymonBot(config,db);
 const send=(jid,id,text,fromMe=false)=>bot.onMessages({type:'notify',messages:[{
  key:{remoteJid:jid,id,fromMe},messageTimestamp:Math.floor(Date.now()/1000),message:{conversation:text}
 }]},sock);
 db.set('mode','public');
 await send(first,'prefix-1','.prefix !');
 await send(second,'prefix-2','.ping');
 await send(first,'prefix-3','.ping');
 await send(second,'prefix-owner','.prefix #',true);
 db.close();db=await new Database(file).init();bot=new RaymonBot(config,db);
 await send(first,'prefix-4','!help ping');
 await send(first,'prefix-5','!prefix .');
 await send(first,'prefix-6','.ping');
 await send(second,'prefix-7','#ping',true);
 assert.equal(sent.filter(item=>item.text?.includes('Pong')).length,3);
 assert.ok(sent.some(item=>(item.text||item.caption)?.includes('Usage: !ping')));
});

test('command failures return a safe response instead of throwing to chat',async t=>{
  const db=await dbFixture(t);db.set('mode','public');const ctx=context(db);ctx.sock={groupFetchAllParticipating:async()=>{throw new Error('sensitive internal detail');}};
  const result=await executeCommand(ctx,'groups',[]);assert.equal(result.ok,false);assert.match(result.message,/problem/);assert.doesNotMatch(result.message,/sensitive/);
});

test('Gemini command intent is returned from a mock and limited to the command registry',async t=>{
  const db=await dbFixture(t);let received;const client={models:{generateContent:async request=>{received=request;return {text:JSON.stringify({type:'command',name:'statusreact',args:['on']})};}}};
  const ai=new GeminiAssistant({geminiApiKey:'mock-key',geminiModel:'mock-model'},db,client);const ctx=context(db);ctx.commandMap=commandMap;
  const out=await ai.respond(ctx,'Raymon, turn on status reactions');assert.equal(out.type,'command');assert.equal(out.name,'statusreact');assert.match(JSON.stringify(received),/RAYMON BOT/);
});

test('image sticker conversion creates WebP and converts it back to PNG',async()=>{
  const input=await sharp({create:{width:40,height:30,channels:3,background:'#2846aa'}}).png().toBuffer();
  const webp=await imageToSticker(input);assert.equal((await sharp(webp).metadata()).format,'webp');
  const png=await stickerToImage(webp);assert.equal((await sharp(png).metadata()).format,'png');
});

test('owner identity is consistent for the command and AI without needing a provider request',async t=>{
 const db=await dbFixture(t);const ctx=context(db);const ai=new GeminiAssistant({},db);ctx.ai=ai;
 const result=await executeCommand(ctx,'owner');assert.equal(result.message,'owned by HITMAN AKA Raymon requested by NAMELESS');
 assert.equal((await executeCommand(ctx,'ai',['who','is','your','owner?'])).message,'owned by Hitman aka Raymond');
 assert.equal((await ai.respond(ctx,'Who owns you?')).text,'owned by Hitman aka Raymond');
});
