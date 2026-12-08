// Independent CSV reader for assertions; production uses the existing reportCSV writer.
export function csvRecords(text:string){
 const rows:string[][]=[];let row:string[]=[],field='',quoted=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}else if(c===','&&!quoted){row.push(field);field='';}else if((c==='\r'||c==='\n')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);rows.push(row);row=[];field='';}else if(c!=='\uFEFF')field+=c;}
 if(field||row.length){row.push(field);rows.push(row);}const index=rows.findIndex(r=>r.includes('section')&&r.includes('metric'));if(index<0)throw Error('Missing CSV header');const header=rows[index];return rows.slice(index+1).map(r=>Object.fromEntries(header.map((k,n)=>[k,r[n]||''])));
}
