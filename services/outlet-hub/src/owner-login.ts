import {pinAttempts, verifyPin} from './auth';
import {z} from 'zod';
import type {SQLiteStore} from '../../../packages/db-sqlite/src/index';
import type {StaffSession} from '../../../packages/contracts/src/index';

const authorizationSchema = z.object({
 restaurantId: z.string().uuid(),
 branchId: z.string().uuid(),
 code: z.string().regex(/^POS-[0-9A-Z]+$/),
 owners: z.array(z.string().uuid()),
 policyActive: z.boolean(),
});

export function ownerLogin(store: SQLiteStore) {
 store.db.exec('CREATE TABLE IF NOT EXISTS owner_pos_access(id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL)');
 const read = () => {
  const row = store.db.prepare('SELECT body FROM owner_pos_access WHERE id=1').get();
  return row ? authorizationSchema.parse(JSON.parse(String(row.body))) : undefined;
 };
 const credentials = () => {
  const access = read(), policy = store.policy.snapshot();
  if (!access?.policyActive || policy?.branchId !== access.branchId || policy.restaurantId !== access.restaurantId) return [];
  const authorized = new Set(access.owners.map(id => 'pos-owner:' + id));
  return policy.staff.flatMap(person => person.active && person.assigned !== false && person.credential && authorized.has(person.id)
   ? [{id: person.id, name: person.name, ...person.credential}] : []);
 };
 const attempts = pinAttempts();
 const grants = new WeakMap<StaffSession, string>();
 return {
  code: () => read()?.code,
  clear: () => store.db.exec('DELETE FROM owner_pos_access'),
  sync(input: unknown, binding: {restaurantId: string; branchId: string}) {
   const access = authorizationSchema.parse(input);
   if (access.restaurantId !== binding.restaurantId || access.branchId !== binding.branchId) throw Error('Wrong branch owner authorization');
   store.db.prepare('INSERT INTO owner_pos_access VALUES(1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(JSON.stringify(access));
  },
  authenticate(code: string, pin: string, source: string): StaffSession | undefined {
   attempts.check(source);
   const matches = code === read()?.code ? credentials().filter(person => verifyPin(pin, person.salt, 'pbkdf2:' + person.hash)) : [];
   attempts.record(source, matches.length === 1);
   if (matches.length !== 1) return undefined;
   const [person] = matches;
   const identity = {actor: person.id, name: person.name, role:'Owner', permissions: ['owner-verified', 'waiter', 'serve', 'billing', 'shift', 'menu-availability', 'bill-ack', 'refund-record', 'print-reprint', 'reports-view', 'reports-export']};
   grants.set(identity, person.salt + person.hash);
   return identity;
  },
  temporaryGrantValid(actor:StaffSession){
   if(!actor.actor.startsWith('owner:')||!actor.permissions.includes('owner-verified'))return true;
   return read()?.owners.includes(actor.actor.slice('owner:'.length))??false;
  },
  valid(actor: StaffSession) {
   const grant = grants.get(actor);
   return !grant || credentials().some(person => person.id === actor.actor && person.salt + person.hash === grant);
  },
 };
}
