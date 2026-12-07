const {sendList}=require('../lib/presentation');
const {validPrefix,getPrefix,setPrefix}=require('../lib/prefix');
const {commandMap,isOwner,isMainOwner}=require('../lib/commands');
const cmd = (name, description, usage, execute, extra={}) => ({ name, description, usage, category:'General', execute, ...extra });

function visibleCommands(ctx){
  return [...commandMap.values()].filter(command=>{
    if(command.hidden)return false;
    if(command.mainOwnerOnly&&!isMainOwner(ctx))return false;
    if(command.ownerOnly&&!isOwner(ctx))return false;
    if(command.adminOnly){
      if(!ctx.isGroup)return false;
      return false; // group-admin commands are added separately after an explicit admin check
    }
    return true;
  });
}
async function menuText(ctx,args=[]){
  const prefix=ctx.prefix||ctx.config?.prefix||'.';
  const all=[...commandMap.values()].filter(c=>!c.hidden&&(!c.mainOwnerOnly||isMainOwner(ctx))&&(!c.ownerOnly||isOwner(ctx)));
  const groupAdmin=!!(ctx.isGroup&&ctx.isGroupAdmin&&await ctx.isGroupAdmin(ctx.sender,ctx.jid));
  const allowed=all.filter(c=>!c.adminOnly||groupAdmin);
  const groups=new Map();
  for(const c of allowed){if(!groups.has(c.category))groups.set(c.category,[]);groups.get(c.category).push(c);}
  const action=String(args[0]||'').toLowerCase();
  const categoryNames=[...groups.keys()];
  const pageSize=7;
  const footer=`Use ${prefix}menu search <word> to find a command. Open a category with its number. Use ${prefix}menu <number> <page> for more.`;
  if(action==='search'){
    const query=args.slice(1).join(' ').trim().toLowerCase();
    if(!query)return `*RAYMON BOT • COMMAND SEARCH*\\nType ${prefix}menu search <word>.\\n\\n${footer}`;
    const matches=allowed.filter(c=>[c.name,c.description,c.category,c.usage].join(' ').toLowerCase().includes(query));
    if(!matches.length)return `*SEARCH RESULTS*\\nNo matching commands for “${query}”.\\nTry another keyword.`;
    return `*RAYMON BOT • SEARCH RESULTS*\\nFound ${matches.length} command(s) for “${query}”.\\n\\n${matches.map((c,i)=>`${i+1}. *${prefix}${c.name}* — ${c.description}\\n   Usage: ${c.usage.replace(/^\\./,prefix)}`).join('\\n\\n')}\\n\\n${footer}`;
  }
  if(action==='next'||action==='prev'||/^\\d+$/.test(action)){
    const index=action==='next'?Number(args[1]||1)-1:action==='prev'?Number(args[1]||1)-1:Number(action)-1;
    const category=categoryNames[index];
    if(!category)return `*MENU NAVIGATION*\\nChoose a category number from 1 to ${categoryNames.length}.\\n\\n${categoryNames.map((name,i)=>`${i+1}. ${name}`).join('\\n')}`;
    const requestedPage=action==='next'?Number(args[2]||1)+1:action==='prev'?Math.max(1,Number(args[2]||2)-1):Number(args[1]||1);
    const page=Math.max(1,requestedPage||1),items=groups.get(category),pages=Math.max(1,Math.ceil(items.length/pageSize));
    const slice=items.slice((page-1)*pageSize,page*pageSize);
    return `*RAYMON BOT • ${category.toUpperCase()}*\\nPage ${Math.min(page,pages)} of ${pages}\\n\\n${slice.map((c,i)=>`${(page-1)*pageSize+i+1}. *${prefix}${c.name}*\\n   ${c.description}\\n   Example: ${c.usage.replace(/^\\./,prefix)}`).join('\\n\\n')}\\n\\n${page>1?`Previous: ${prefix}menu prev ${index+1} ${page}\\n`:''}${page<pages?`Next: ${prefix}menu next ${index+1} ${page}\\n`:''}${footer}`;
  }
  return `╭━━━ *RAYMON BOT* ━━━╮\\n┃  *COMMAND DIRECTORY*\\n╰━━━━━━━━━━━━━━━━━━╯\\n\\nChoose a category:\\n\\n${categoryNames.map((name,i)=>`${String(i+1).padStart(2,'0')}  •  *${name}*  (${groups.get(name).length})`).join('\\n')}\\n\\n*VIP COMMANDS*\\nNo VIP-only commands are currently registered.\\n\\n*ADMIN COMMANDS*\\n${groupAdmin?'Group-admin commands are included under their categories.':'No global Admin-role commands are currently registered.'}\\n\\n*SEARCH*\\n${prefix}menu search <word>\\n\\n${footer}`;
}

module.exports = [
  cmd('menu','Open the searchable, permission-aware command menu','.menu [category number | search word | next/prev category page]', async (ctx,args) => {
    const caption=await menuText(ctx,args);
    if(!ctx.sock?.sendMessage)return {ok:true,message:caption};
    return sendList(ctx,caption);
  }),
  cmd('help','Show command usage and permission notes','.help [command or category]', async (ctx,args) => {
    const {helpText}=require('../lib/commands');
    return {ok:true,message:`*RAYMON BOT HELP*\\n\\n${helpText(args.join(' '),ctx)||'No commands found in that category.'}`};
  }),
  cmd('prefix','Show or change your personal command prefix','.prefix [new prefix]',async(ctx,args)=>{
    const prefix=getPrefix(ctx.db,ctx.config,ctx.sender,ctx.senderNumber);
    if(!args.length)return {ok:true,message:`Your current prefix is “${prefix}”. To change it, use ${prefix}prefix !`};
    if(args.length!==1||!validPrefix(args[0]))return {ok:false,message:`Use ${prefix}prefix followed by 1–3 punctuation characters, such as ! or ?.`};
    if(!setPrefix(ctx.db,ctx.sender,ctx.senderNumber,args[0]))return {ok:false,message:'I could not identify your WhatsApp account. Try again in a direct chat.'};
    return {ok:true,message:`Your prefix is now “${args[0]}”. Try ${args[0]}menu. To restore the default, use ${args[0]}prefix .`};
  },{allowPrivate:true,prefixOnly:true}),
  cmd('ping','Check bot responsiveness','.ping', async () => ({ ok:true, message:'🏓 Pong! RAYMON BOT is responding.' })),
  cmd('uptime','Show bot uptime','.uptime', async ctx => ({ ok:true, message:`⏱️ Uptime: ${formatDuration(process.uptime())}\\nMemory: ${Math.round(process.memoryUsage().rss/1024/1024)} MB RSS` })),
  cmd('botinfo','Show bot name, mode and runtime info','.botinfo', async ctx => ({ ok:true, message:`🤖 *${ctx.config.name}*\\nWhatsApp connection: ${ctx.connected?'online':'starting'}\\nMode: ${ctx.db.get('mode','private').toUpperCase()}\\nGemini: ${ctx.ai?.available?'configured':'not configured'}\\nNode.js: ${process.version}\\nCommands: ${ctx.commandCount}` })),
  cmd('groups','List groups this account has loaded','.groups', async ctx => {
    const groups=await ctx.sock.groupFetchAllParticipating(); const list=Object.values(groups);
    if(!list.length) return {ok:true,message:'I do not see any groups on this linked account yet.'};
    return {ok:true,message:`👥 *Groups (${list.length})*\\n${list.slice(0,50).map((g,i)=>`${i+1}. ${g.subject || g.id}`).join('\\n')}${list.length>50?'\\n…and more':''}`};
  }, {ownerOnly:true}),
  cmd('groupinfo','Show basic information about this group','.groupinfo', async ctx => {
    const md=await ctx.sock.groupMetadata(ctx.jid); return {ok:true,message:`👥 *${md.subject}*\\nMembers: ${md.participants.length}\\nCreated: ${md.creation?new Date(md.creation*1000).toLocaleDateString():'unknown'}\\nDescription: ${md.desc||'none'}`};
  }, {groupOnly:true})
];

function formatDuration(seconds) { const s=Math.floor(seconds), d=Math.floor(s/86400), h=Math.floor(s%86400/3600), m=Math.floor(s%3600/60); return [d&&`${d}d`,h&&`${h}h`,m&&`${m}m`,`${s%60}s`].filter(Boolean).join(' '); }
