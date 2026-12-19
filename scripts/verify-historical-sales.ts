import {strict as assert} from 'node:assert';
import {execFileSync, spawn} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import type {ImportTables} from '../apps/company-admin/src/historical-office';

const sample = process.argv[2];
const combined = process.argv.includes('--branch-workbook');
if (!sample) throw Error('Pass the path to DineDesk_Six_Months.xlsx.');
const db = process.env.DINEDESK_TEST_DATABASE;
const port = process.env.DINEDESK_TEST_PG_PORT;
if (!db || !/^dinedesk_[a-z0-9_]+_test$/.test(db) || !port) throw Error('Set a disposable test database and its local port.');
const psql = resolve(process.env.DINEDESK_TEST_PSQL ?? 'artifacts/postgres-runtime/pgsql/bin/psql.exe');
const chrome = [process.env.DINEDESK_TEST_BROWSER, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p => p && existsSync(p));
if (!chrome) throw Error('Specify a Chromium browser via DINEDESK_TEST_BROWSER.');
const root = resolve('artifacts', 'historical-sales-' + Date.now());
mkdirSync(root, {recursive: true});
const browserTest = await build({
    stdin: {
        contents: `
import {columns, officeDocument, officeTemplate, readOfficeFile} from './apps/company-admin/src/historical-office.ts';
import {zipSync, strToU8} from 'fflate';
const file = (bytes, name) => new File([bytes], name);
try {
    const input = Uint8Array.from(atob(document.querySelector('#sample').textContent), c => c.charCodeAt(0));
    const source = await readOfficeFile(file(input, 'DineDesk_Six_Months.xlsx'), ${combined});
    if (source.tables['Menu Setup']) {
        const menu = await readOfficeFile(file(input, 'menu.xlsx'), 'menu');
        if (menu.errors.length || !menu.tables['Menu Setup'].length ||
            JSON.stringify(menu.tables['Menu Setup']) !== JSON.stringify(source.tables['Menu Setup']) ||
            JSON.stringify(menu.tables.Categories) !== JSON.stringify(source.tables.Categories) ||
            Object.entries(menu.tables).some(([sheet, rows]) => !['Categories', 'Menu Setup'].includes(sheet) && rows.length)) {
            throw Error('Menu-only import must isolate menu rows from branch setup and history');
        }
    }
    const setup = Object.fromEntries(Object.entries(source.tables).filter(([section]) =>
        ['Branch','Categories','Menu Setup','Sections','Tables'].includes(section)));
    const excel = {errors: source.errors, tables: Object.fromEntries(Object.entries(source.tables).filter(([section]) => !(section in setup)))};
    if (excel.errors.length) throw Error(JSON.stringify(excel.errors));
    const data = Object.fromEntries(Object.entries(excel.tables).map(([section, rows]) =>
        [section, rows.map(row => columns[section].map(name => row.fields[name]))]));
    const word = await readOfficeFile(file(officeDocument('docx', data), 'equivalent.docx'));
    const stripRows = tables => Object.fromEntries(Object.entries(tables).map(([section, rows]) =>
        [section, rows.map(row => row.fields)]));
    for (const format of ['xlsx', 'docx']) {
        const blank = await readOfficeFile(file(officeTemplate(format, false), 'blank.' + format));
        const example = await readOfficeFile(file(officeTemplate(format, true), 'sample.' + format));
        if (blank.errors.length || Object.values(blank.tables).some(rows => rows.length) ||
            example.errors.length || Object.values(example.tables).some(rows => rows.length !== 1)) throw Error('Template round trip failed');
    }
    let freeForm = '';
    const prose = zipSync({'word/document.xml': strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Sales were good.</w:t></w:r></w:p></w:body></w:document>')});
    try { await readOfficeFile(file(prose, 'prose.docx')); } catch (error) { freeForm = error.message; }
    const same = Object.keys(excel.tables).every(section =>
        JSON.stringify(stripRows(excel.tables)[section]) === JSON.stringify(stripRows(word.tables)[section]));
    document.querySelector('#result').textContent = JSON.stringify({excel: excel.tables, setup, word: word.tables, same, freeForm, errors: word.errors});
} catch (e) { document.querySelector('#result').textContent = JSON.stringify({failure: e.message}); }
`,
        resolveDir: process.cwd(),
    },
    bundle: true, write: false, platform: 'browser', format: 'esm',
});
const html = resolve(root, 'parse.html');
writeFileSync(html, '<meta charset="utf-8"><pre id="result"></pre><script id="sample" type="text/plain">' +
    readFileSync(sample).toString('base64') + '</script><script type="module">' +
    browserTest.outputFiles[0].text.replaceAll('</script', '<\\/script') + '</script>');
const profile = resolve(root, 'profile');
const browser = spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, pathToFileURL(html).href], {windowsHide: true, stdio: 'ignore'});
let socket: WebSocket | undefined;
let parsed;
const pause = () => new Promise(resolve => setTimeout(resolve, 100));
try {
    const portFile = resolve(profile, 'DevToolsActivePort');
    const deadline = Date.now() + 30_000;
    while (!existsSync(portFile) && Date.now() < deadline) await pause();
    const debugPort = readFileSync(portFile, 'utf8').split('\n')[0];
    const response = await fetch('http://127.0.0.1:' + debugPort + '/json/list');
    const pages = await response.json() as {type: string; webSocketDebuggerUrl: string}[];
    socket = new WebSocket(pages.find(p => p.type === 'page')!.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
        socket!.addEventListener('open', () => resolve(), {once: true});
        socket!.addEventListener('error', reject, {once: true});
    });
    let id = 0;
    while (Date.now() < deadline && !parsed) {
        const value = await new Promise<string>(resolve => {
            const current = ++id;
            function receive(event: MessageEvent) {
                const reply = JSON.parse(String(event.data));
                if (reply.id !== current) return;
                socket!.removeEventListener('message', receive);
                resolve(reply.result?.result?.value ?? '');
            }
            socket!.addEventListener('message', receive);
            socket!.send(JSON.stringify({id: current, method: 'Runtime.evaluate',
                params: {expression: "document.querySelector('#result')?.textContent", returnByValue: true}}));
        });
        if (value) parsed = JSON.parse(value);
        else await pause();
    }
} finally {
    socket?.close();
    browser.kill();
}
assert.ok(parsed && !parsed.failure, parsed?.failure ?? 'Browser did not return parsed data');
assert.deepEqual(parsed.errors, []);
assert.equal(parsed.same, true);
assert.match(parsed.freeForm, /Free-form text cannot be imported/);

const sql = (command: string) => execFileSync(psql,
    ['-h', '127.0.0.1', '-p', port, '-U', 'postgres', '-d', db, '-XqAt', '-v', 'ON_ERROR_STOP=1', '-f', '-'],
    {input: command, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024,
        env: {...process.env, PGCLIENTENCODING: 'UTF8'}}).trim();
const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
const actor = '47200000-0000-4000-8000-000000000001';
const owner = '47200000-0000-4000-8000-000000000002';
const restaurant = '47200000-0000-4000-8000-000000000003';
const branch = '47200000-0000-4000-8000-000000000004';
const denied = '47200000-0000-4000-8000-000000000005';
assert.equal(sql(`select count(*) from public.restaurants where id=${quote(restaurant)}`), '0', 'Use a fresh disposable database.');
sql(`
  insert into auth.users (id,email,email_confirmed_at) values
    ('${actor}','history-admin@example.test',now()), ('${owner}','history-owner@example.test',now());
  insert into public.company_staff values ('${actor}','admin');
  insert into public.restaurants (id,name) values ('${restaurant}','Harbour disposable fixture');
  insert into public.branches (id,restaurant_id,name) values
    ('${branch}','${restaurant}','Pilot counter test'), ('${denied}','${restaurant}','Unauthorized counter');
  insert into public.restaurant_memberships values ('${restaurant}','${owner}','owner');
  insert into public.company_restaurant_sales_grants values ('${actor}','${restaurant}');
  insert into public.historical_sales_branch_grants values ('${actor}','${branch}');
`);
const call = (user: string, expression: string) => JSON.parse(sql(`
  begin; set local role authenticated; set local "request.jwt.claim.sub" = '${user}';
  select ${expression}; commit;
`));
const runImport = (tables: ImportTables, confirmation?: string, target = branch, user = actor) =>
    call(user, `public.historical_sales_import('${restaurant}','${target}',
      ${quote(JSON.stringify(tables))}::jsonb,${confirmation ? quote(confirmation) : 'null'})`);
const excel: ImportTables = parsed.excel;
const word: ImportTables = parsed.word;

if (combined) {
    const payload = {...excel, ...parsed.setup};
    const secret = 'b'.repeat(64);
    const config = {settings: {restaurant: 'Before import'}, menu: [
        {id: 'EXISTING-DISH', name: 'Keep this dish', category: 'Existing', price: 1000, active: true,
            veg: true, eligible: true, station: 'Kitchen', icon: '', variants: [{name: 'Regular', extra: 0}], modifiers: []},
    ]};
    const tables = [{id: 'EXISTING-TABLE', name: 'Keep this table', section: 'Existing', seats: 4}];
    const device = (fn: string, args: string) => JSON.parse(sql(
        `begin; set local role anon; select coalesce(to_jsonb(public.${fn}('${secret}',${args})), 'null'); commit;`));
    const run = (target = branch, input = payload, token?: string) => call(actor,
        `public.import_branch_workbook('${restaurant}','${target}',${quote(JSON.stringify(input))},${token ? quote(token) : 'null'})`);
    const status = (fingerprint: string) => call(actor,
        `public.branch_workbook_status('${restaurant}','${branch}',${quote(fingerprint)})`);
    assert.deepEqual(call(owner, 'public.branch_workbook_targets()'), []);
    const other = '47200000-0000-4000-8000-000000000006';
    const otherBranch = '47200000-0000-4000-8000-000000000007';
    sql(`insert into public.restaurants(id,name) values ('${other}','Second restaurant');
         insert into public.branches(id,restaurant_id,name) values ('${otherBranch}','${other}','Second branch');`);
    const targets = call(actor, 'public.branch_workbook_targets()');
    assert.ok(targets.some((t: any) => t.restaurantId === other && t.branchId === otherBranch && !t.setupAllowed));
    const menuOnly = {...parsed.setup, Branch: [], Sections: [], Tables: []};
    assert.throws(() => run(otherBranch, menuOnly), /setup import permission/);
    assert.throws(() => run(), /setup import permission/);
    sql(`
      delete from public.historical_sales_branch_grants where branch_id='${branch}';
      insert into public.owner_branch_policy(branch_id,version,active,applied_version,policy,updated_by,applied_configuration)
      values ('${branch}',1,true,1,
        '{"staff":[],"business":{"settings":{"taxBps":555},"availability":[{"menuId":"EXISTING-DISH","channel":"Dine-in","enabled":false}]}}',
        '${owner}',${quote(JSON.stringify(config))});
      insert into public.pos_setup_codes(code_hash,branch_id,expires_at) values (sha256('setup'::bytea),'${branch}',now());
      insert into public.pos_primary_hubs(branch_id,device_hash,code_hash) values ('${branch}',sha256('${secret}'::bytea),sha256('setup'::bytea));
    `);
    device('hub_floor_exchange', `0,${quote(JSON.stringify(tables))},'[]',null,null`);
    const menuPreview = run(branch, menuOnly);
    assert.ok(menuPreview.confirmation, JSON.stringify(menuPreview.errors));
    sql(`insert into public.branch_workbook_setup_grants values ('${actor}','${branch}')`);
    assert.match(run().errors[0].message, /Historical sales import permission/);
    const setupOnly = run(branch, parsed.setup);
    assert.ok(setupOnly.confirmation, JSON.stringify(setupOnly.errors));
    assert.equal(setupOnly.history, null);
    sql(`insert into public.historical_sales_branch_grants values ('${actor}','${branch}')`);
    if (process.argv.includes('--prepare-screens')) {
        console.log('Disposable branch and grants ready for the browser acceptance test.');
        process.exit(0);
    }
    const diets = ['Veg','Non-Veg','Egg'];
    diets.forEach((type,index) => payload['Menu Setup'][index].fields.food_type = type);
    const invalidDiet = structuredClone(payload);
    invalidDiet['Menu Setup'][0].fields.food_type = 'unknown';
    assert.ok(run(branch,invalidDiet).errors.some((e:{field:string}) => e.field === 'food_type'));
    const broken = structuredClone(payload);
    broken.Tables[0].fields.seats = '0';
    assert.ok(run(branch, broken).errors.some((issue: {section: string; row: number; field: string}) =>
        issue.section === 'Tables' && issue.row === 2 && issue.field === 'seats'));
    const unused = structuredClone(payload);
    unused.Categories.push({row: 99, fields: {category: 'Unused category'}});
    assert.ok(run(branch, unused).changes.some((change: {section: string; row: number; action: string}) =>
        change.section === 'Categories' && change.row === 99 && change.action === 'rejected'));
    const preview = run();
    assert.ok(preview.confirmation, JSON.stringify(preview.errors));
    assert.deepEqual([preview.history.days, preview.history.bills, preview.history.collected], [184, 1102, 437886.75]);
    assert.equal(sql('select count(*) from public.historical_sales_imports'), '0');
    assert.throws(() => run(denied), /setup import permission/);
    assert.throws(() => run(branch, payload, 'wrong-token'), /Preview again/);
    const saved = run(branch, payload, preview.confirmation);
    assert.ok(saved.saved, JSON.stringify(saved.errors));
    assert.equal(status(saved.fingerprint).applied, false);
    const policy = device('hub_staff_exchange', "1,'[]'");
    assert.deepEqual(policy.business.settings, {restaurant: 'Harbour Sample Kitchen'});
    assert.equal(policy.business.availability, undefined);
    diets.forEach((type,index) => {
        const code = payload['Menu Setup'][index].fields.item_code;
        const dish = policy.business.menu.find((item:{id:string}) => item.id === code);
        assert.equal(dish.foodType, type);
        assert.equal(dish.veg, type === 'Veg');
    });
    const floor = device('hub_floor_exchange', `0,${quote(JSON.stringify(tables))},'[]',null,null`);
    assert.ok(policy.business.menu.some((item: {id: string}) => item.id === 'EXISTING-DISH'));
    assert.ok(floor.tables.some((table: {id: string}) => table.id === 'EXISTING-TABLE'));
    assert.ok(policy.business.menu.some((item: {id: string; name: string; price: number}) =>
        item.id === 'SKU-1' && item.name === 'Harbour Filter Coffee' && item.price === 4500));
    assert.ok(floor.tables.some((table: {id: string; name: string; seats: number}) =>
        table.id === 'T01' && table.name === 'Harbour T01' && table.seats === 4));
    device('hub_staff_exchange', `${policy.version},'[]'`);
    assert.equal(status(saved.fingerprint).applied, false);
    device('hub_floor_exchange', `${floor.version},${quote(JSON.stringify(floor.tables))},'[]',null,null`);
    assert.equal(status(saved.fingerprint).applied, true);
    const retry = run();
    assert.ok(retry.saved && retry.changes.every((change: {action: string}) => change.action === 'unchanged'));
    assert.equal(retry.history.importId, saved.history.importId);
    assert.equal(run(branch, payload, preview.confirmation).fingerprint, saved.fingerprint);
    assert.equal(sql('select count(*) from public.historical_sales_imports'), '1');
    assert.equal(sql('select count(*) from public.branch_business_records'), '0');
    assert.equal(sql(`select count(*) from public.branch_floor where branch_id='${denied}'`), '0');
    for (const [user, fn] of [[owner, 'owner_sales_report'], [actor, 'company_sales_report']]) {
        const report = call(user, `public.${fn}('${restaurant}','${branch}','Custom dates','2026-05-01','2026-10-31')`);
        assert.deepEqual([report.businessDays, report.summary.bill_count, report.summary.recorded_collections], [184, 1102, 43788675]);
        const bill = excel.Bills![0].fields;
        const detail = call(user, `public.read_imported_bill('${restaurant}','${branch}',${quote(bill.bill_id)})`);
        assert.equal(detail.lines[0].item_name_at_sale, excel.Lines![0].fields.item_name_at_sale);
        assert.equal(Number(detail.lines[0].unit_price_inr), Number(excel.Lines![0].fields.unit_price_inr));
        assert.equal(Number(detail.payments[0].amount_inr), Number(excel.Payments![0].fields.amount_inr));
    }
    console.log('Branch workbook, authorization, offline and acknowledged states, historical bill detail, both reports, replay and branch isolation verified through PostgreSQL RPCs.');
    process.exit(0);
}

assert.deepEqual(call(actor, 'public.historical_sales_targets()').map((t: {branchId: string}) => t.branchId), [branch]);
assert.throws(() => runImport(excel, undefined, denied), /permission required/);
assert.throws(() => runImport(excel, undefined, branch, owner), /permission required/);
const broken = structuredClone(excel);
broken.Lines![0].fields.item_id = 'MISSING-MENU-ITEM';
assert.ok(runImport(broken).errors.some((e: {section: string; row: number; field: string}) =>
    e.section === 'Lines' && e.row === 2 && e.field === 'item_id'));
const brokenDaily = structuredClone(excel);
brokenDaily.Daily![0].fields.collected_inr = '1';
assert.ok(runImport(brokenDaily).errors.some((e: {section: string; field: string}) =>
    e.section === 'Daily' && e.field === 'collected_inr'));
const repeatedId = structuredClone(excel);
repeatedId.Payments![1].fields.payment_id = repeatedId.Payments![0].fields.payment_id;
assert.ok(runImport(repeatedId).errors.some((e: {field: string; message: string}) =>
    e.field === 'payment_id' && e.message.includes('Duplicate')));

const beforePos = sql(`select count(*) from public.branch_business_records where branch_id='${branch}'`);
const preview = runImport(excel);
assert.ok(preview.confirmation, JSON.stringify(preview.errors));
assert.deepEqual(runImport(word), preview);
assert.deepEqual([preview.days, preview.bills, preview.collected], [184, 1102, 437886.75]);
assert.deepEqual([preview.from, preview.to], ['2026-05-01','2026-10-31']);
assert.equal(sql('select count(*) from public.historical_sales_imports'), '0');
assert.throws(() => runImport(excel, 'changed-confirmation'), /Preview it again/);
assert.throws(() => runImport(excel, preview.confirmation, denied), /permission required/);

// A POS order can be delivered between preview and confirmation.
const posOrder = JSON.stringify({order: {lines: [{id: excel.Lines![0].fields.line_id}]}});
sql(`insert into public.branch_business_records (branch_id,kind,entity_id,version,body_hash,body)
  values ('${branch}','order','LIVE-ORDER',1,'test-live-hash',${quote(posOrder)}::jsonb)`);
assert.ok(runImport(excel, preview.confirmation).errors.some((e: {section: string; row: number; field: string}) =>
    e.section === 'Lines' && e.row === 2 && e.field === 'line_id'));
assert.equal(sql('select count(*) from public.historical_sales_imports'), '0');
sql(`delete from public.branch_business_records where branch_id='${branch}' and entity_id='LIVE-ORDER'`);

const saved = runImport(excel, preview.confirmation);
assert.ok(saved.importId);
assert.equal(runImport(excel, preview.confirmation).importId, saved.importId);
assert.equal(runImport(word).alreadyImported, true);
assert.equal(runImport(excel).alreadyImported, true);
sql(`insert into public.historical_sales_branch_grants values ('${actor}','${denied}')`);
assert.match(runImport(excel, undefined, denied).errors[0].message, /already been imported for this restaurant/);
assert.equal(sql('select count(*) from public.historical_sales_imports'), '1');
assert.equal(sql(`select count(*) from public.historical_sales_rows where section='Daily'`), '0');
assert.equal(sql(`select actor_id || '/' || branch_id from public.historical_sales_imports where imported_at is not null`),
    actor + '/' + branch);
assert.equal(sql(`select count(*) from public.branch_business_records where branch_id='${branch}'`), beforePos);
const conflict = structuredClone(excel);
conflict.Orders![0].fields.operator_code = 'DIFFERENT-OPERATOR';
assert.ok(runImport(conflict).errors.some((e: {section: string; row: number; field: string}) =>
    e.section === 'Orders' && e.row === 2 && e.field === 'order_id'));

const reports = [[owner,'owner_sales_report'],[actor,'company_sales_report']].map(([user, fn]) =>
    call(user, `public.${fn}('${restaurant}','${branch}','Custom dates','2026-05-01','2026-10-31')`));
for (const report of reports) {
    assert.deepEqual([report.businessDays, report.summary.bill_count, report.summary.recorded_collections], [184, 1102, 43788675]);
    assert.equal(report.series.length, 184);
    assert.equal(report.series.filter((day: {bill_count: number}) => day.bill_count > 0).length, 184);
    assert.equal(report.summary.net, Math.round(preview.net * 100));
    assert.equal(report.summary.tax, Math.round(preview.tax * 100));
    assert.equal(report.summary.billed, Math.round(preview.total * 100));
    assert.deepEqual(report.payments.map((p: {method: string; recorded: number}) => [p.method, p.recorded]),
        preview.payments.map((p: {method: string; amount: number}) => [p.method, Math.round(p.amount * 100)]));
}
assert.deepEqual(reports[0].summary, reports[1].summary);
console.log('Historical sales verified on the disposable branch. Preview, Owner and Company Admin: 184 days, 1,102 bills, Rs 4,37,886.75.');
console.log('Word/Excel parity, templates, free-form Word, retry, conflict, missing item, Daily reconciliation, audit and permissions passed.');
