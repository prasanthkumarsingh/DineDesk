import {execFile} from 'node:child_process';
import {printColumns} from './receipt';
import type {ReceiptRow} from './layout';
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
 $script:receiptRow=0
 # Kitchen graphics start at the printable origin. Units are hundredths of an inch.
 function Get-KitchenBounds($page,$printable,$clip) {
   $w=[double]$page.Width
   $h=[double]$page.Height
   foreach($box in @($printable,$clip)){
     if($box.Width -gt 0){$w=[Math]::Min($w,[double]$box.Width)}
     if($box.Height -gt 0){$h=[Math]::Min($h,[double]$box.Height)}
   }
   # Cap oversized defaults at 80 mm and leave 3 mm inside each edge.
   $w=[Math]::Min($w,315.0)
   if($w -le 80 -or $h -le 32){throw 'Check kitchen printer paper size in Windows.'}
   return [System.Drawing.RectangleF]::new(12,8,($w-24),($h-16))
 }
 $kitchen=$r.copy -eq 'KITCHEN'
 $doc.OriginAtMargins=[bool]$r.rows -and !$kitchen
 $doc.add_PrintPage({param($sender,$e)
   $bounds=[System.Drawing.RectangleF]$e.MarginBounds
   if($kitchen){
     $bounds=Get-KitchenBounds $e.PageBounds $e.PageSettings.PrintableArea $e.Graphics.VisibleClipBounds
     if($r.rows){$e.Graphics.TranslateTransform($bounds.X,$bounds.Y)}
   }
   if($r.rows){
     $width=$bounds.Width
     $height=$bounds.Height
     $size=[single](10 * [Math]::Min(1,$width / 275))
     $regular=New-Object System.Drawing.Font('Segoe UI',$size)
     $bold=New-Object System.Drawing.Font('Segoe UI',$size,[System.Drawing.FontStyle]::Bold)
     $strike=[System.Drawing.Font]::new('Segoe UI',$size,([System.Drawing.FontStyle]::Bold -bor [System.Drawing.FontStyle]::Strikeout))
     $format=[System.Drawing.StringFormat]::GenericTypographic
     $format.FormatFlags=$format.FormatFlags -bor [System.Drawing.StringFormatFlags]::LineLimit
     $pen=New-Object System.Drawing.Pen([System.Drawing.Color]::Black,1.8)
     try {
       $y=0.0
       $lineHeight=$regular.GetHeight($e.Graphics)
       while($script:receiptRow -lt $r.rows.Count){
         $row=$r.rows[$script:receiptRow]
         $rowHeight=$lineHeight
         if($row.rule){$rowHeight=$lineHeight * 0.88}
         else {
           foreach($cell in $row.cells){
             $fraction=if($cell.width){$cell.width / 100}else{1}
             $cellWidth=$width * $fraction - 4
             $cellFont=if($cell.strike){$strike}elseif($cell.bold){$bold}else{$regular}
             $area=New-Object System.Drawing.SizeF($cellWidth,100000)
             $measured=$e.Graphics.MeasureString([string]$cell.text,$cellFont,$area,$format).Height
             $rowHeight=[Math]::Max($rowHeight,$measured)
           }
         }
         $advance=$rowHeight + $lineHeight * [double]$row.gap
         if($y + $advance -gt $height){
           if($y -eq 0){throw 'Receipt row exceeds the printable page height. Check the Windows paper size.'}
           break
         }
         if($row.rule){
           $lineY=[single]($y + $rowHeight / 2)
           $e.Graphics.DrawLine($pen,[single]2,$lineY,[single]($width-2),$lineY)
         } else {
           $x=0.0
           foreach($cell in $row.cells){
             $fraction=if($cell.width){$cell.width / 100}else{1}
             $cellWidth=$width * $fraction
             $cellFont=if($cell.strike){$strike}elseif($cell.bold){$bold}else{$regular}
             $format.LineAlignment=if($cell.align -eq 'center' -and $row.cells.Count -eq 4){'Center'}else{'Near'}
             $format.Alignment=switch($cell.align){'center'{'Center'} 'right'{'Far'} default{'Near'}}
             $rect=New-Object System.Drawing.RectangleF(($x+2),$y,($cellWidth-4),($rowHeight+0.1))
             $e.Graphics.DrawString([string]$cell.text,$cellFont,[System.Drawing.Brushes]::Black,$rect,$format)
             $x+=$cellWidth
           }
         }
         $y+=$advance
         $script:receiptRow++
       }
       $e.HasMorePages=$script:receiptRow -lt $r.rows.Count
     } finally {
       $pen.Dispose(); $format.Dispose(); $strike.Dispose(); $bold.Dispose(); $regular.Dispose()
     }
     return
   }
   $format=New-Object System.Drawing.StringFormat
   $format.Trimming=[System.Drawing.StringTrimming]::None
   $chars=0; $lines=0
   $area=New-Object System.Drawing.SizeF($bounds.Width,$bounds.Height)
   $pageFont=$font
   try {
     $rowWidth=$e.Graphics.MeasureString(('0' * ${printColumns}),$font).Width
     if($rowWidth -gt $area.Width){
       $size=[single]($font.Size * $area.Width / $rowWidth * 0.97)
       $pageFont=New-Object System.Drawing.Font('Consolas',$size)
     }
     $null=$e.Graphics.MeasureString($script:remaining,$pageFont,$area,$format,[ref]$chars,[ref]$lines)
     if($chars -lt 1){throw 'Printer page size is too small; configure 80mm or 58mm receipt paper in Windows.'}
     $e.Graphics.DrawString($script:remaining.Substring(0,$chars),$pageFont,[System.Drawing.Brushes]::Black,$bounds,$format)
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
export interface WindowsPrinter {list():Promise<QueueInfo>;submit(printer:string,text:string,title:string,rows?:ReceiptRow[],copy?:'KITCHEN'|'COUNTER'):Promise<Submission>}
export class WindowsQueues implements WindowsPrinter {
 private run(input:unknown):Promise<any>{
  if(process.platform!=='win32')return Promise.reject(Error('Physical printing requires Windows.'));
  return new Promise((resolve,reject)=>{const child=execFile('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,timeout:45000,maxBuffer:1024*1024},(error,stdout,stderr)=>{if(error)return reject(Error('Windows printer helper failed or timed out: '+stderr+' '+error.message));try{resolve(JSON.parse(stdout.replace(/^\uFEFF/,'')));}catch{reject(Error('Invalid Windows printer helper response: '+stderr));}});child.stdin!.end(JSON.stringify(input));});
 }
 async list():Promise<QueueInfo>{const r=await this.run({operation:'list'});if(r.status==='failed')throw Error(r.error);return r;}
 async submit(printer:string,text:string,title:string,rows?:ReceiptRow[],copy?:'KITCHEN'|'COUNTER'):Promise<Submission>{return this.run({operation:'print',printer,text,title,rows,copy});}
}
