const test=require('node:test');const assert=require('node:assert/strict');const {SessionManager}=require('../lib/sessions');
test('receiving bot ignores prefix commands belonging to another connected sender session',()=>{
 const manager=new SessionManager({},null,null);
 const root={connected:true,config:{ownerNumber:'111'},sock:{user:{id:'111:2@s.whatsapp.net',lid:'444@lid'}}};
 const child={connected:true,config:{ownerNumber:'222'},sock:{user:{id:'222:3@s.whatsapp.net',lid:'555@lid'}}};manager.primary=root;manager.sessions.set('222',{bot:child});
 assert.equal(manager.handlesSender({key:{remoteJid:'222@s.whatsapp.net',fromMe:false}},root),true);
 assert.equal(manager.handlesSender({key:{remoteJid:'111@s.whatsapp.net',fromMe:false}},child),true);
 assert.equal(manager.handlesSender({key:{remoteJid:'group@g.us',participant:'555@lid'}},root),true);
 assert.equal(manager.handlesSender({key:{remoteJid:'333@s.whatsapp.net'}},root),false);
 assert.equal(manager.handlesSender({key:{remoteJid:'111@s.whatsapp.net',fromMe:true}},root),false);
 child.connected=false;assert.equal(manager.handlesSender({key:{remoteJid:'222@s.whatsapp.net'}},root),false);
});
