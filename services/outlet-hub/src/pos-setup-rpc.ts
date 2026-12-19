import type {ActivationOptions} from './activation';

export function posSetupRpc(options: Pick<ActivationOptions, 'url' | 'key'> | undefined, name: 'pos_subscription_status' | 'pos_setup_exchange' | 'pos_release_counter', body: object, beforeSend?: () => void) {
 if (!options?.url || !options.key) throw new Error('POS setup service is not configured. Contact DineDesk.');
 const key = options.key.trim();
 const publishable = key.startsWith('sb_publishable_');
 const legacyRole = () => {
  try { return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role; }
  catch { return undefined; }
 };
 if (!publishable && legacyRole() !== 'anon') throw new Error('POS setup requires a public project key.');
 const url = new URL(options.url);
 const loopback = url.protocol === 'http:' && url.hostname === '127.0.0.1';
 if ((!loopback && url.protocol !== 'https:') || url.username || url.password) {
  throw new Error('POS setup requires an HTTPS project URL.');
 }
 beforeSend?.();
 return fetch(new URL('/rest/v1/rpc/' + name, url), {
  method: 'POST',
  headers: {'content-type': 'application/json', apikey: key, ...(!publishable && {authorization: `Bearer ${key}`})},
  body: JSON.stringify(body),
  redirect: 'error',
  signal: AbortSignal.timeout(10000),
 }).catch(() => {throw new Error('Unable to reach the POS setup service. Check the internet connection and retry.');});
}
