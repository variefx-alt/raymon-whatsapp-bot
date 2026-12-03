const test=require('node:test');
const assert=require('node:assert/strict');
const {commandMap}=require('../lib/commands');

test('.toaudio is registered as a Media tools command',()=>{
  const command=commandMap.get('toaudio');
  assert.ok(command);
  assert.equal(command.category,'Media tools');
  assert.equal(command.usage,'.toaudio (reply to video)');
});

test('.toaudio rejects requests that do not quote a video',async()=>{
  const command=commandMap.get('toaudio');
  const result=await command.execute({
    quoted:null,
    quotedMessage:null,
    config:{maxMediaBytes:50*1024*1024},
    jid:'test@s.whatsapp.net',
    sock:{sendMessage:async()=>{throw new Error('Should not send without a video');}}
  });
  assert.deepEqual(result,{ok:false,message:'Reply directly to a video with .toaudio.'});
});
