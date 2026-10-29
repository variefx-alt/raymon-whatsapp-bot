const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {Database}=require('../lib/database');const {claimIncoming}=require('../lib/incoming');
test('commands cannot replay after database reopen; concurrent duplicate claims reject',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'raymon-replay-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const file=path.join(dir,'db');
 let db=await new Database(file).init();const now=Date.now();
 const msg={key:{remoteJid:'111@s.whatsapp.net',id:'command',fromMe:true},messageTimestamp:Math.floor(now/1000),message:{conversation:'.vv'}};
 assert.equal(claimIncoming(msg,'notify',now,db),true);assert.equal(claimIncoming(msg,'notify',now,db),false);db.close();
 db=await new Database(file).init();assert.equal(claimIncoming(msg,'notify',now,db),false);db.close();
});
test('history, offline messages and absent timestamps do not run; fresh messages do',()=>{
 let claims=0;const db={claimMessage:()=>{claims++;return true;}};const start=1800000000000;const msg={key:{remoteJid:'g@g.us',participant:'111@s.whatsapp.net',id:'x'},messageTimestamp:start/1000};
 assert.equal(claimIncoming(msg,'append',start,db),false);
 assert.equal(claimIncoming({...msg,messageTimestamp:start/1000-1},'notify',start,db),false);
 assert.equal(claimIncoming({...msg,messageTimestamp:undefined},'notify',start,db),false);
 assert.equal(claimIncoming(msg,'notify',start,db),true);assert.equal(claims,1);
});
