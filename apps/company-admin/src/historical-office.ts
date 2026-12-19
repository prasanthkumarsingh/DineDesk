import {foodTypes} from './menu-diet';
﻿import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';

const historicalColumns = {
    Menu: ['item_id', 'item_name', 'category', 'unit', 'list_price_inr', 'sample_tax_pct', 'status'],
    Orders: ['order_id', 'business_date', 'opened_at_local', 'channel', 'table_code', 'operator_code', 'status'],
    Lines: ['line_id', 'order_id', 'item_id', 'item_name_at_sale', 'qty', 'unit_price_inr', 'line_total_inr'],
    Bills: ['bill_id', 'order_id', 'business_date', 'issued_at_local', 'subtotal_inr', 'discount_inr', 'net_sales_inr', 'tax_inr', 'bill_total_inr', 'status'],
    Payments: ['payment_id', 'bill_id', 'paid_at_local', 'method', 'amount_inr'],
    Daily: ['business_date', 'orders', 'bills', 'net_sales_inr', 'tax_inr', 'billed_inr', 'collected_inr'],
} as const;
export const setupColumns = {
    Branch: ['display_name'],
    Categories: ['category'],
    'Menu Setup': ['item_code', 'item_name', 'category', 'price_inr', 'available', 'food_type'],
    Sections: ['section'],
    Tables: ['table_code', 'table_name', 'section', 'seats'],
} as const;
export const columns = {...historicalColumns, ...setupColumns};
type Section = keyof typeof columns;
const historicalSections = Object.keys(historicalColumns) as (keyof typeof historicalColumns)[];
const setupSections = Object.keys(setupColumns) as (keyof typeof setupColumns)[];
type ImportRow = {row: number; fields: Record<string, string>};
export type ImportTables = Partial<Record<Section, ImportRow[]>>;
export type ImportIssue = {section: string; row: number; field: string; message: string};
type Cell = {value: string; numeric?: boolean; missingFormulaValue?: boolean};
type RawRow = {number: number; cells: Cell[]};
const sectionFor = (name: string, sections: Section[]) => sections.find(section => section.toLowerCase() === name.trim().toLowerCase());
const xmlMain = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const xmlWord = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const xmlLink = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const xmlPackage = 'http://schemas.openxmlformats.org/package/2006/relationships';

function readArchive(bytes: Uint8Array) {
    let size = 0;
    let count = 0;
    return unzipSync(bytes, {filter(entry) {
        size += entry.originalSize;
        count++;
        if (size > 35_000_000 || count > 2500) throw Error('Office file exceeds the unpacked size limit.');
        return /^(xl\/.*|word\/document)\.xml$/.test(entry.name) || entry.name === 'xl/_rels/workbook.xml.rels';
    }});
}

function xml(files: Record<string, Uint8Array>, path: string) {
    if (!files[path]) throw Error('The Office file is missing ' + path);
    const content = strFromU8(files[path]);
    if (/<!DOCTYPE/i.test(content)) throw Error('Office XML cannot contain a document type declaration.');
    const dom = new DOMParser().parseFromString(content, 'application/xml');
    if (dom.getElementsByTagName('parsererror').length) throw Error('Invalid Office XML in ' + path);
    return dom;
}
const elements = (node: Document | Element, name: string) => Array.from(node.getElementsByTagNameNS('*', name));
const text = (node: Element) => elements(node, 't').filter(t => t.parentElement?.localName !== 'rPh')
    .map(t => t.textContent ?? '').join('');
const child = (node: Element, name: string) => Array.from(node.children).find(n => n.localName === name);
const attr = (node: Element, name: string) => Array.from(node.attributes).find(a => a.localName === name)?.value ?? '';

function excelDate(value: string, date1904: boolean, withTime: boolean) {
    const serial = Number(value);
    if (!value || !Number.isFinite(serial) || (!withTime && !Number.isInteger(serial)) ||
        serial < (date1904 ? 0 : 1) || serial > 2_958_465 || (!date1904 && Math.floor(serial) === 60)) return value;
    const offset = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, serial < 60 ? 31 : 30);
    const iso = new Date(offset + Math.round(serial * 86400) * 1000).toISOString();
    return withTime ? iso.slice(0, 19).replace('T', ' ') : iso.slice(0, 10);
}

export function menuAvailability(input: string) {
    switch (input.trim().toLowerCase()) {
        case 'yes': case 'true': case '1': return 'Yes';
        case 'no': case 'false': case '0': return 'No';
        default: return undefined;
    }
}

function parseRows(section: Section, rows: RawRow[], tables: ImportTables, errors: ImportIssue[], date1904 = false) {
    const issue = (row: number, field: string, message: string) => {
        if (errors.length < 100) errors.push({section, row, field, message});
    };
    if (tables[section]) {
        issue(1, 'Table', 'Use one table per label.');
        return;
    }
    tables[section] = [];
    const used = rows.filter(row => row.cells.some(cell => cell?.value || cell?.missingFormulaValue));
    const [header, ...body] = used;
    const names = header?.cells.map(cell => cell?.value.toLowerCase()) ?? [];
    const positions = columns[section].map(name => {
        const match = name.toLowerCase();
        const index = names.indexOf(match);
        if (name === 'food_type' && index < 0) return -2;
        if (index < 0 || index !== names.lastIndexOf(match)) issue(header?.number ?? 1, name, 'Expected exactly one column with this label.');
        return index;
    });
    if (positions.some(index => index === -1)) return;
    for (const row of body) {
        const fields: ImportRow['fields'] = {};
        columns[section].forEach((name, index) => {
            if (positions[index] === -2) return;
            const cell = row.cells[positions[index]];
            if (name === 'food_type' && !cell?.value && !cell?.missingFormulaValue) return;
            if (cell?.missingFormulaValue) issue(row.number, name, 'Save the calculated value in Excel or replace the formula with a value.');
            const withTime = name.endsWith('_at_local');
            fields[name] = cell?.numeric && (name === 'business_date' || withTime)
                ? excelDate(cell.value, date1904, withTime) : cell?.value ?? '';
        });
        if (section === 'Menu Setup') {
            if (fields.food_type) {
                const type = foodTypes.find(value => value.toLowerCase() === fields.food_type.toLowerCase());
                if (type) fields.food_type = type;
                else issue(row.number, 'food_type', 'Choose Veg, Non-Veg or Egg.');
            }
            const available = menuAvailability(fields.available);
            if (available) fields.available = available;
            else issue(row.number, 'available', 'Choose Yes or No in column available. Received ' +
                (fields.available ? JSON.stringify(fields.available.slice(0, 40)) : 'a blank cell') + '.');
        }
        tables[section].push({row: row.number, fields});
    }
}

function spreadsheet(files: Record<string, Uint8Array>, tables: ImportTables, errors: ImportIssue[], sections: Section[]) {
    const workbook = xml(files, 'xl/workbook.xml');
    const relations = elements(xml(files, 'xl/_rels/workbook.xml.rels'), 'Relationship');
    const date1904 = ['1', 'true'].includes(elements(workbook, 'workbookPr')[0]?.getAttribute('date1904') ?? '');
    const sharedPath = relations.find(r => r.getAttribute('Type')?.endsWith('/sharedStrings'))?.getAttribute('Target');
    const localPath = (target: string) => target.startsWith('/') ? target.slice(1) : 'xl/' + target;
    const shared = sharedPath ? elements(xml(files, localPath(sharedPath)), 'si').map(text) : [];

    for (const sheet of elements(workbook, 'sheet')) {
        const section = sectionFor(sheet.getAttribute('name') ?? '', sections);
        if (!section) continue;
        const relation = relations.find(r => r.getAttribute('Id') === attr(sheet, 'id'));
        const path = relation?.getAttribute('Target');
        if (!path || relation?.getAttribute('TargetMode') === 'External' || !relation?.getAttribute('Type')?.endsWith('/worksheet')) {
            throw Error('Invalid worksheet reference for ' + section);
        }
        const rows = elements(xml(files, localPath(path)), 'row').map((row, index) => {
            const cells: Cell[] = [];
            for (const cell of Array.from(row.children).filter(n => n.localName === 'c')) {
                const ref = /^([A-Z]{1,3})[1-9][0-9]*$/.exec(cell.getAttribute('r') ?? '');
                const col = ref ? Array.from(ref[1]).reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1 : cells.length;
                if (col >= 16384) throw Error('Invalid Excel column reference.');
                const type = cell.getAttribute('t');
                const cached = child(cell, 'v')?.textContent ?? '';
                const value = type === 's' ? shared[Number(cached)] ?? '' : type === 'inlineStr' ? text(cell) : cached;
                cells[col] = {value: value.trim(), numeric: !type || type === 'n', missingFormulaValue: !!child(cell, 'f') && !value};
            }
            return {number: Number(row.getAttribute('r')) || index + 1, cells};
        });
        parseRows(section, rows, tables, errors, date1904);
    }
}

function wordDocument(files: Record<string, Uint8Array>, tables: ImportTables, errors: ImportIssue[]) {
    const body = elements(xml(files, 'word/document.xml'), 'body')[0];
    if (!body) throw Error('The Word document has no body.');
    let label: Section | undefined;
    for (const element of Array.from(body.children)) {
        if (element.localName === 'p' && text(element).trim()) label = sectionFor(text(element), historicalSections);
        if (element.localName !== 'tbl') continue;
        if (label) {
            const section = label;
            if (elements(element, 'gridSpan').length || elements(element, 'vMerge').length || elements(element, 'tbl').length) {
                errors.push({section, row: 1, field: 'Table', message: 'Use a simple table with one cell per column and no merged or nested cells.'});
            } else {
                const rows = Array.from(element.children).filter(row => row.localName === 'tr').map((row, index) => ({
                    number: index + 1,
                    cells: Array.from(row.children).filter(cell => cell.localName === 'tc').map(cell => ({
                        value: Array.from(cell.children).filter(p => p.localName === 'p').map(text).join(' ').trim(),
                    })),
                }));
                parseRows(section, rows, tables, errors);
            }
        }
        label = undefined;
    }
    if (!Object.keys(tables).length && !errors.length) {
        throw Error('Word imports require labeled tables. Download the Word template and keep each table heading and column label. Free-form text cannot be imported.');
    }
}

export async function readOfficeFile(file: File, branchWorkbook: boolean | "menu" = false) {
    const extension = file.name.toLowerCase().split('.').pop();
    if (extension !== 'xlsx' && extension !== 'docx') throw Error('Choose an .xlsx workbook or a .docx with labeled tables.');
    if (branchWorkbook && extension !== 'xlsx') throw Error('Choose an .xlsx branch workbook.');
    if (file.size > 8_000_000) throw Error('Choose a file smaller than 8 MB.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw Error('Choose a valid, unencrypted Excel or Word file.');
    const tables: ImportTables = {};
    const errors: ImportIssue[] = [];
    const files = readArchive(bytes);
    if (branchWorkbook === 'menu') {
        spreadsheet(files, tables, errors, ['Categories', 'Menu Setup']);
        if (!tables['Menu Setup']?.length && !errors.length) {
            errors.push({section: 'Menu Setup', row: 2, field: 'item_code',
                message: 'Add dishes to Menu Setup. The Menu sheet is for historical sales.'});
        }
        return {tables: {Branch: [], Categories: tables.Categories ?? [], 'Menu Setup': tables['Menu Setup'] ?? [],
            Sections: [], Tables: []} as ImportTables, errors};
    }
    if (extension === 'xlsx') spreadsheet(files, tables, errors, branchWorkbook ? [...setupSections, ...historicalSections] : historicalSections);
    else wordDocument(files, tables, errors);
    const hasHistory = historicalSections.some(section => tables[section]?.length);
    const required = branchWorkbook ? [...setupSections, ...(hasHistory ? historicalSections : [])] : historicalSections;
    for (const section of required) {
        if (section !== 'Daily' && !tables[section] && !errors.some(error => error.section === section)) {
            errors.push({section, row: 1, field: 'Table', message: 'Missing labeled table. Use the downloaded template.'});
        }
    }
    return {tables, errors};
}

const sampleRows: Record<keyof typeof historicalColumns, string[]> = {
    Menu: ['MENU-001', 'Masala dosa', 'Breakfast', 'portion', '100', '5', 'Active'],
    Orders: ['ORDER-001', '2025-01-01', '2025-01-01 09:05', 'Dine-in', 'T01', 'OP-01', 'Closed'],
    Lines: ['LINE-001', 'ORDER-001', 'MENU-001', 'Masala dosa', '2', '100', '200'],
    Bills: ['BILL-001', 'ORDER-001', '2025-01-01', '2025-01-01 09:30', '200', '0', '200', '10', '210', 'Paid'],
    Payments: ['PAY-001', 'BILL-001', '2025-01-01 09:32', 'UPI', '210'],
    Daily: ['2025-01-01', '1', '1', '200', '10', '210', '210'],
};
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const relationship = (id: number, type: string, target: string) => '<Relationship Id="rId' + id +
    '" Type="' + xmlLink + '/' + type + '" Target="' + target + '"/>';
const relationships = (body: string) => '<Relationships xmlns="' + xmlPackage + '">' + body + '</Relationships>';
const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const override = (path: string, kind: string) => '<Override PartName="/' + path + '" ContentType="application/vnd.openxmlformats-officedocument.' + kind + '+xml"/>';

export function officeTemplate(format: 'xlsx' | 'docx', sample: boolean) {
    return officeDocument(format, Object.fromEntries(historicalSections.map(section =>
        [section, sample ? [sampleRows[section]] : [columns[section].map(() => '')]])));
}

export function officeDocument(format: 'xlsx' | 'docx', data: Partial<Record<Section, string[][]>>,
    sections: Section[] = historicalSections) {
    const files: Record<string, string> = {};
    const rowsFor = (section: Section) => [columns[section], ...(data[section] ?? [])];
    let types: string;
    if (format === 'docx') {
        const paragraph = (s: string) => '<w:p><w:r><w:t>' + escape(s) + '</w:t></w:r></w:p>';
        files['_rels/.rels'] = relationships(relationship(1, 'officeDocument', 'word/document.xml'));
        files['word/document.xml'] = '<w:document xmlns:w="' + xmlWord + '"><w:body>' + sections.map(section =>
            paragraph(section) + '<w:tbl><w:tblPr/><w:tblGrid>' + columns[section].map(() => '<w:gridCol w:w="1300"/>').join('') +
            '</w:tblGrid>' + rowsFor(section).map(row => '<w:tr>' +
            row.map(s => '<w:tc>' + paragraph(s) + '</w:tc>').join('') + '</w:tr>').join('') + '</w:tbl>').join('') + '</w:body></w:document>';
        types = override('word/document.xml', 'wordprocessingml.document.main');
    } else {
        files['_rels/.rels'] = relationships(relationship(1, 'officeDocument', 'xl/workbook.xml'));
        files['xl/workbook.xml'] = '<workbook xmlns="' + xmlMain + '" xmlns:r="' + xmlLink + '"><sheets>' +
            sections.map((section, index) => '<sheet name="' + section + '" sheetId="' + (index + 1) + '" r:id="rId' + (index + 1) + '"/>').join('') +
            '</sheets></workbook>';
        files['xl/_rels/workbook.xml.rels'] = relationships(sections.map((_, index) => relationship(index + 1, 'worksheet', 'worksheets/sheet' + (index + 1) + '.xml')).join(''));
        types = override('xl/workbook.xml', 'spreadsheetml.sheet.main');
        sections.forEach((section, index) => {
            const path = 'xl/worksheets/sheet' + (index + 1) + '.xml';
            types += override(path, 'spreadsheetml.worksheet');
            files[path] = '<worksheet xmlns="' + xmlMain + '">' +
                (section === 'Menu Setup' ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
                    '<cols><col min="1" max="1" width="18" customWidth="1"/><col min="2" max="2" width="45" customWidth="1"/><col min="3" max="3" width="28" customWidth="1"/><col min="4" max="6" width="16" customWidth="1"/></cols>' : '') +
                '<sheetData>' + rowsFor(section).map((row, r) =>
                '<row r="' + (r + 1) + '">' + row.map((value, c) => '<c r="' + String.fromCharCode(65 + c) + (r + 1) +
                '" t="inlineStr"><is><t>' + escape(value) + '</t></is></c>').join('') + '</row>').join('') + '</sheetData>' +
                (section === 'Menu Setup' ? '<dataValidations count="2"><dataValidation type="list" showErrorMessage="1" errorTitle="Availability" error="Choose Yes or No." sqref="E2:E2001"><formula1>"Yes,No"</formula1></dataValidation>' +
                    '<dataValidation type="list" allowBlank="1" showErrorMessage="1" error="Choose Veg, Non-Veg or Egg." sqref="F2:F2001"><formula1>"Veg,Non-Veg,Egg"</formula1></dataValidation></dataValidations>' : '') +
                '</worksheet>';
        });
    }
    files['[Content_Types].xml'] = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' + types + '</Types>';
    return zipSync(Object.fromEntries(Object.entries(files).map(([path, content]) => [path, strToU8(declaration + content)])));
}
