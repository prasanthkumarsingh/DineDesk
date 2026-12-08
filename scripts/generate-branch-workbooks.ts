import {createRequire} from 'node:module';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
// Node runs this script directly using its built-in TypeScript stripping.
// @ts-ignore The explicit extension is required by Node.
import {officeDocument, columns, setupColumns} from '../apps/company-admin/src/historical-office.ts';

const {strFromU8, strToU8, unzipSync, zipSync} = createRequire(
    new URL('../apps/company-admin/package.json', import.meta.url),
)('fflate') as {
    strFromU8(bytes: Uint8Array): string;
    strToU8(value: string): Uint8Array;
    unzipSync(bytes: Uint8Array): Record<string, Uint8Array>;
    zipSync(files: Record<string, Uint8Array>): Uint8Array;
};

const output = 'apps/company-admin/public/workbooks';
mkdirSync(output, {recursive: true});
const setup = Object.keys(setupColumns) as (keyof typeof setupColumns)[];
const history = (Object.keys(columns) as (keyof typeof columns)[]).filter(name => !(name in setupColumns));
writeFileSync(output + '/DineDesk_Branch_Template.xlsx', officeDocument('xlsx', {}, [...setup, ...history]));

const original = unzipSync(readFileSync('DineDesk_Six_Months.xlsx'));
const read = (path: string) => strFromU8(original[path]);
const rows = (sheet: string) => [...read(sheet).matchAll(/<x:row\b[^>]*>(.*?)<\/x:row>/g)].slice(1);
const values = (row: string) => Array.from(row.matchAll(/<x:c\b[^>]*?\br="([A-Z]+)\d+"[^>]*?(?:\/>|><x:v>(.*?)<\/x:v><\/x:c>)/g),
    ([, column, value]) => [column, value?.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>') ?? '']);
const menu = rows('xl/worksheets/sheet3.xml').map(([, row]) => Object.fromEntries(values(row)))
    .map(item => [item.A, item.A === 'SKU-1' ? 'Harbour Filter Coffee' : item.B, item.C,
        item.A === 'SKU-1' ? '45' : item.E, item.G === 'Active' ? 'Yes' : 'No']);
const tableCodes = [...new Set(rows('xl/worksheets/sheet4.xml').map(([, row]) => Object.fromEntries(values(row)).E))]
    .filter(Boolean).sort();
if (!menu.length || !tableCodes.includes('T01')) throw Error('Unexpected six-month sample structure');
const generated = unzipSync(officeDocument('xlsx', {
    Branch: [['Harbour Sample Kitchen']],
    Categories: [...new Set(menu.map(item => item[2]))].map(category => [category]),
    'Menu Setup': menu,
    Sections: [['Harbour Dining'], ['Harbour Terrace']],
    Tables: tableCodes.map((code, index) => [code, 'Harbour ' + code,
        index < 4 ? 'Harbour Dining' : 'Harbour Terrace', index % 2 === 0 ? '4' : '2']),
}, setup));

const workbook = 'xl/workbook.xml';
const rels = 'xl/_rels/workbook.xml.rels';
const types = '[Content_Types].xml';
const guide = 'xl/worksheets/sheet1.xml';
const relNamespace = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const newSheets = setup.map((name, index) => {
    const id = 8 + index;
    const path = 'xl/worksheets/sheet' + id + '.xml';
    original[path] = generated['xl/worksheets/sheet' + (index + 1) + '.xml'];
    return {
        sheet: '<x:sheet name="' + name + '" sheetId="' + id + '" r:id="Setup' + id + '" xmlns:r="' + relNamespace + '"/>',
        rel: '<Relationship Type="' + relNamespace + '/worksheet" Target="/' + path + '" Id="Setup' + id + '"/>',
        type: '<Override PartName="/' + path + '" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>',
    };
});
original[workbook] = strToU8(read(workbook).replace('</x:sheets>', newSheets.map(sheet => sheet.sheet).join('') + '</x:sheets>'));
original[rels] = strToU8(read(rels).replace('</Relationships>', newSheets.map(sheet => sheet.rel).join('') + '</Relationships>'));
original[types] = strToU8(read(types).replace('</Types>', newSheets.map(sheet => sheet.type).join('') + '</Types>'));
original[guide] = strToU8(read(guide).replace('DineDesk • Historical import v1', 'DineDesk • Branch workbook')
    .replace('Historical only. Do not print, open shifts, change stock or replace the live menu.',
        'Preview setup and historical sales in Company Admin. Use only a disposable branch for this sample.'));
writeFileSync(output + '/DineDesk_Branch_Six_Months.xlsx', zipSync(original));

