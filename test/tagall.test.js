const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {executeCommand,commandMap,helpText}=require('../lib/commands');
const {Database}=require('../lib/database');
const tagall=require('../commands/tagall');
let sequence=0;
function memory(){const values=new Map([['mode','public']]),seen=new Set();return {get:(k,d)=>values.has(k)?values.get(k):d,set:(k,v)=>values.set(k,v),increment(){},claimMessage:key=>{if(seen.has(key))return false;seen.add(key);return true;}};}
function fixture(db=memory()){
 const n=++sequence,owner=String(11111000000+n),member=String(22222000000+n),sent=[],warnings=[];
 const ctx={db,config:{ownerNumber:owner,prefix:'.'},senderNumber:member,sender:member+'@s.whatsapp.net',isGroup:true,jid:'test@g.us',message:{key:{id:'tag-'+n,remoteJid:'test@g.us',participant:member+'@s.whatsapp.net'}},isGroupAdmin:async()=>false,logger:{error(){},warn:(...x)=>warnings.push(x)},sock:{groupMetadata:async()=>({subject:'Study Group',participants:[{id:member+'@s.whatsapp.net'},{id:owner+'@s.whatsapp.net'},{id:'12345678901@lid'}]}),sendMessage:async(jid,body,options)=>{sent.push({jid,...body,options});return {key:{id:'out-'+sent.length}};}}};
 const asOwner=()=>({...ctx,senderNumber:owner,sender:owner+'@s.whatsapp.net'});
 return {ctx,db,sent,warnings,owner,member,asOwner};
}
test('tagall is registered for all members by default and lists every member once with real mentions',async()=>{
 const f=fixture();assert.equal(commandMap.get('tagall').adminOnly,undefined);assert.match(helpText('tagall'),/Everyone in public mode/);assert.match(helpText('tagallaccess'),/Owner/);
 const result=await executeCommand(f.ctx,'tagall');assert.equal(result.sent,true);const output=f.sent.filter(m=>m.caption);
 assert.equal(output.length,1);assert.match(output[0].caption,/RAYMON BOT — TAG ALL/);assert.match(output[0].caption,/Study Group/);assert.match(output[0].caption,/Members:\* 3/);
 assert.deepEqual(output[0].mentions,[f.member+'@s.whatsapp.net',f.owner+'@s.whatsapp.net','12345678901@lid']);assert.match(output[0].caption,/\*01\.\*/);assert.match(output[0].caption,/\*03\.\*/);
 assert.ok(f.sent.every(m=>m.jid==='test@g.us'));assert.ok(output[0].image.url.endsWith('menu-still.jpg'));assert.match(f.sent[0].react.text,/⚡/);
});
test('only the verified account owner can configure access, even if another user is a group admin',async()=>{
 const f=fixture();const denied=await executeCommand({...f.ctx,isGroupAdmin:async()=>true},'tagallaccess',['admins']);assert.equal(denied.ok,false);assert.equal(f.db.get('tagall.access','everyone'),'everyone');
 assert.equal((await tagall[1].execute({...f.ctx,isOwner:true},['admins'])).ok,false);
 const ctx={...f.asOwner(),isGroup:false,jid:f.owner+'@s.whatsapp.net'};assert.equal((await executeCommand(ctx,'tagallaccess',['admins'])).ok,true);assert.equal(f.db.get('tagall.access'),'admins');
 assert.equal((await executeCommand(ctx,'tagallaccess',['everyone','another-account'])).ok,false);assert.equal(f.db.get('tagall.access'),'admins');
 assert.match((await executeCommand(ctx,'tagallaccess')).message,/admins/);
});
test('admins-only access is checked at execution, supports AI dispatch, and can be restored to everyone',async()=>{
 const f=fixture();await executeCommand(f.asOwner(),'tagallaccess',['admins']);const denied=await executeCommand(f.ctx,'tagall',[],true);assert.equal(denied.ok,false);assert.match(denied.message,/restricted/);assert.equal(f.sent.filter(m=>m.caption).length,0);
 const admin={...f.ctx,isGroupAdmin:async()=>true};assert.equal((await executeCommand(admin,'tagall',[],true)).sent,true);
 await executeCommand(f.asOwner(),'tagallaccess',['everyone']);assert.equal(f.db.get('tagall.access'),'everyone');
});
test('private mode and group-only scope still apply, with strict usage validation',async()=>{
 const f=fixture();assert.equal((await executeCommand({...f.ctx,isGroup:false},'tagall')).ok,false);assert.equal((await executeCommand(f.ctx,'tagall',['extra'])).ok,false);
 f.db.set('mode','private');assert.equal((await executeCommand(f.ctx,'tagall')).ok,false);assert.equal((await executeCommand(f.asOwner(),'tagall')).sent,true);
});
test('phone/LID aliases deduplicate complete membership, including bridged records, without inventing a phone number',()=>{
 const result=tagall.members([{id:'11111111111@s.whatsapp.net'},{id:'22222@lid'},{id:'22222@lid',phoneNumber:'11111111111@s.whatsapp.net'},{id:'33333@lid'}]);
 assert.equal(result.length,2);assert.equal(result[0].jid,'11111111111@s.whatsapp.net');assert.equal(result[1].jid,'33333@lid');assert.equal(tagall.members([{id:'44444@lid',phoneNumber:'44444444444@s.whatsapp.net'}])[0].jid,'44444@lid');
 assert.throws(()=>tagall.members([{id:'invalid'},{id:'11111111111@s.whatsapp.net'}]));
});
test('large groups are completely paginated with continuous numbering and no duplicated mentions',async()=>{
 const f=fixture(),ids=Array.from({length:205},(_,i)=>String(33333000000+i)+'@s.whatsapp.net');ids[0]=f.member+'@s.whatsapp.net';
 f.ctx.sock.groupMetadata=async()=>({subject:'Large *group*\nroll call',participants:ids.map(id=>({id}))});const result=await executeCommand(f.ctx,'tagall');assert.equal(result.sent,true);
 const pages=f.sent.filter(m=>m.caption);assert.equal(pages.length,3);assert.deepEqual(pages.flatMap(p=>p.mentions),ids);assert.ok(pages.every(p=>p.mentions.length<=100));assert.match(pages[0].caption,/Page:\* 1\/3/);assert.match(pages[2].caption,/\*205\.\*/);assert.match(pages[1].video.url,/menu-animation.mp4/);assert.equal(pages[1].gifPlayback,true);assert.equal(pages[0].caption.includes('Large *group*'),false);
});
test('metadata errors, incomplete lists and non-members do not send a partial or unauthorized mention',async()=>{
 for(const kind of ['error','incomplete','nonmember']){
  const f=fixture();f.ctx.sock.groupMetadata=async()=>{if(kind==='error')throw Error('private server detail');return {participants:kind==='incomplete'?[{id:'bad'}]:[{id:f.owner+'@s.whatsapp.net'}]};};
  assert.equal((await executeCommand(f.ctx,'tagall')).ok,false);assert.equal(f.sent.filter(m=>m.caption).length,0);assert.equal(f.db.get('tagall.last:test@g.us',0),0);
 }
});
test('cooldown is shared by users of one account in a group, and overlapping sends are rejected',async()=>{
 const f=fixture();await executeCommand(f.ctx,'tagall');const count=f.sent.filter(m=>m.caption).length;
 const result=await executeCommand(f.asOwner(),'tagall');assert.equal(result.ok,false);assert.match(result.message,/wait/);assert.equal(f.sent.filter(m=>m.caption).length,count);
 const g=fixture();let release,started;const ready=new Promise(r=>{started=r;});const original=g.ctx.sock.sendMessage;g.ctx.sock.sendMessage=async(...args)=>{if(args[1].caption){started();await new Promise(r=>{release=r;});}return original(...args);};
 const run=executeCommand(g.ctx,'tagall');await ready;const other=await executeCommand(g.asOwner(),'tagall');assert.equal(other.ok,false);assert.match(other.message,/already/);release();await run;
});
test('duplicate deliveries across linked sockets produce only one member list',async()=>{
 const a=fixture(),b=fixture();b.ctx.sessions={db:a.db};a.ctx.sessions={db:a.db};b.ctx.message.key.id=a.ctx.message.key.id;
 assert.equal((await executeCommand(a.ctx,'tagall')).sent,true);assert.equal((await executeCommand(b.ctx,'tagall')).sent,true);assert.equal(b.sent.filter(m=>m.caption).length,0);
});
test('settings and cooldown survive SQLite reopen while another account keeps its default',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'raymon-tagall-')),file=path.join(root,'db.sqlite');let db=await new Database(file).init();t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
 db.set('mode','public');const f=fixture(db);await executeCommand(f.asOwner(),'tagallaccess',['admins']);f.ctx.isGroupAdmin=async()=>true;await executeCommand(f.ctx,'tagall');db.close();db=await new Database(file).init();
 assert.equal(db.get('tagall.access'),'admins');assert.ok(db.get('tagall.last:test@g.us')>0);assert.equal(fixture().db.get('tagall.access','everyone'),'everyone');
});
test('a delivery failure is reported accurately and never automatically retried',async()=>{
 const f=fixture();let attempts=0;f.ctx.sock.sendMessage=async(jid,body)=>{if(body.react)return;attempts++;throw Error('private transport details');};const out=await executeCommand(f.ctx,'tagall');assert.equal(out.ok,false);assert.match(out.message,/could not complete/);assert.equal(attempts,1);assert.doesNotMatch(JSON.stringify(f.warnings),/private transport|22222/);assert.ok(f.db.get('tagall.last:test@g.us')>0);
});
test('installed Baileys preserves all supplied mention JIDs in the media caption message',async()=>{
 const f=fixture();await executeCommand(f.ctx,'tagall');const body=f.sent.find(m=>m.caption);const {generateWAMessageContent}=require('@whiskeysockets/baileys');
 const encoded=await generateWAMessageContent(body,{upload:async()=>({mediaUrl:'https://example.invalid/mock-media',directPath:'/mock-media'})});assert.deepEqual(encoded.imageMessage.contextInfo.mentionedJid,body.mentions);assert.equal(encoded.imageMessage.caption,body.caption);
});
