const test=require('node:test');const assert=require('node:assert/strict');const {EventEmitter}=require('node:events');
const {RaymonBot}=require('../lib/bot');const {executeCommand}=require('../lib/commands');
function database(){const data=new Map([['mode','public']]);return {get:(k,d)=>data.has(k)?data.get(k):d,set:(k,v)=>data.set(k,v),increment(){},stat:()=>0};}
async function account(t,number){
 const db=database(),bot=new RaymonBot({ownerNumber:number,pairingNumber:number,prefix:'.'},db),sockets=[],sent=[];t.after(()=>bot.stop());
 let authLoads=0,saves=0;
 bot.runtime={useMultiFileAuthState:async()=>{authLoads++;return {state:{creds:{registered:true}},saveCreds:async()=>{saves++;}};},makeWASocket:()=>{
  const index=sockets.length;const sock={ev:new EventEmitter(),ws:new EventEmitter(),user:{id:number+':2@s.whatsapp.net'},end(){this.ended=true;},sendMessage:async(jid,body)=>{sent.push({index,jid,...body});return {key:{id:'sent-'+sent.length},message:{conversation:body.text||''}};}};sockets.push(sock);return sock;
 }};
 await bot.connect();await bot.onConnection({connection:'open'},bot.sock);
 const message={key:{id:'restart-command-'+number,remoteJid:'group@g.us',fromMe:true},message:{conversation:'.restart'}};
 return {bot,db,sockets,sent,ctx:()=>bot.getCtx(message,bot.sock),loads:()=>authLoads,saves:()=>saves};
}
test('restart replaces only account A socket; account B and both databases remain active',async t=>{
 const a=await account(t,'11111111111'),b=await account(t,'22222222222');
 a.db.set('custom','A');b.db.set('custom','B');a.bot.away.setAway();
 const oldA=a.bot.sock,oldB=b.bot.sock,state=a.bot.authState;oldA.ev.emit('creds.update',{});
 const result=await executeCommand(a.ctx(),'restart');assert.equal(result.sent,true);
 assert.equal(oldA.ended,true);assert.equal(oldB.ended,undefined);assert.equal(b.bot.connected,true);assert.equal(b.sockets.length,1);assert.equal(b.sent.length,0);
 assert.equal(a.sockets.length,2);assert.equal(a.loads(),1);assert.equal(a.saves(),1);assert.equal(a.bot.authState,state);
 assert.equal(a.bot.stopping,false);assert.equal(a.db.get('custom'),'A');assert.equal(b.db.get('custom'),'B');assert.equal(a.bot.away.state().active,true);
 assert.equal(oldA.ev.listenerCount('connection.update'),0);assert.equal(a.sent.filter(x=>x.text==='Connected to RAYMON BOT.').length,0);
 await a.bot.onConnection({connection:'open'},oldA);assert.equal(a.bot.connected,false);
 await a.bot.onConnection({connection:'open'},a.bot.sock);await a.bot.onConnection({connection:'open'},a.bot.sock);
 const confirmations=a.sent.filter(x=>x.text==='Connected to RAYMON BOT.');assert.equal(confirmations.length,1);assert.equal(confirmations[0].jid,'group@g.us');assert.equal(confirmations[0].index,1);
 assert.equal(a.bot.restartPending,null);
 assert.equal((await executeCommand(b.ctx(),'ping')).ok,true);
});
test('child account B can restart independently without touching the primary account',async t=>{
 const main=await account(t,'11111111111'),child=await account(t,'22222222222');
 const sessions={primary:main.bot,sessions:new Map([['22222222222',{bot:child.bot,db:child.db}]])};main.bot.sessions=sessions;child.bot.sessions=sessions;
 const mainSocket=main.bot.sock;assert.equal((await executeCommand(child.ctx(),'restart',[],true)).sent,true);
 assert.equal(main.bot.sock,mainSocket);assert.equal(mainSocket.ended,undefined);assert.equal(main.bot.connected,true);assert.equal(main.sockets.length,1);
 await child.bot.onConnection({connection:'open'},child.bot.sock);assert.ok(child.sent.some(x=>x.text==='Connected to RAYMON BOT.'));
});
test('only the session owner may restart; arguments and concurrent requests are rejected',async t=>{
 const a=await account(t,'11111111111');
 const outsider={...a.ctx(),senderNumber:'22222222222',sender:'22222222222@s.whatsapp.net'};
 assert.equal((await executeCommand(outsider,'restart')).ok,false);assert.equal((await a.bot.restartSession(outsider)).ok,false);
 assert.equal((await executeCommand(a.ctx(),'restart',['all'])).ok,false);assert.equal(a.sockets.length,1);
 const [first,second]=await Promise.all([a.bot.restartSession(a.ctx()),a.bot.restartSession(a.ctx())]);
 assert.equal(first.sent,true);assert.equal(second.ok,false);assert.equal(a.sockets.length,2);
});
test('acknowledgement failure leaves the existing connection running',async t=>{
 const a=await account(t,'11111111111');const sock=a.bot.sock;
 sock.sendMessage=async()=>{throw Error('network');};assert.equal((await a.bot.restartSession(a.ctx())).ok,false);
 assert.equal(a.bot.sock,sock);assert.equal(sock.ended,undefined);assert.equal(a.bot.connected,true);assert.equal(a.bot.restartPending,null);
});
test('a 515 during restart reconnects again and confirms only after a current open event',async t=>{
 const a=await account(t,'11111111111');await a.bot.restartSession(a.ctx());const restarting=a.bot.sock;
 await a.bot.onConnection({connection:'close',lastDisconnect:{error:{output:{statusCode:515}}}},restarting);
 assert.equal(a.sent.filter(x=>x.text==='Connected to RAYMON BOT.').length,0);
 clearTimeout(a.bot.reconnectTimer);a.bot.reconnectTimer=null;await a.bot.connect();
 await a.bot.onConnection({connection:'open'},a.bot.sock);assert.equal(a.sent.filter(x=>x.text==='Connected to RAYMON BOT.').length,1);
 assert.equal(a.sockets.length,3);assert.equal(a.loads(),1);
});
test('logout and shutdown cancel pending success confirmations',async t=>{
 const a=await account(t,'11111111111');await a.bot.restartSession(a.ctx());const sock=a.bot.sock;
 await a.bot.onConnection({connection:'close',lastDisconnect:{error:{output:{statusCode:401}}}},sock);
 await a.bot.onConnection({connection:'open'},sock);assert.equal(a.bot.restartPending,null);assert.equal(a.sent.filter(x=>x.text==='Connected to RAYMON BOT.').length,0);
 const b=await account(t,'22222222222');await b.bot.restartSession(b.ctx());const next=b.bot.sock;await b.bot.stop();await b.bot.onConnection({connection:'open'},next);
 assert.equal(b.sent.filter(x=>x.text==='Connected to RAYMON BOT.').length,0);
});
