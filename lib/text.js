function content(message){
 let m=message||{};for(let i=0;i<8;i++){const wrapper=m.ephemeralMessage||m.viewOnceMessage||m.viewOnceMessageV2||m.viewOnceMessageV2Extension||m.documentWithCaptionMessage;if(!wrapper?.message)break;m=wrapper.message;}return m;
}
function chunks(text,size=3500){const out=[];for(let start=0;start<text.length;){let end=Math.min(start+size,text.length);if(end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1]))end--;out.push(text.slice(start,end));start=end;}return out;}
module.exports={content,chunks};
