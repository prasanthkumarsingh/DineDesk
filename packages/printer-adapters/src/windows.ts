import {execFile} from 'node:child_process';
import {printColumns} from './receipt';
// Executed in the hub's Windows identity, never the interactive cashier identity.
const script=String.raw`
$ErrorActionPreference='Stop'
[Console]::InputEncoding=New-Object System.Text.UTF8Encoding
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding
$r=[Console]::In.ReadToEnd() | ConvertFrom-Json
$identity=[Security.Principal.WindowsIdentity]::GetCurrent().Name
try {
 Add-Type -AssemblyName System.Drawing
 $printers=@(Get-Printer -ErrorAction Stop | ForEach-Object { @{name=$_.Name;status=[string]$_.PrinterStatus;offline=[bool]$_.WorkOffline} })
 if($r.operation -eq 'list') { @{identity=$identity;printers=$printers} | ConvertTo-Json -Depth 5 -Compress; exit }
 $queue=$printers | Where-Object { $_.name -ceq $r.printer } | Select-Object -First 1
 if(!$queue){throw "Queue '$($r.printer)' is not visible to $identity. Install a machine-wide queue and grant this identity Print permission."}
 if($queue.offline -or $queue.status -match 'Offline|Error|NotAvailable|PaperOut|Paused|UserIntervention'){throw "Queue '$($r.printer)' reports $($queue.status). Check power, paper, connection and Windows queue."}
 $doc=New-Object System.Drawing.Printing.PrintDocument
 $doc.PrinterSettings.PrinterName=$r.printer
 $doc.PrinterSettings.Copies=1
 $doc.PrinterSettings.Collate=$false
 if(!$doc.PrinterSettings.IsValid){throw 'Printer is invalid or inaccessible to the hub identity. Check queue permissions.'}
 $doc.PrintController=New-Object System.Drawing.Printing.StandardPrintController
 $doc.DocumentName=$r.title
 $doc.DefaultPageSettings.Margins=New-Object System.Drawing.Printing.Margins(8,8,8,8)
 $font=New-Object System.Drawing.Font('Consolas',9)
 $script:remaining=[string]$r.text
 $doc.add_PrintPage({param($sender,$e)
   $format=New-Object System.Drawing.StringFormat
   $format.Trimming=[System.Drawing.StringTrimming]::None
   $chars=0; $lines=0
   $area=New-Object System.Drawing.SizeF($e.MarginBounds.Width,$e.MarginBounds.Height)
   $pageFont=$font
   try {
     $rowWidth=$e.Graphics.MeasureString(('0' * ${printColumns}),$font).Width
     if($rowWidth -gt $area.Width){
       $size=[single]($font.Size * $area.Width / $rowWidth * 0.97)
       $pageFont=New-Object System.Drawing.Font('Consolas',$size)
     }
     $null=$e.Graphics.MeasureString($script:remaining,$pageFont,$area,$format,[ref]$chars,[ref]$lines)
     if($chars -lt 1){throw 'Printer page size is too small; configure 80mm or 58mm receipt paper in Windows.'}
     $e.Graphics.DrawString($script:remaining.Substring(0,$chars),$pageFont,[System.Drawing.Brushes]::Black,[System.Drawing.RectangleF]$e.MarginBounds,$format)
     $script:remaining=$script:remaining.Substring($chars)
     $e.HasMorePages=$script:remaining.Length -gt 0
   } finally {
     if($pageFont -ne $font){$pageFont.Dispose()}
     $format.Dispose()
   }
 })
} catch { @{status='failed';error=$_.Exception.Message;identity=$identity} | ConvertTo-Json -Compress; exit }
try { $doc.Print(); @{status='submitted';identity=$identity} | ConvertTo-Json -Compress }
catch { @{status='delivery-unknown';error=$_.Exception.Message;identity=$identity} | ConvertTo-Json -Compress }
finally { $doc.Dispose(); $font.Dispose() }
`;
export interface QueueInfo {identity:string;printers:{name:string;status:string;offline:boolean}[];error?:string}
export interface Submission {status:'submitted'|'failed'|'delivery-unknown';error?:string}
export interface WindowsPrinter {list():Promise<QueueInfo>;submit(printer:string,text:string,title:string):Promise<Submission>}
export class WindowsQueues implements WindowsPrinter {
 private run(input:unknown):Promise<any>{
  if(process.platform!=='win32')return Promise.reject(Error('Physical printing requires Windows.'));
  return new Promise((resolve,reject)=>{const child=execFile('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,timeout:45000,maxBuffer:1024*1024},(error,stdout,stderr)=>{if(error)return reject(Error('Windows printer helper failed or timed out: '+stderr+' '+error.message));try{resolve(JSON.parse(stdout.replace(/^\uFEFF/,'')));}catch{reject(Error('Invalid Windows printer helper response: '+stderr));}});child.stdin!.end(JSON.stringify(input));});
 }
 async list():Promise<QueueInfo>{const r=await this.run({operation:'list'});if(r.status==='failed')throw Error(r.error);return r;}
 async submit(printer:string,text:string,title:string):Promise<Submission>{return this.run({operation:'print',printer,text,title});}
}
