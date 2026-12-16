import {strToU8,zipSync} from 'fflate';
const esc=(s:string)=>s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export function workbook(sheets:{name:string;rows:(string|number)[][]}[]){
 const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
 const main='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
 const type='application/vnd.openxmlformats-officedocument.spreadsheetml.';
 const relationships=(entries:string)=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+entries+'</Relationships>';
 const files:Record<string,Uint8Array>={};
 const put=(path:string,data:string)=>files[path]=strToU8('<?xml version="1.0" encoding="UTF-8"?>'+data);
 put('_rels/.rels',relationships('<Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/>'));
 put('xl/workbook.xml','<workbook xmlns="'+main+'" xmlns:r="'+rel+'"><sheets>'+sheets.map((s,i)=>'<sheet name="'+esc(s.name.slice(0,31)).replaceAll('"','&quot;')+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>');
 put('xl/_rels/workbook.xml.rels',relationships(sheets.map((_,i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/worksheet" Target="worksheets/sheet'+(i+1)+'.xml"/>').join('')));
 put('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="'+type+'sheet.main+xml"/>'+sheets.map((_,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="'+type+'worksheet+xml"/>').join('')+'</Types>');
 sheets.forEach((s,n)=>put('xl/worksheets/sheet'+(n+1)+'.xml','<worksheet xmlns="'+main+'"><cols><col min="1" max="40" width="23" customWidth="1"/></cols><sheetData>'+s.rows.map((r,i)=>'<row r="'+(i+1)+'">'+r.map(v=>typeof v==='number'?'<c><v>'+v+'</v></c>':'<c t="inlineStr"><is><t>'+esc(v)+'</t></is></c>').join('')+'</row>').join('')+'</sheetData></worksheet>'));
 return new Uint8Array(zipSync(files));
}
