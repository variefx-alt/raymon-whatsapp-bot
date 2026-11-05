const fs = require('node:fs');
const path = require('node:path');
const initSqlJs = require('sql.js');

class Database {
  constructor(file) { this.file = file; this.db = null; }

  async init() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const SQL = await initSqlJs();
    this.db = fs.existsSync(this.file)
      ? new SQL.Database(fs.readFileSync(this.file))
      : new SQL.Database();
    this.db.run(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS group_settings (jid TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS warnings (jid TEXT NOT NULL, user TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(jid,user));
      CREATE TABLE IF NOT EXISTS scores (user TEXT PRIMARY KEY, points INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS stats (key TEXT PRIMARY KEY, value INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS processed_messages (key TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS processed_statuses (key TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS update_users (jid TEXT PRIMARY KEY, aliases TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, account TEXT NOT NULL, seen_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS update_notices (release TEXT NOT NULL, recipient TEXT NOT NULL, state TEXT NOT NULL, message_id TEXT NOT NULL, account TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY(release,recipient));
    `);
    this.db.run(`CREATE TABLE IF NOT EXISTS announcements (id TEXT PRIMARY KEY, source TEXT NOT NULL UNIQUE, body TEXT NOT NULL, created_at INTEGER NOT NULL)`);
    const columns=this.db.exec('PRAGMA table_info(update_notices)')[0].values;
    if(!columns.some(row=>row[1]==='part'))this.db.run('ALTER TABLE update_notices ADD COLUMN part INTEGER NOT NULL DEFAULT 0');
    this.setDefault('mode', 'private');
    this.setDefault('statusReact', false);
    this.setDefault('statusReactionStyle', 'heart');
    this.setDefault('statusEmojiMode', 'random');
    this.setDefault('statusEmoji', '❤️');
    this.setDefault('statusEmojis', ['❤️', '🔥', '😂', '😍', '🥰', '💯', '🙌', '😎', '💙']);
    this.setDefault('statusExclusions', []);
    this.setDefault('autoReply', false);
    this.setDefault('private', true);
    this.persist();
    return this;
  }

  persist() {
    const data = Buffer.from(this.db.export());
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, data, { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  _one(sql, params = []) {
    const stmt = this.db.prepare(sql); stmt.bind(params);
    const row = stmt.step() ? stmt.getAsObject() : null; stmt.free(); return row;
  }

  get(key, fallback = null) {
    const row = this._one('SELECT value FROM settings WHERE key=?', [key]);
    if (!row) return fallback;
    try { return JSON.parse(row.value); } catch { return row.value; }
  }
  set(key, value) {
    this.db.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [key, JSON.stringify(value)]);
    this.persist(); return value;
  }
  setDefault(key, value) {
    if (!this._one('SELECT key FROM settings WHERE key=?', [key])) {
      this.db.run('INSERT INTO settings(key,value) VALUES(?,?)', [key, JSON.stringify(value)]);
    }
  }
  group(jid) { return this._one('SELECT value FROM group_settings WHERE jid=?', [jid])?.value ? JSON.parse(this._one('SELECT value FROM group_settings WHERE jid=?', [jid]).value) : {}; }
  setGroup(jid, value) {
    this.db.run('INSERT INTO group_settings(jid,value) VALUES(?,?) ON CONFLICT(jid) DO UPDATE SET value=excluded.value', [jid, JSON.stringify(value)]); this.persist();
  }
  groups() {
    const stmt = this.db.prepare('SELECT jid,value FROM group_settings ORDER BY jid'); const rows=[];
    while (stmt.step()) rows.push(stmt.getAsObject()); stmt.free();
    return rows.map(r => ({ jid:r.jid, ...JSON.parse(r.value) }));
  }
  warn(jid, user) {
    this.db.run('INSERT INTO warnings(jid,user,count) VALUES(?,?,1) ON CONFLICT(jid,user) DO UPDATE SET count=count+1', [jid,user]);
    const count = this._one('SELECT count FROM warnings WHERE jid=? AND user=?', [jid,user]).count; this.persist(); return count;
  }
  warningCount(jid, user) { return this._one('SELECT count FROM warnings WHERE jid=? AND user=?', [jid,user])?.count || 0; }
  score(user, points, won = false) {
    this.db.run('INSERT INTO scores(user,points,wins) VALUES(?,?,?) ON CONFLICT(user) DO UPDATE SET points=points+excluded.points,wins=wins+excluded.wins', [user,points,won?1:0]); this.persist();
  }
  scoreFor(user) { return this._one('SELECT points,wins FROM scores WHERE user=?',[user]); }
  commandStats(limit=5) { const stmt=this.db.prepare("SELECT key,value FROM stats WHERE key LIKE 'command:%' ORDER BY value DESC LIMIT ?");stmt.bind([limit]);const rows=[];while(stmt.step()){const row=stmt.getAsObject();rows.push({name:row.key.slice(8),count:row.value});}stmt.free();return rows; }
  leaderboard(limit=10) {
    const stmt=this.db.prepare('SELECT user,points,wins FROM scores ORDER BY points DESC,wins DESC LIMIT ?'); stmt.bind([limit]); const rows=[];
    while(stmt.step()) rows.push(stmt.getAsObject()); stmt.free(); return rows;
  }
  increment(key) {
    this.db.run('INSERT INTO stats(key,value) VALUES(?,1) ON CONFLICT(key) DO UPDATE SET value=value+1', [key]); this.persist();
  }
  stat(key) { return this._one('SELECT value FROM stats WHERE key=?', [key])?.value || 0; }
  claimMessage(key) {
    if(this._one('SELECT key FROM processed_messages WHERE key=?',[key]))return false;
    this.db.run('INSERT INTO processed_messages(key,created_at) VALUES(?,?)',[key,Date.now()]);
    this.db.run('DELETE FROM processed_messages WHERE created_at < ?',[Date.now()-7*86400000]);
    this.db.run('DELETE FROM processed_messages WHERE key IN (SELECT key FROM processed_messages ORDER BY created_at DESC LIMIT -1 OFFSET 10000)');
    this.persist();return true;
  }
  wasStatusProcessed(key) { return !!this._one('SELECT key FROM processed_statuses WHERE key=?', [key]); }
  markStatusProcessed(key) {
    this.db.run('INSERT OR IGNORE INTO processed_statuses(key,created_at) VALUES(?,?)', [key,Date.now()]);
    this.db.run('DELETE FROM processed_statuses WHERE created_at < ?', [Date.now()-7*86400000]); this.persist();
  }
  clearTransient(prefixes=['quiz:']) {
    for (const prefix of prefixes) this.db.run('DELETE FROM settings WHERE key LIKE ?', [`${prefix}%`]);
    this.persist();
  }
  close() { if (this.db) { this.persist(); this.db.close(); this.db=null; } }
}

module.exports = { Database };
