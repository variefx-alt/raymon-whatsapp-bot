const current=require('../releases/current.json');
function renderRelease(release=current){
 if(!/^[a-z0-9_-]{1,80}$/.test(release?.id||'')||typeof release.title!=='string'||!release.title.trim()||!Array.isArray(release.sections))throw Error('Invalid release notes');
 const parts=['🚀 *RAYMON BOT — NEW UPDATE*',`*${release.title}*`,release.summary];
 for(const section of release.sections){
  if(typeof section.heading!=='string'||!Array.isArray(section.lines)||section.lines.some(line=>typeof line!=='string'))throw Error('Invalid release section');
  if(section.audience!==undefined&&!['public','internal'].includes(section.audience))throw Error('Invalid release audience');
  if(section.audience==='internal')continue;
  parts.push(`*${section.heading}*\n${section.lines.map(line=>`• ${line}`).join('\n')}`);
 }
 if(release.footer)parts.push(release.footer);
 parts.push(`Release: ${release.id}`);
 if(parts.some(part=>typeof part!=='string'))throw Error('Invalid release text');
 const text=parts.join('\n\n');if(text.length>4000)throw Error('Release notice exceeds 4000 characters');return text;
}
module.exports={current,renderRelease};
