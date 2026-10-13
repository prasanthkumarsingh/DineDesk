import {DatabaseSync} from 'node:sqlite';
import type {State,Command} from '../../contracts/src/index';
import {applyCommand} from '../../domain/src/index';
import {seed} from '../../domain/src/seed';
export class SQLiteStore {
 db:DatabaseSync;
 constructor(path:string){this.db=new DatabaseSync(path);this.db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS outlet_state (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS sync_cursor (tenant_id TEXT PRIMARY KEY, cursor TEXT NOT NULL);');if(!this.db.prepare('SELECT id FROM outlet_state WHERE id=1').get())this.db.prepare('INSERT INTO outlet_state VALUES (1,?)').run(JSON.stringify(seed()));}
 read():State {return JSON.parse((this.db.prepare('SELECT body FROM outlet_state WHERE id=1').get() as {body:string}).body);}
 execute(command:Command):State{this.db.exec('BEGIN IMMEDIATE');try{const next=applyCommand(this.read(),command);this.db.prepare('UPDATE outlet_state SET body=? WHERE id=1').run(JSON.stringify(next));this.db.exec('COMMIT');return next;}catch(e){this.db.exec('ROLLBACK');throw e;}}
 close(){this.db.close();}
}
