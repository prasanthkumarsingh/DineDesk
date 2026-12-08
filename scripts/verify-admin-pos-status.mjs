import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'vite';

// Run against a freshly migrated, disposable, loopback PostgreSQL test database.
const database = process.env.DINEDESK_TEST_DATABASE;
assert.match(database ?? '', /^dinedesk_[a-z0-9_]+_test$/);
const psql = resolve(process.env.DINEDESK_TEST_PSQL ?? 'artifacts/postgres-runtime/pgsql/bin/psql.exe');
const sql = input => execFileSync(psql, [
    '-h', '127.0.0.1', '-p', process.env.DINEDESK_TEST_PG_PORT ?? '55539',
    '-U', 'postgres', '-d', database, '-XqAt', '-v', 'ON_ERROR_STOP=1', '-f', '-',
], { input, encoding: 'utf8', windowsHide: true }).trim();
const admin = { id: 'a0010000-0000-4000-8000-000000000001', email: 'pos-admin@example.test' };
const fixture = readFileSync('supabase/tests/branch_pos_activation.sql', 'utf8');
assert.match(fixture, /rollback;\s*$/i);
// Keep the fixture's confirmed hub and expired code for subsequent API connections.
sql(fixture.replace(/rollback;\s*$/i, 'commit;'));
const restaurants = JSON.parse(sql(`
    select json_agg(r order by r.name) from (
        select id, name, (select json_agg(json_build_object('id', b.id, 'name', b.name))
            from public.branches b where b.restaurant_id = restaurants.id) as branches
        from public.restaurants where name in ('Restaurant A', 'Restaurant B')
    ) r;
`));
assert.equal(restaurants.length, 2);
const [unassigned, activated] = restaurants;
assert.notEqual(unassigned.branches.find(b => b.name === 'Beach Road').id,
    activated.branches.find(b => b.name === 'Beach Road').id);

const work = mkdtempSync(join(tmpdir(), 'dinedesk-admin-pos-'));
const dist = join(work, 'dist');
const chrome = process.env.DINEDESK_TEST_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
let statusUnavailable = true;
const server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, base);
    const json = (body, status = 200) => res.writeHead(status, {'Content-Type': 'application/json'}).end(JSON.stringify(body));
    try {
        if (pathname === '/auth/v1/token') return json({
            access_token: 'fixture-admin', refresh_token: 'fixture-refresh', expires_in: 3600, user: admin,
        });
        if (pathname.startsWith('/rest/v1/')) {
            assert.equal(req.headers.authorization, 'Bearer fixture-admin');
            if (pathname.endsWith('/company_staff')) return json([{role: 'admin'}]);
            if (pathname.endsWith('/restaurants')) return json(restaurants);
            if (pathname.endsWith('/company_owner_access')) return json([]);
            if (pathname.endsWith('/company_pos_status')) {
                let body = '';
                for await (const chunk of req) body += chunk;
                const restaurant = restaurants.find(r => r.id === JSON.parse(body).target_restaurant);
                assert.ok(restaurant);
                if (restaurant === activated && statusUnavailable) return json({message: 'Status unavailable'}, 503);
                return json(JSON.parse(sql(`
                    begin;
                    set local role authenticated;
                    set local "request.jwt.claim.sub" = '${admin.id}';
                    select json_agg(s) from public.company_pos_status('${restaurant.id}') s;
                    commit;
                `)));
            }
            throw new Error(`Unexpected API request: ${pathname}`);
        }
        if (pathname === '/favicon.ico') return res.writeHead(204).end();
        const file = pathname === '/' ? 'index.html' : pathname.slice(1);
        const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
        res.writeHead(200, {'Content-Type': type}).end(readFileSync(join(dist, file)));
    } catch (error) {
        console.error(error.message);
        json({message: 'Test server error'}, 500);
    }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}`;
let browser;
let socket;
async function until(check, label) {
    for (let i = 0; i < 150; i++) {
        if (await check()) return;
        await delay(100);
    }
    throw new Error(`Timed out waiting for ${label}`);
}

try {
    process.env.VITE_SUPABASE_URL = base;
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_fixture';
    await build({root: 'apps/company-admin', build: {outDir: dist}, logLevel: 'error'});
    const profile = join(work, 'profile');
    browser = spawn(chrome, [
        '--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0',
        `--user-data-dir=${profile}`, 'about:blank',
    ], {windowsHide: true, stdio: 'ignore'});
    const marker = join(profile, 'DevToolsActivePort');
    await until(() => existsSync(marker), 'fresh Chrome profile');
    const [port] = readFileSync(marker, 'utf8').split('\n');
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl);
    await new Promise((done, reject) => { socket.onopen = done; socket.onerror = reject; });
    const pending = new Map();
    let sequence = 0;
    socket.onmessage = ({data}) => {
        const {id, result, error} = JSON.parse(data);
        pending.get(id)?.(error ?? result);
        pending.delete(id);
    };
    const send = (method, params) => new Promise(done => {
        pending.set(++sequence, done);
        socket.send(JSON.stringify({id: sequence, method, params}));
    });
    const run = async expression => (await send('Runtime.evaluate', {expression, returnByValue: true})).result?.value;
    const open = restaurant => send('Page.navigate', {url: `${base}/#/?restaurant=${restaurant.id}`});
    const beachRow = `[...document.querySelectorAll('tbody tr')].find(row => row.cells[0].textContent === 'Beach Road')`;
    const expectBeach = (status, button) => until(() => run(`(() => {
        const row = ${beachRow};
        return row?.cells[1].textContent.trim() === ${JSON.stringify(status)}
            && row.cells[2].textContent.trim() === ${JSON.stringify(button)};
    })()`), `Beach Road: ${status} / ${button}`);
    await open(activated);
    await until(() => run('!!document.querySelector("input[name=email]")'), 'fresh sign-in');
    await run(`document.querySelector('[name=email]').value = ${JSON.stringify(admin.email)};
        document.querySelector('[name=password]').value = 'fixture-password';
        document.querySelector('button[type=submit]').click();`);
    await expectBeach('Unable to load status', 'Retry');
    statusUnavailable = false;
    await run(`(${beachRow}).querySelector('button').click()`);
    await expectBeach('Activated', 'View activation');
    await open(unassigned);
    await expectBeach('Not activated', 'Set up POS');
    console.log('PASS: fresh Admin login after code expiry, status failure and retry, and same-name branch isolation');
} finally {
    socket?.close();
    browser?.kill();
    server.closeAllConnections();
    await new Promise(done => server.close(done));
}
