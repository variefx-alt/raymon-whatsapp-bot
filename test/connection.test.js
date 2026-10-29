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
