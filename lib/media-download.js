const crypto=require('node:crypto');
const {getMediaKeys,getHttpStream}=require('@whiskeysockets/baileys');
function mediaError(code){const error=new Error(code);error.safeCode=code;return error;}
function mediaUrl(message){
 for(const raw of [message.url,message.directPath?`https://mmg.whatsapp.net${message.directPath}`:null]){
  if(!raw)continue;
  try{const url=new URL(raw);if(url.protocol==='https:'&&(url.hostname==='mmg.whatsapp.net'||url.hostname.endsWith('.whatsapp.net')))return url.href;}catch{}
 }
 throw mediaError('MEDIA_LOCATION_MISSING');
}
async function readLimited(stream,limit){const chunks=[];let length=0;try{for await(const chunk of stream){length+=chunk.length;if(length>limit)throw mediaError('MEDIA_TOO_LARGE');chunks.push(chunk);}}finally{stream.destroy?.();}return Buffer.concat(chunks);}
function decodeKey(value){if(value?.type==='Buffer'&&Array.isArray(value.data))return Buffer.from(value.data);return value;}
function decryptMedia(encrypted,keys,expectedHash){
 if(encrypted.length<26)throw mediaError('MEDIA_TRUNCATED');
 const body=encrypted.subarray(0,-10),mac=encrypted.subarray(-10);
 const computed=crypto.createHmac('sha256',keys.macKey).update(keys.iv).update(body).digest().subarray(0,10);
 if(!crypto.timingSafeEqual(mac,computed))throw mediaError('MEDIA_INTEGRITY_FAILED');
 const decipher=crypto.createDecipheriv('aes-256-cbc',keys.cipherKey,keys.iv);
 const plaintext=Buffer.concat([decipher.update(body),decipher.final()]);
 if(expectedHash){const expected=Buffer.from(decodeKey(expectedHash));const hash=crypto.createHash('sha256').update(plaintext).digest();if(expected.length!==hash.length||!crypto.timingSafeEqual(expected,hash))throw mediaError('MEDIA_HASH_FAILED');}
 return plaintext;
}
async function downloadVerifiedMedia(media,limit,fetchStream=getHttpStream){
 let keys;try{keys=await getMediaKeys(decodeKey(media.message.mediaKey),media.type);}catch{throw mediaError('MEDIA_KEY_INVALID');}
 const stream=await fetchStream(mediaUrl(media.message),{timeout:30000,headers:{Origin:'https://web.whatsapp.com'}});
 const encrypted=await readLimited(stream,limit+1024);
 const plaintext=decryptMedia(encrypted,keys,media.message.fileSha256);
 if(plaintext.length>limit)throw mediaError('MEDIA_TOO_LARGE');return plaintext;
}
function safeMediaCode(error){
 if(error.safeCode)return error.safeCode;
 const status=error.response?.status||error.output?.statusCode;
 if(Number.isInteger(status))return `HTTP_${status}`;
 if(error.name==='TypeError')return 'MEDIA_TYPE_ERROR';
 const code=String(error.code||'');return /^[A-Z_0-9]{1,40}$/.test(code)?code:'MEDIA_DOWNLOAD_FAILED';
}
module.exports={downloadVerifiedMedia,decryptMedia,safeMediaCode};
