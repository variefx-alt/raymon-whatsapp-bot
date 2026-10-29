const test=require('node:test');const assert=require('node:assert/strict');const crypto=require('node:crypto');const {Readable}=require('node:stream');
const {getMediaKeys}=require('@whiskeysockets/baileys');const {downloadVerifiedMedia,decryptMedia}=require('../lib/media-download');
test('downloads and verifies WhatsApp AES media with trailing ten-byte authentication tag',async()=>{
 const key=crypto.randomBytes(32);const keys=await getMediaKeys(key,'image');
 const plain=Buffer.from('ordinary photo bytes '.repeat(400));const aes=crypto.createCipheriv('aes-256-cbc',keys.cipherKey,keys.iv);
 const body=Buffer.concat([aes.update(plain),aes.final()]);const mac=crypto.createHmac('sha256',keys.macKey).update(keys.iv).update(body).digest().subarray(0,10);const encrypted=Buffer.concat([body,mac]);
 const result=await downloadVerifiedMedia({type:'image',message:{mediaKey:key,directPath:'/media',fileSha256:crypto.createHash('sha256').update(plain).digest()}},10000,async()=>Readable.from([encrypted.subarray(0,71),encrypted.subarray(71)]));
 assert.deepEqual(result,plain);const tampered=Buffer.from(encrypted);tampered[12]^=1;assert.throws(()=>decryptMedia(tampered,keys),/INTEGRITY/);
 assert.throws(()=>decryptMedia(encrypted,keys,Buffer.alloc(32)),/HASH/);
 await assert.rejects(downloadVerifiedMedia({type:'image',message:{mediaKey:key,directPath:'/media'}},10,async()=>Readable.from([encrypted])),/TOO_LARGE/);
});
