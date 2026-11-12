const fs=require('node:fs');
const path=require('node:path');
const config=require('./config');
const {Database}=require('./lib/database');
const {SessionManager}=require('./lib/sessions');
const {RaymonBot,logger}=require('./lib/bot');
const {UpdateAlerts}=require('./lib/updates');

async function main(){
  for(const dir of [config.dataDir,config.tempDir])fs.mkdirSync(dir,{recursive:true,mode:0o700});
  if(!config.ownerNumber&&!config.ownerNumber2)logger.warn('No owner number is configured. Owner commands are disabled.');
  if(config.ownerNumber&&config.ownerNumber.length<8)throw new Error('OWNER_NUMBER should include country code and digits only.');
  if(config.ownerNumber2&&!/^[1-9]\d{7,14}$/.test(config.ownerNumber2))throw new Error('OWNER_NUMBER_2 should include country code and digits only.');
  if(config.pairingNumber&&config.pairingNumber.length<8)throw new Error('PAIRING_NUMBER should include country code and digits only.');
  const db=await new Database(path.join(config.dataDir,'raymon.sqlite')).init();
  db.clearTransient(['quiz:','trivia:','riddle:','guess:']);
  const bot=new RaymonBot(config,db);const sessions=new SessionManager(config,db,RaymonBot);bot.sessions=sessions;sessions.primary=bot;let shutting=false;
  sessions.updates=new UpdateAlerts(sessions,db);
  const shutdown=async signal=>{if(shutting)return;shutting=true;logger.info({signal},'Shutting down RAYMON BOT cleanly.');await sessions.updates.stop();await sessions.stop();await bot.stop();db.close();process.exit(0);};
  process.on('SIGINT',()=>shutdown('SIGINT'));process.on('SIGTERM',()=>shutdown('SIGTERM'));
  process.on('uncaughtException',err=>{logger.fatal({err},'Uncaught exception; exiting for host restart.');shutdown('uncaughtException');});
  process.on('unhandledRejection',err=>logger.error({err},'Unhandled promise rejection'));
  await bot.start();await sessions.restore();
}
main().catch(err=>{logger.fatal({err},'RAYMON BOT failed to start. Check Node.js 20+, npm dependencies, storage permissions and environment variables.');process.exit(1);});
