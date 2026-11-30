import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import {mkdirSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {reject} from './content.js';

export function openStore(directory) {
  const files = path.join(directory,'uploads');
  mkdirSync(files,{recursive:true});
  const db = new DatabaseSync(path.join(directory,'chat.sqlite'));
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY);
    INSERT OR IGNORE INTO rooms VALUES ('general'),('random');
    CREATE TABLE IF NOT EXISTS uploads(
      id TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(id), owner TEXT NOT NULL, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages(
      id INTEGER PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(id), owner TEXT NOT NULL, request_key TEXT NOT NULL,
      name TEXT NOT NULL, blocks TEXT NOT NULL, image TEXT UNIQUE REFERENCES uploads(id), sent INTEGER NOT NULL,
      UNIQUE(room,owner,request_key)
    );
    CREATE INDEX IF NOT EXISTS room_history ON messages(room,id);
  `);
  const file = id => path.join(files,id+'.webp');
  const format = (row,viewer) => ({mine:row.owner===viewer,id:row.id,room:row.room,key:row.request_key,name:row.name,
    blocks:JSON.parse(row.blocks),image:row.image,sent:row.sent});
  function cleanup() {
    const expired = db.prepare('SELECT id FROM uploads WHERE created < ? AND id NOT IN (SELECT image FROM messages WHERE image IS NOT NULL)').all(Date.now()-86400000);
    for (const {id} of expired) {
      rmSync(file(id),{force:true});
      db.prepare('DELETE FROM uploads WHERE id=?').run(id);
    }
  }
  for (const entry of readdirSync(files)) {
    if (/^[a-f0-9]{32}\.webp$/.test(entry) && !db.prepare('SELECT id FROM uploads WHERE id=?').get(entry.slice(0,-5)))
      rmSync(path.join(files,entry),{force:true});
  }
  cleanup();
  return {
    db,cleanup,
    stage(room,owner,bytes) {
      const id = randomBytes(16).toString('hex');
      try {
        writeFileSync(file(id),bytes,{flag:'wx'});
        db.prepare('INSERT INTO uploads VALUES (?,?,?,?)').run(id,room,owner,Date.now());
      } catch (err) { rmSync(file(id),{force:true}); throw err; }
      return id;
    },
    image(room,id) {
      if (!db.prepare('SELECT id FROM messages WHERE room=? AND image=?').get(room,id)) reject('Image unavailable.',404);
      return file(id);
    },
    history(room,after,viewer) {
      return db.prepare('SELECT * FROM messages WHERE room=? AND id>? ORDER BY id LIMIT 100').all(room,after).map(row=>format(row,viewer));
    },
    save({room,owner,name},key,blocks,image) {
      const prior = db.prepare('SELECT * FROM messages WHERE room=? AND owner=? AND request_key=?').get(room,owner,key);
      if (prior) {
        if (prior.blocks !== JSON.stringify(blocks) || prior.image !== image) reject('This send ID already belongs to a different message.');
        return {fresh:false,message:format(prior,owner)};
      }
      if (image && !db.prepare('SELECT id FROM uploads WHERE id=? AND room=? AND owner=? AND id NOT IN (SELECT image FROM messages WHERE image IS NOT NULL)').get(image,room,owner))
        reject('Attach the image again before sending.');
      const row = db.prepare('INSERT INTO messages(room,owner,request_key,name,blocks,image,sent) VALUES (?,?,?,?,?,?,?) RETURNING *')
        .get(room,owner,key,name,JSON.stringify(blocks),image,Date.now());
      return {fresh:true,message:format(row,owner)};
    }
  };
}
