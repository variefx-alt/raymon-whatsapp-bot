const modules = [
  require('../commands/general'), require('../commands/owner'),
  require('../commands/moderation'), require('../commands/fun'),
  require('../commands/media'), require('../commands/ai')
];
const commandMap = new Map(modules.flat().map(command => [command.name, command]));

function isOwner(ctx) { return !!ctx.config.ownerNumber && ctx.senderNumber === ctx.config.ownerNumber; }

async function executeCommand(ctx, name, args = [], fromNaturalLanguage = false) {
  const command = commandMap.get(String(name || '').toLowerCase());
  if (!command) return { ok:false, message:`I don't have a command called “${name}”. Try .menu to see what I can do.` };
  if (command.ownerOnly && !isOwner(ctx)) return { ok:false, message:'That command is only available to my verified owner.' };
  if (ctx.db.get('mode','private') === 'private' && !isOwner(ctx)) return { ok:false, message:'I’m in private mode, so only my owner can use me right now.' };
  if (command.groupOnly && !ctx.isGroup) return { ok:false, message:'Use that command inside a group chat.' };
  if (command.adminOnly && (!ctx.isGroup || !(await ctx.isGroupAdmin(ctx.sender, ctx.jid)))) return { ok:false, message:'You need to be a group admin to use that command.' };
  if (command.botAdmin && ctx.isGroup && !(await ctx.isGroupAdmin(ctx.botJid, ctx.jid))) return { ok:false, message:'I need to be a group admin to do that.' };
  try {
    ctx.db.increment(`command:${command.name}`);
    return await command.execute(ctx, args, { fromNaturalLanguage });
  } catch (error) {
    ctx.logger.error({ err:error, command:command.name }, 'Command failed');
    return { ok:false, message:'That command ran into a problem. Please try again in a moment.' };
  }
}

function helpText(category) {
  const entries = [...commandMap.values()].filter(c => !c.hidden && (!category || c.category === category));
  const categories = [...new Set(entries.map(c=>c.category))];
  return categories.map(cat => `*${cat}*\n${entries.filter(c=>c.category===cat).map(c=>`• *${c.usage}* — ${c.description}${c.ownerOnly?' _(owner)_':''}${c.adminOnly?' _(group admin)_':''}`).join('\n')}`).join('\n\n');
}

module.exports = { commandMap, executeCommand, isOwner, helpText };
