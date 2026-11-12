function isOwnerNumber(config, number) {
  return !!number && (number === config?.ownerNumber || number === config?.ownerNumber2);
}

function isOwnerJid(config, jid) {
  return typeof jid === 'string' && jid.endsWith('@s.whatsapp.net') &&
    isOwnerNumber(config, jid.split('@')[0]);
}

module.exports = { isOwnerNumber, isOwnerJid };
