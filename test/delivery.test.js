const test=require('node:test');const assert=require('node:assert/strict');
const {RetryMessages,normalizeTarget,installDelivery}=require('../lib/delivery');
test('normalizes device JIDs and retains group/status destinations',()=>{
 assert.equal(normalizeTarget('111:4@s.whatsapp.net'),'111@s.whatsapp.net');assert.equal(normalizeTarget('111:4@lid'),'111@lid');assert.equal(normalizeTarget('status@broadcast'),'status@broadcast');
});
test('outgoing messages are available for Baileys decryption retries; misses return undefined',async()=>{
 const cache=new RetryMessages();const settings=new Map();let target,opts;
 const sock={user:{id:'111:4@s.whatsapp.net'},sendMessage:async(j,c,o)=>{target=j;opts=o;return {key:{remoteJid:j,id:o.messageId},message:{imageMessage:{url:'encrypted-media-reference'}}};}};
 installDelivery(sock,{get:(k,d)=>settings.get(k)||d,set:(k,v)=>settings.set(k,v)},cache);
 const sent=await sock.sendMessage('111:4@s.whatsapp.net',{image:Buffer.from('data')});assert.equal(target,'111@s.whatsapp.net');assert.equal(opts.useUserDevicesCache,false);
 assert.deepEqual(cache.get(sent.key),sent.message);assert.equal(cache.get({remoteJid:target,id:'missing'}),undefined);
});
