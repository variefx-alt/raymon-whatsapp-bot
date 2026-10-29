const test=require('node:test');
const assert=require('node:assert/strict');
const {RaymonBot}=require('../lib/bot');
function fixture(){
 const bot=Object.create(RaymonBot.prototype);
 Object.assign(bot,{config:{pairingNumber:'12345678901'},authState:{creds:{registered:false}},stopping:false,socketClosed:false,pairingRequested:false});
 let calls=0;const sock={requestPairingCode:async()=>{calls++;return 'TESTCODE';}};bot.sock=sock;
 return {bot,sock,calls:()=>calls};
}
test('pairing waits for QR readiness and requests once per socket',async()=>{
 const {bot,sock,calls}=fixture();
 await bot.onConnection({connection:'connecting'},sock);assert.equal(calls(),0);
 await bot.onConnection({qr:'test'},sock);await bot.onConnection({qr:'test'},sock);assert.equal(calls(),1);
});
test('logged-out, stale and stopping sockets cannot request pairing codes',async()=>{
 const {bot,sock,calls}=fixture();
 await bot.onConnection({connection:'close',lastDisconnect:{error:{output:{statusCode:401}}}},sock);
 await bot.onConnection({qr:'test'},sock);assert.equal(calls(),0);
 bot.socketClosed=false;await bot.onConnection({qr:'test'},{});assert.equal(calls(),0);
 bot.stopping=true;await bot.onConnection({qr:'test'},sock);assert.equal(calls(),0);
});
test('registered sessions do not request another code',async()=>{
 const {bot,sock,calls}=fixture();bot.authState.creds.registered=true;
 await bot.onConnection({qr:'test'},sock);assert.equal(calls(),0);
});

test('same-account commands require verified owner and ignore bot echoes across chats',()=>{
 const {acceptSelfCommand}=require('../lib/bot');
 const config={ownerNumber:'12345678901',prefix:'.'};
 const sock={user:{id:'12345678901:2@s.whatsapp.net',lid:'555@lid'}};
 const msg={key:{fromMe:true,id:'manual1',remoteJid:'12345678901@s.whatsapp.net'},message:{conversation:'.menu'}};
 assert.equal(acceptSelfCommand(msg,sock,config),true);
 assert.equal(acceptSelfCommand(msg,sock,config,['manual1']),false);
 assert.equal(acceptSelfCommand(msg,sock,{...config,ownerNumber:'999'}),false);
 assert.equal(acceptSelfCommand({...msg,key:{...msg.key,remoteJid:'999@s.whatsapp.net'}},sock,config),true);
 assert.equal(acceptSelfCommand({...msg,key:{...msg.key,remoteJid:'555@lid'}},sock,config),true);
 assert.equal(acceptSelfCommand({...msg,message:{conversation:'ordinary message'}},sock,config),false);
});
