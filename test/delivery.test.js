const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const {EventEmitter}=require('node:events');
const {RetryMessages,DeviceCache,normalizeTarget,installDelivery}=require('../lib/delivery');
const {RaymonBot,protocolLogger}=require('../lib/bot');
test('normalizes device JIDs and retains group/status destinations',()=>{
 assert.equal(normalizeTarget('111:4@s.whatsapp.net'),'111@s.whatsapp.net');assert.equal(normalizeTarget('111:4@lid'),'111@lid');assert.equal(normalizeTarget('status@broadcast'),'status@broadcast');
});
test('outgoing messages are available for Baileys decryption retries; misses return undefined',async()=>{
 const cache=new RetryMessages();const settings=new Map();let target,opts;
 const sock={user:{id:'111:4@s.whatsapp.net'},sendMessage:async(j,c,o)=>{target=j;opts=o;return {key:{remoteJid:j,id:o.messageId},message:{imageMessage:{url:'encrypted-media-reference'}}};}};
 installDelivery(sock,{get:(k,d)=>settings.get(k)||d,set:(k,v)=>settings.set(k,v)},cache);
 const sent=await sock.sendMessage('111:4@s.whatsapp.net',{image:Buffer.from('data')});assert.equal(target,'111@s.whatsapp.net');assert.equal(opts.useUserDevicesCache,undefined);
 assert.equal(cache.get(sent.key).imageMessage.url,sent.message.imageMessage.url);assert.equal(cache.get({remoteJid:target,id:'missing'}),undefined);
});

function directory(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'raymon-retry-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
const outgoing=(jid,id,text='hello')=>({key:{remoteJid:jid,id},message:{conversation:text}});
test('retry lookup follows only verified PN/LID mappings, never another peer or group',async()=>{
 const cache=new RetryMessages();cache.put(outgoing('111@s.whatsapp.net','same','A'));cache.put(outgoing('222@s.whatsapp.net','same','B'));
 const mapping={getPNForLID:async jid=>jid==='999@lid'?'111@s.whatsapp.net':null,getLIDForPN:async jid=>jid==='333@s.whatsapp.net'?'888@lid':null};
 const sock={signalRepository:{lidMapping:mapping}};
 assert.equal((await cache.resolve({remoteJid:'999:3@lid',id:'same'},sock)).conversation,'A');
 assert.equal(await cache.resolve({remoteJid:'unmapped@lid',id:'same'},sock),undefined);
 assert.equal(await cache.resolve({remoteJid:'group@g.us',id:'same'},sock),undefined);
 cache.put(outgoing('888@lid','lid-message','mapped back'));
 assert.equal((await cache.resolve({remoteJid:'333@s.whatsapp.net',id:'lid-message'},sock)).conversation,'mapped back');
 assert.equal((await cache.resolve({remoteJid:'222@s.whatsapp.net',id:'same'},sock)).conversation,'B');
});
test('text and media retry protobufs survive a fresh process cache with private permissions',t=>{
 const dir=directory(t);let now=1000;
 const cache=new RetryMessages({directory:dir,now:()=>now});t.after(()=>cache.close());
 cache.put(outgoing('111@s.whatsapp.net','text'));
 const media={key:{remoteJid:'111@s.whatsapp.net',id:'image'},message:{imageMessage:{url:'https://mmg.whatsapp.net/encrypted-reference',mediaKey:Buffer.alloc(32,4),fileSha256:Buffer.alloc(32,5),directPath:'/encrypted',mimetype:'image/jpeg'}}};cache.put(media);
 const next=new RetryMessages({directory:dir,now:()=>now});t.after(()=>next.close());
 assert.equal(next.get({remoteJid:'111:9@s.whatsapp.net',id:'text'}).conversation,'hello');
 assert.deepEqual(Buffer.from(next.get(media.key).imageMessage.mediaKey),Buffer.alloc(32,4));
 assert.equal(fs.statSync(path.join(dir,'.outgoing-retry.json')).mode&0o777,0o600);
 now+=15*60000;assert.equal(next.get(media.key),undefined);
 assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'.outgoing-retry.json'))).items.length,0);
});
test('per-account retry files are isolated and corrupt cache leaves credentials untouched',t=>{
 const root=directory(t),a=path.join(root,'a'),b=path.join(root,'b');fs.mkdirSync(a);fs.mkdirSync(b);
 const first=new RetryMessages({directory:a});t.after(()=>first.close());first.put(outgoing('111@s.whatsapp.net','id','secret A'));
 const second=new RetryMessages({directory:b});t.after(()=>second.close());assert.equal(second.get({remoteJid:'111@s.whatsapp.net',id:'id'}),undefined);
 fs.writeFileSync(path.join(a,'creds.json'),'preserved credentials');fs.writeFileSync(path.join(a,'.outgoing-retry.json'),'broken');let errors=0;
 const broken=new RetryMessages({directory:a,onError:()=>errors++});t.after(()=>broken.close());
 assert.equal(errors,1);assert.equal(broken.items.size,0);assert.equal(fs.readFileSync(path.join(a,'creds.json'),'utf8'),'preserved credentials');
});
test('retry cache enforces age, count and byte limits without returning mutated originals',()=>{
 const cache=new RetryMessages({maxItems:2,maxBytes:100});
 for(let i=0;i<3;i++)cache.put(outgoing('111@s.whatsapp.net',String(i),'x'.repeat(25)));
 assert.equal(cache.get({remoteJid:'111@s.whatsapp.net',id:'0'}),undefined);assert.equal(cache.items.size,2);
 cache.put(outgoing('111@s.whatsapp.net','huge','x'.repeat(200)));assert.equal(cache.items.size,2);
 const key={remoteJid:'111@s.whatsapp.net',id:'1'};cache.get(key).conversation='changed';assert.equal(cache.get(key).conversation,'x'.repeat(25));
});
test('send failures are not recorded as successful sends; ordinary options stay intact',async()=>{
 const data=new Map(),db={get:(k,d)=>data.get(k)||d,set:(k,v)=>data.set(k,v)},cache=new RetryMessages();let options;
 const sock={sendMessage:async(jid,content,opts)=>{options=opts;if(content.text==='fail')throw Error('offline');return outgoing(jid,opts.messageId,content.text);}};
 installDelivery(sock,db,cache);const quoted={key:{id:'quoted'}};
 await sock.sendMessage('111@s.whatsapp.net',{text:'ok'},{messageId:'custom',quoted,statusJidList:['111@s.whatsapp.net']});
 assert.equal(options.quoted,quoted);assert.equal(options.messageId,'custom');assert.deepEqual(options.statusJidList,['111@s.whatsapp.net']);
 await assert.rejects(sock.sendMessage('111@s.whatsapp.net',{text:'fail'},{messageId:'failed'}));
 assert.equal(cache.get({remoteJid:'111@s.whatsapp.net',id:'failed'}),undefined);
});
test('supported device cache expires stale devices and accepts notification invalidations',()=>{
 let now=0;const cache=new DeviceCache({now:()=>now,maxItems:2});
 cache.set('A',[{device:1}]);assert.equal(cache.get('A')[0].device,1);now=30000;assert.equal(cache.get('A'),undefined);
 cache.set('A',[]);cache.set('B',[]);cache.set('C',[]);assert.equal(cache.get('A'),undefined);cache.del('B');assert.equal(cache.get('B'),undefined);cache.flushAll();assert.equal(cache.items.size,0);
});
test('real bot wiring restores retry payloads after restart and preserves authentication',async t=>{
 const dir=directory(t),data=new Map(),db={get:(k,d)=>data.has(k)?data.get(k):d,set:(k,v)=>data.set(k,v),increment(){},stat:()=>0};
 const options=[],bots=[];t.after(async()=>{for(const bot of bots)await bot.stop();});
 async function start(){
  const bot=new RaymonBot({authDir:dir,ownerNumber:'111',prefix:'.'},db);bots.push(bot);
  bot.runtime={useMultiFileAuthState:async()=>({state:{creds:{registered:true}},saveCreds:async()=>{}}),makeWASocket:config=>{
   options.push(config);return {ev:new EventEmitter(),ws:new EventEmitter(),end(){},user:{id:'111:2@s.whatsapp.net'},signalRepository:{lidMapping:{getPNForLID:async()=> '222@s.whatsapp.net'}},sendMessage:async(jid,body,opts)=>outgoing(jid,opts.messageId,body.text)};
  }};await bot.connect();return bot;
 }
 const first=await start();await first.sock.sendMessage('222@s.whatsapp.net',{text:'original'},{messageId:'retry-me'});await first.stop();
 const next=await start();assert.equal(options[1].userDevicesCache instanceof DeviceCache,true);
 assert.equal(options[1].enableAutoSessionRecreation,true);assert.equal(options[1].enableRecentMessageCache,true);
 assert.equal((await options[1].getMessage({remoteJid:'999@lid',id:'retry-me'})).conversation,'original');
 assert.equal(next.authState.creds.registered,true);
});
test('protocol diagnostics discard secrets and message content and rate-limit repeated failures',()=>{
 const warnings=[],log=protocolLogger({warn:(...args)=>warnings.push(args)});
 const privateContext={key:'private key material',body:'private message',phone:'private phone',err:Error('private error')};
 log.error(privateContext,'failed to decrypt message');log.error(privateContext,'failed to decrypt message');
 log.child({secret:'private child context'}).warn(privateContext,'Failed to send retry');
 log.error(privateContext,'unrecognized private error');
 assert.equal(warnings.length,2);assert.equal(warnings[0][0].event,'decrypt_failed');assert.equal(warnings[1][0].event,'retry_failed');
 assert.doesNotMatch(JSON.stringify(warnings),/private|material|phone|body/);
});
test('migration backup keeps existing auth keys but excludes transient outgoing retry content',async t=>{
 const root=directory(t),auth=path.join(root,'auth');fs.mkdirSync(auth);
 fs.writeFileSync(path.join(auth,'creds.json'),'unchanged credentials');fs.writeFileSync(path.join(auth,'session-test.json'),'unchanged key');
 fs.writeFileSync(path.join(auth,'.outgoing-retry.json'),'temporary retry content');fs.writeFileSync(path.join(auth,'.logged-out'),'401');
 const data=new Map(),db={get:(k,d)=>data.has(k)?data.get(k):d,set:(k,v)=>data.set(k,v)};
 const bot=new RaymonBot({authDir:auth,ownerNumber:'111',prefix:'.'},db);t.after(()=>bot.stop());await bot.start();
 assert.equal(fs.readFileSync(path.join(auth+'.pre-v7','session-test.json'),'utf8'),'unchanged key');
 assert.equal(fs.readFileSync(path.join(auth,'creds.json'),'utf8'),'unchanged credentials');
 assert.equal(fs.existsSync(path.join(auth+'.pre-v7','.outgoing-retry.json')),false);
});
