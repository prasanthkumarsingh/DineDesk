param([string]$OutputPath=(Join-Path ([Environment]::GetFolderPath('Desktop')) 'DineDesk-startup-diagnostics.txt'))
# Read-only collection. Never starts/stops a service, edits ACLs, reads the database,
# admin-token, configuration contents, certificates, keys or staff credentials.
$ErrorActionPreference='Continue'
$lines=New-Object 'System.Collections.Generic.List[string]'
function Add([string]$Text){$lines.Add($Text)}
Add ('DineDesk startup diagnostic / '+[DateTime]::UtcNow.ToString('o'))
Add ('Windows '+[Environment]::OSVersion.VersionString+'; PowerShell bits '+([IntPtr]::Size*8))
try{
 $svc=Get-CimInstance Win32_Service -Filter "Name='DineDeskHub'" -ErrorAction Stop
 if($svc){Add ($svc | Select-Object State,StartName,ExitCode,ServiceSpecificExitCode,PathName | Format-List | Out-String)}else{Add 'DineDeskHub service not registered'}
}catch{Add ('Service query: '+$_.Exception.Message)}
try{
 $events=Get-WinEvent -FilterHashtable @{LogName='System';ProviderName='Service Control Manager';StartTime=(Get-Date).AddDays(-2)} -MaxEvents 300 -ErrorAction Stop | Where-Object {$_.Message -match 'DineDesk'} | Select-Object -First 12
 foreach($event in $events){Add ($event.TimeCreated.ToString('o')+' Event '+$event.Id+' '+$event.Message)}
}catch{Add ('Event query: '+$_.Exception.Message)}
try{
 $health=Invoke-RestMethod 'http://127.0.0.1:4310/health' -TimeoutSec 2 -ErrorAction Stop
 Add ('Hub health: '+($health | Select-Object ok,service,pid,version | ConvertTo-Json -Compress))
}catch{Add ('Hub health unavailable: '+$_.Exception.Message)}
$data=Join-Path $env:ProgramData 'DineDesk\hub'
foreach($name in @('logs\hub.log','logs\service-host.log')){
 $path=Join-Path $data $name
 try{if(Test-Path -LiteralPath $path){$item=Get-Item -LiteralPath $path -ErrorAction Stop;Add ($name+' exists; bytes='+$item.Length+'; modified='+$item.LastWriteTimeUtc.ToString('o'))}else{Add ($name+' absent')}}catch{Add ($name+': '+$_.Exception.Message)}
}
# Log contents deliberately excluded: review/share only relevant error lines separately.
Add 'No database, token, PIN, configuration contents or log contents collected.'
[IO.File]::WriteAllLines($OutputPath,$lines.ToArray())
Write-Output ('Saved read-only diagnostic report: '+$OutputPath)
