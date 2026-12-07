const {sendList}=require('../lib/presentation');
const {validPrefix,getPrefix,setPrefix}=require('../lib/prefix');
const cmd = (name, description, usage, execute, extra={}) => ({ name, description, usage, category:'General', execute, ...extra });

async function menuText(ctx,args=[]){
  const {commandMap,isOwner,isMainOwner}=require('../lib/commands');
  const prefix=ctx.prefix||ctx.config?.prefix||'.';
  const owner=isOwner(ctx),mainOwner=isMainOwner(ctx);
  const groupAdmin=!!(ctx.isGroup&&ctx.isGroupAdmin&&await ctx.isGroupAdmin(ctx.sender,ctx.jid));
  const all=[...commandMap.values()].filter(c=>
    !c.hidden&&(!c.mainOwnerOnly||mainOwner)&&(!c.ownerOnly||owner)&&(!c.vipOnly||ctx.isVip===true)
  );
  const allowed=all.filter(c=>!c.adminOnly||groupAdmin);
  const grouped=new Map();
  for(const command of allowed){
    const category=command.vipOnly?'VIP commands':command.adminOnly?'Admin commands':command.category||'Other commands';
    if(!grouped.has(category))grouped.set(category,[]);
    grouped.get(category).push(command);
  }
  const categories=[...grouped.keys()];
  const action=String(args[0]||'').toLowerCase();
  const pageSize=7;
  const usage=c=>String(c.usage||prefix+c.name).replace(/(^|[\\s(])\\.(?=[a-z])/gi,(_,before)=>before+prefix);
  const footer=`Search: ${prefix}menu search <word> • Open a category with its number`;
  if(action==='search'){
    const query=args.slice(1).join(' ').trim().toLowerCase();
    if(!query)return `*RAYMON BOT • COMMAND SEARCH*\\nUse ${prefix}menu search <word> to find a command.`;
    const matches=allowed.filter(c=>[c.name,c.description,c.category,c.usage].join(' ').toLowerCase().includes(query));
    if(!matches.length)return `*SEARCH RESULTS*\\nNo commands matched “${query}”. Try another keyword.`;
    return `*RAYMON BOT • SEARCH RESULTS*\\nFound ${matches.length} command(s) for “${query}”.\\n\\n${matches.map((c,i)=>`${i+1}. *${prefix}${c.name}* — ${c.description}\\n   Usage: ${usage(c)}`).join('\\n\\n')}\\n\\n${footer}`;
  }
  let categoryIndex=-1,page=1;
  if(/^\\d+$/.test(action)){categoryIndex=Number(action)-1;page=Math.max(1,Number(args[1]||1));}
  else if(action==='next'||action==='prev'){
    categoryIndex=Number(args[1]||0)-1;
    const current=Math.max(1,Number(args[2]||1));
    page=action==='next'?current+1:Math.max(1,current-1);
  }
  if(categoryIndex>=0){
    const category=categories[categoryIndex];
    if(!category)return `*MENU NAVIGATION*\\nChoose a category number from 1 to ${categories.length}.\\n\\n${categories.map((name,i)=>`${i+1}. ${name}`).join('\\n')}`;
    const items=grouped.get(category),pages=Math.max(1,Math.ceil(items.length/pageSize));
    page=Math.min(page,pages);
    const slice=items.slice((page-1)*pageSize,page*pageSize);
    return `*RAYMON BOT • ${category.toUpperCase()}*\\nPage ${page} of ${pages}\\n\\n${slice.map((c,i)=>`${(page-1)*pageSize+i+1}. *${prefix}${c.name}*\\n   ${c.description}\\n   Example: ${usage(c)}`).join('\\n\\n')}\\n\\n${page>1?`Previous: ${prefix}menu prev ${categoryIndex+1} ${page}\\n`:''}${page<pages?`Next: ${prefix}menu next ${categoryIndex+1} ${page}\\n`:''}${footer}`;
  }
  const categoryLines=categories.length?categories.map((name,i)=>`${String(i+1).padStart(2,'0')}  •  *${name}*  (${grouped.get(name).length})`).join('\\n'):'No commands are currently available.';
  const vipCount=grouped.get('VIP commands')?.length||0;
  const adminCount=grouped.get('Admin commands')?.length||0;
  return `╭━━━ *RAYMON BOT* ━━━╮\\n┃  *COMMAND DIRECTORY*\\n╰━━━━━━━━━━━━━━━━━━╯\\n\\nChoose a category:\\n\\n${categoryLines}\\n\\n*VIP COMMANDS*\\n${vipCount? `Included above (${vipCount} registered command(s)).`:'No VIP-only commands are currently registered.'}\\n\\n*ADMIN COMMANDS*\\n${adminCount? `Included above (${adminCount} registered command(s)).`:groupAdmin?'No group-admin commands are currently registered.':'Admin-only commands appear when you are a group admin.'}\\n\\n*SEARCH*\\n${prefix}menu search <word>\\n\\n${footer}`;
}

module.exports = [
  cmd('menu','Open the searchable, permission-aware command menu','.menu [category number | search word | next/prev category page]', async (ctx,args) => {
    const caption=await menuText(ctx,args);
    if(!ctx.sock?.sendMessage)return {ok:true,message:caption};
    return sendList(ctx,caption);
  }),
  cmd('help','Show command usage and permission notes','.help [command or category]', async (ctx,args) => {
    const {helpText}=require('../lib/commands');
    return {ok:true,message:`*RAYMON BOT HELP*\n\n${helpText(args.join(' '),ctx)||'No commands found in that category.'}`};
  }),
  cmd('prefix','Show or change your personal command prefix','.prefix [new prefix]',async(ctx,args)=>{
    const prefix=getPrefix(ctx.db,ctx.config,ctx.sender,ctx.senderNumber);
    if(!args.length)return {ok:true,message:`Your current prefix is “${prefix}”. To change it, use ${prefix}prefix !`};
    if(args.length!==1||!validPrefix(args[0]))return {ok:false,message:`Use ${prefix}prefix followed by 1–3 punctuation characters, such as ! or ?.`};
    if(!setPrefix(ctx.db,ctx.sender,ctx.senderNumber,args[0]))return {ok:false,message:'I could not identify your WhatsApp account. Try again in a direct chat.'};
    return {ok:true,message:`Your prefix is now “${args[0]}”. Try ${args[0]}menu. To restore the default, use ${args[0]}prefix .`};
  },{allowPrivate:true,prefixOnly:true}),
  cmd('ping','Check bot responsiveness','.ping', async () => ({ ok:true, message:'🏓 Pong! RAYMON BOT is responding.' })),
  cmd('uptime','Show bot uptime','.uptime', async ctx => ({ ok:true, message:`⏱️ Uptime: ${formatDuration(process.uptime())}\nMemory: ${Math.round(process.memoryUsage().rss/1024/1024)} MB RSS` })),
  cmd('botinfo','Show bot name, mode and runtime info','.botinfo', async ctx => ({ ok:true, message:`🤖 *${ctx.config.name}*\nWhatsApp connection: ${ctx.connected?'online':'starting'}\nMode: ${ctx.db.get('mode','private').toUpperCase()}\nGemini: ${ctx.ai?.available?'configured':'not configured'}\nNode.js: ${process.version}\nCommands: ${ctx.commandCount}` })),
  cmd('groups','List groups this account has loaded','.groups', async ctx => {
    const groups=await ctx.sock.groupFetchAllParticipating(); const list=Object.values(groups);
    if(!list.length) return {ok:true,message:'I do not see any groups on this linked account yet.'};
    return {ok:true,message:`👥 *Groups (${list.length})*\n${list.slice(0,50).map((g,i)=>`${i+1}. ${g.subject || g.id}`).join('\n')}${list.length>50?'\n…and more':''}`};
  }, {ownerOnly:true}),
  cmd('groupinfo','Show basic information about this group','.groupinfo', async ctx => {
    const md=await ctx.sock.groupMetadata(ctx.jid); return {ok:true,message:`👥 *${md.subject}*\nMembers: ${md.participants.length}\nCreated: ${md.creation?new Date(md.creation*1000).toLocaleDateString():'unknown'}\nDescription: ${md.desc||'none'}`};
  }, {groupOnly:true})
];

function formatDuration(seconds) { const s=Math.floor(seconds), d=Math.floor(s/86400), h=Math.floor(s%86400/3600), m=Math.floor(s%3600/60); return [d&&`${d}d`,h&&`${h}h`,m&&`${m}m`,`${s%60}s`].filter(Boolean).join(' '); }
