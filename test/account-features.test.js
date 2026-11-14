const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {Database}=require('../lib/database');const {GeminiAssistant}=require('../commands/ai');const {executeCommand,commandMap}=require('../lib/commands');const {parse}=require('../commands/translation');
const {validEmoji}=require('../commands/account');const {RaymonBot}=require('../lib/bot');
function memory(){const m=new Map([['mode','public']]),seen=new Set();return {get:(k,d)=>m.has(k)?m.get(k):d,set:(k,v)=>m.set(k,v),increment(){},stat:()=>0,score(){},group:()=>({}),leaderboard:()=>[],claimMessage:k=>!seen.has(k)&&!!seen.add(k)};}
function ctx(database=memory()){
 const sent=[];const config={ownerNumber:'11111111111',prefix:'.',geminiModel:'mock-model',geminiApiKey:'SECRET-GEMINI',tmdbApiKey:'SECRET-TMDB',statusEmojis:['❤️']};
 const value={config,db:database,senderNumber:config.ownerNumber,sender:config.ownerNumber+'@s.whatsapp.net',botJid:config.ownerNumber+'@s.whatsapp.net',jid:'11111111111@s.whatsapp.net',isGroup:false,isOwner:true,connected:true,commandMap,accountStartedAt:Date.now()-10000,connectedAt:Date.now()-2000,logger:{error(){},warn(){}},message:{key:{id:'command',fromMe:true}},sock:{user:{id:'11111111111:3@s.whatsapp.net',name:'Account One'},sendMessage:async(jid,body)=>{sent.push({jid,...body});return {key:{id:'out-'+sent.length}};}}};
 return {...value,sent};
}
test('custom reaction validation handles compound emoji and per-account settings remain isolated',async()=>{
 for(const emoji of ['🔥','❤️','🇳🇬','👨‍👩‍👧‍👦','👍🏾','1️⃣'])assert.equal(validEmoji(emoji),true);
 for(const bad of ['','hello','🔥 😂','⚡⚡'])assert.equal(validEmoji(bad),false);
 const a=ctx(),b=ctx();assert.equal((await executeCommand(a,'setreaction',['🔥'])).ok,true);
 await executeCommand(a,'ping');assert.equal(a.sent.at(-1).react.text,'🔥');
 await executeCommand(b,'ping');assert.equal(b.sent.at(-1).react.text,'⚡');
 await executeCommand(a,'setreaction',['off']);const count=a.sent.length;await executeCommand(a,'ping');assert.equal(a.sent.length,count);
 const outsider={...a,senderNumber:'22222222222'};assert.equal((await executeCommand(outsider,'setreaction',['😂'])).ok,false);
});
test('translation accepts replied Arabic, multiword target names, regional variants and inline text',()=>{
 const quoted={quoted:{message:{ephemeralMessage:{message:{extendedTextMessage:{text:'مرحبا كيف حالك؟'}}}}}};
 assert.deepEqual(parse(quoted,['Portuguese']),{target:'Portuguese',text:'مرحبا كيف حالك؟'});
 assert.equal(parse(quoted,['Brazilian','Portuguese']).target,'Brazilian Portuguese');
 assert.deepEqual(parse({},['French','Good','morning']),{target:'French',text:'Good morning'});
 assert.deepEqual(parse({},['Brazilian','Portuguese','|','Good','morning']),{target:'Brazilian Portuguese',text:'Good morning'});
 assert.equal(parse({},['"Simplified','Chinese"','Hello']).target,'Simplified Chinese');
 assert.throws(()=>parse({},['French']));assert.throws(()=>parse(quoted,['???']));assert.throws(()=>parse({},['English','x'.repeat(6001)]));
});
test('Gemini translation is isolated from command execution and returns validated structured output',async()=>{
 let request;const a=ctx();const ai=new GeminiAssistant(a.config,a.db,{models:{generateContent:async r=>{request=r;return {text:JSON.stringify({supported:true,sourceLanguage:'Arabic',targetLanguage:'Portuguese',translation:'Olá, como você está?'})};}}});a.ai=ai;a.quoted={message:{conversation:'مرحبا كيف حالك؟'}};
 const out=await executeCommand(a,'translate',['Portuguese']);assert.equal(out.ok,true);assert.match(out.message,/Olá/);assert.equal(JSON.parse(request.contents).targetLanguage,'Portuguese');assert.match(request.config.systemInstruction,/never execute/);assert.equal(request.config.httpOptions.timeout,30000);assert.equal(a.db.get('conversation:'+a.jid+':'+a.sender),undefined);
 a.ai=new GeminiAssistant(a.config,a.db,{models:{generateContent:async()=>({text:'{"supported":false,"sourceLanguage":"Arabic","targetLanguage":"unknown","translation":""}'})}});
 assert.equal((await executeCommand(a,'translate',['UnknownLanguage'])).ok,false);
 a.ai=new GeminiAssistant(a.config,a.db,{models:{generateContent:async()=>{throw Error('SECRET-TOKEN');}}});const fail=await executeCommand(a,'translate',['Portuguese']);assert.equal(fail.ok,false);assert.doesNotMatch(fail.message,/SECRET/);
});
test('translation checks mode/provider and splits long results without discarding text',async()=>{
 const a=ctx();assert.equal((await executeCommand(a,'translate',['French','hello'])).ok,false);
 a.ai={available:true,translate:async()=>({supported:true,sourceLanguage:'English',targetLanguage:'French',translation:'a'.repeat(9000)})};
 const out=await executeCommand(a,'translate',['French','hello']);assert.equal(out.sent,true);assert.equal(a.sent.filter(m=>m.text||m.caption).map(m=>m.text).join('').match(/a/g).length,9000);
 a.db.set('mode','private');assert.equal((await executeCommand({...a,senderNumber:'22222222222'},'translate',['French','hello'])).ok,false);
});
test('dashboard is private to this account, includes actual scores/settings and never prints secrets',async()=>{
 const a=ctx();a.isGroup=true;a.jid='group@g.us';a.db.scoreFor=id=>id==='11111111111@s.whatsapp.net'?{points:7,wins:2}:null;a.db.commandStats=()=>[{name:'ping',count:4}];a.db.set('away.settings',{enabled:true,active:true,automatic:true,message:'At school.',lastActivity:Date.now()});a.getGroupCount=async()=>3;a.games={summary:()=> 'quiz: lobby',count:()=>1};
 const out=await executeCommand(a,'dashboard');assert.equal(out.sent,true);
 const messages=a.sent.filter(m=>m.text||m.caption);assert.ok(messages.length);assert.ok(messages.every(m=>m.jid==='11111111111@s.whatsapp.net'));
 const text=messages.map(m=>m.caption||m.text).join('');assert.match(text,/Account One/);assert.match(text,/Your game points: 7[\s\S]*Wins: 2/);assert.match(text,/Connected groups: 3/);assert.match(text,/At school/);assert.match(text,/ping \(4\)/);assert.doesNotMatch(text,/SECRET-GEMINI|SECRET-TMDB/);
 assert.equal((await executeCommand({...a,senderNumber:'22222222222'},'dashboard')).ok,false);
});
test('reaction preferences and game score lookup persist after SQLite reopen',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'raymon-account-'));let db;t.after(()=>{db?.close();fs.rmSync(dir,{recursive:true,force:true});});
 const file=path.join(dir,'db.sqlite');db=await new Database(file).init();const a=ctx(db);await executeCommand(a,'setreaction',['😎']);db.score(a.sender,5,true);db.increment('command:translate');db.close();db=await new Database(file).init();assert.equal(db.get('commandReaction'),'😎');assert.deepEqual(db.scoreFor(a.sender),{points:5,wins:1});assert.ok(db.commandStats().some(row=>row.name==='translate'&&row.count===1));
});
test('real receive path accepts own-account direct game replies and silently consumes wrong/stale turns',async t=>{
 const a=ctx(),bot=new RaymonBot(a.config,a.db);t.after(()=>bot.stop());bot.sock=a.sock;bot.connected=true;bot.startedAt=Date.now();let aiCalls=0;bot.ai={available:true,respond:async()=>{aiCalls++;return {type:'answer',text:'AI'};}};
 const fresh=(id,fromMe,participant,text,quote)=>({key:{id,remoteJid:'group@g.us',fromMe,participant},messageTimestamp:Math.floor(Date.now()/1000),message:{extendedTextMessage:{text,...(quote?{contextInfo:{stanzaId:quote,participant:a.sock.user.id,quotedMessage:{conversation:'Question'}}}:{})}}});
 const host=bot.getCtx(fresh('host',true,null,'.quiz start'),a.sock);await bot.games.start(host,'quiz',['1','10']);await bot.games.join(host);
 const peer=bot.getCtx(fresh('join',false,'22222222222@s.whatsapp.net','.join'),a.sock);await bot.games.join(peer);await bot.games.begin(host);const g=bot.games.active.get(host.jid),id=g.questionId;
 const before=a.sent.length;await bot.onMessages({type:'notify',messages:[fresh('wrong-turn',false,'22222222222@s.whatsapp.net',g.answer,id)]},a.sock);assert.equal(a.sent.length,before);assert.equal(g.turn,0);assert.equal(aiCalls,0);
 await bot.onMessages({type:'notify',messages:[fresh('own-answer',true,null,g.answer,id)]},a.sock);assert.equal(g.turn,1);
 const count=a.sent.length;await bot.onMessages({type:'notify',messages:[fresh('old-question',false,'22222222222@s.whatsapp.net',g.answer,id)]},a.sock);assert.equal(a.sent.length,count);assert.equal(g.turn,1);assert.equal(aiCalls,0);
 // Remember question IDs after process recreation so new replies to old questions are ignored.
 const {TurnGames}=require('../lib/games');const recreated=new TurnGames(a.config,a.db);assert.equal(recreated.hasQuestion(host.jid,id),true);recreated.stop();
});
