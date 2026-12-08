param([ValidateSet('Install','Remove')][string]$Action='Install',[string]$InstallDir,[switch]$CheckOnly)
$ErrorActionPreference='Stop'
# Defense in depth for manual launches or older installer hosts. This runs before
# service stop, data-directory creation, ACL changes or any other mutation.
if([Environment]::Is64BitOperatingSystem -and ![Environment]::Is64BitProcess){
 $nativePowerShell=Join-Path $env:WINDIR 'Sysnative\WindowsPowerShell\v1.0\powershell.exe'
 $forward=@('-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',$PSCommandPath,'-Action',$Action,'-InstallDir',$InstallDir)
 if($CheckOnly){$forward+='-CheckOnly'}
 & $nativePowerShell @forward
 exit $LASTEXITCODE
}
$requiredModules=@('Microsoft.PowerShell.LocalAccounts','CimCmdlets','NetSecurity')
foreach($module in $requiredModules){
 try{Import-Module $module -ErrorAction Stop}catch{throw "DineDesk setup requires 64-bit Windows PowerShell 5.1 and module '$module'. No service or restaurant data has been changed. $($_.Exception.Message)"}
}
$requiredCommands=@('Get-LocalGroup','New-LocalGroup','Get-LocalGroupMember','Add-LocalGroupMember','Get-CimInstance','Invoke-CimMethod','Remove-NetFirewallRule','New-NetFirewallRule')
foreach($command in $requiredCommands){$null=Get-Command $command -ErrorAction Stop}
# Build the same typed maps used for invocation, then validate them against the
# live CIM method metadata before stopping services or touching restaurant data.
$servicePath=[string]('"'+(Join-Path $InstallDir 'resources\hub\DineDeskHub.exe')+'"')
$createArguments=@{
 Name=[string]'DineDeskHub';DisplayName=[string]'DineDesk Restaurant Hub'
 PathName=$servicePath;ServiceType=[byte]16;ErrorControl=[byte]1
 StartMode=[string]'Automatic';DesktopInteract=[bool]$false
 StartName=[string]'NT AUTHORITY\LocalService';StartPassword=[string]''
}
# Omit account/password on Change: retain the existing service identity.
$changeArguments=@{PathName=$servicePath;StartMode=[string]'Automatic'}
$serviceClass=Get-CimClass -Namespace 'root/cimv2' -ClassName Win32_Service -ErrorAction Stop
function Test-ServiceArguments([string]$Method,[hashtable]$Arguments){
 $methodMetadata=$serviceClass.CimClassMethods[$Method]
 foreach($name in $Arguments.Keys){
  $parameter=$methodMetadata.Parameters[$name]
  if(!$parameter){throw "Unexpected Win32_Service.$Method parameter: $name"}
  $expected=switch([string]$parameter.CimType){
   'UInt8' {[byte]};'UInt16' {[uint16]};'UInt32' {[uint32]};'UInt64' {[uint64]}
   'Boolean' {[bool]};'String' {[string]};'StringArray' {[string[]]}
   default {throw "Unsupported CIM parameter type: $($parameter.CimType)"}
  }
  if(!$expected.IsInstanceOfType($Arguments[$name])){throw "Win32_Service.$Method $name requires $expected; got $($Arguments[$name].GetType().FullName)"}
  [pscustomobject]@{method=$Method;name=$name;cimType=[string]$parameter.CimType;dotNetType=$Arguments[$name].GetType().FullName}
 }
}
$serviceArgumentTypes=@(Test-ServiceArguments 'Create' $createArguments;Test-ServiceArguments 'Change' $changeArguments)
if($CheckOnly){
 [pscustomobject]@{ok=$true;is64BitProcess=[Environment]::Is64BitProcess;action=$Action;installDir=$InstallDir;commands=$requiredCommands;serviceArgumentTypes=$serviceArgumentTypes} | ConvertTo-Json -Compress
 return
}
function Native([string]$File,[string[]]$Arguments){ & $File @Arguments; if($LASTEXITCODE -ne 0){throw "$File failed ($LASTEXITCODE)"} }
function Merge-HubSetupDefaults($Config,$Defaults){
 $changed=$false
 foreach($name in @('POS_SETUP_URL','POS_SETUP_PUBLISHABLE_KEY')){
  $value=$Defaults.$name
  if($value -isnot [string] -or [string]::IsNullOrWhiteSpace($value)){throw "Packaged hub setup default is missing: $name"}
  $existing=$Config.$name
  if($null -eq $existing -or ($existing -is [string] -and [string]::IsNullOrWhiteSpace($existing))){
   $Config | Add-Member -NotePropertyName $name -NotePropertyValue $value -Force
   $changed=$true
  }
 }
 return $changed
}
function Write-HubConfig([string]$Path,$Config){
 $temporary=Join-Path (Split-Path -Parent $Path) ([IO.Path]::GetRandomFileName())
 try{
  $json=ConvertTo-Json -InputObject $Config -Depth 100
  [IO.File]::WriteAllText($temporary,$json,[Text.UTF8Encoding]::new($false))
  if([IO.File]::Exists($Path)){[IO.File]::Replace($temporary,$Path,[NullString]::Value)}
  else{[IO.File]::Move($temporary,$Path)}
 }finally{
  if([IO.File]::Exists($temporary)){[IO.File]::Delete($temporary)}
 }
}
function Set-HubDataPermissions([string]$Directory){
 $rootItem=Get-Item -LiteralPath $Directory -Force
 if($rootItem.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Unexpected link at $Directory"}
 Native icacls.exe @($Directory,'/grant:r','*S-1-5-18:(OI)(CI)F','*S-1-5-32-544:(OI)(CI)F','*S-1-5-19:(OI)(CI)M','DineDeskOperators:(OI)(CI)RX') | Out-Null
 Native icacls.exe @($Directory,'/inheritance:r') | Out-Null
 Set-HubChildPermissions $Directory
}
function Set-HubChildPermissions([string]$Directory){
 foreach($item in Get-ChildItem -LiteralPath $Directory -Force){
  if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Unexpected link in hub data: $($item.FullName)"}
  $target=$item.FullName
  try{Native icacls.exe @($target,'/reset') 2>&1 | Out-Null}catch{
   Native takeown.exe @('/F',$target,'/A') | Out-Null
   Native icacls.exe @($target,'/reset') | Out-Null
  }
  if($item.PSIsContainer){Set-HubChildPermissions $target}
 }
}
$service=Get-Service DineDeskHub -ErrorAction SilentlyContinue
if($Action -eq 'Install'){
 # An existing developer hub must never be mistaken for the installed service.
 if(!$service){
  $listener=New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback,4310)
  try{$listener.Start()}catch{throw 'Port 4310 is already in use by another hub or application. Leave that hub/data intact and test on the second PC. Setup has not changed restaurant data.'}finally{$listener.Stop()}
 }
 $operator=(Get-CimInstance Win32_ComputerSystem).UserName
 if(!$operator){throw 'An interactive restaurant Windows user must be logged in during installation.'}
 $data=Join-Path $env:ProgramData 'DineDesk\hub'
 $config=Join-Path $data 'config.json'
 $configJson=$null
 $configFile=Get-Item -LiteralPath $config -Force -ErrorAction SilentlyContinue
 if($configFile -and ($configFile.PSIsContainer -or ($configFile.Attributes -band [IO.FileAttributes]::ReparsePoint))){
  throw "Expected a regular hub configuration file at $config."
 }
 try{
  $configJson=Get-Content -LiteralPath $config -Raw -Encoding UTF8
 }catch [System.Management.Automation.ItemNotFoundException]{
  # Fresh installations use the default port.
 }catch [System.UnauthorizedAccessException]{
  $configFile=Get-Item -LiteralPath $config -Force
  if($configFile.PSIsContainer -or ($configFile.Attributes -band [IO.FileAttributes]::ReparsePoint)){
   throw "Expected a regular hub configuration file at $config."
  }
  $adminGrant=@($config,'/grant:r','*S-1-5-32-544:F')
  try{Native icacls.exe $adminGrant | Out-Null}catch{
   Native takeown.exe @('/F',$config,'/A') | Out-Null
   Native icacls.exe $adminGrant | Out-Null
  }
  $configJson=Get-Content -LiteralPath $config -Raw -Encoding UTF8
 }
 $writeConfig=$null -eq $configJson
 $hubConfig=if($writeConfig){[pscustomobject]@{HUB_PAIRING_PORT='4311'}}else{ConvertFrom-Json -InputObject $configJson}
 if($hubConfig -isnot [pscustomobject]){throw 'Expected a JSON object in hub config.json.'}
 $pairPort=4311
 if($null -ne $hubConfig.HUB_PAIRING_PORT){$pairPort=[int]$hubConfig.HUB_PAIRING_PORT}
 if($pairPort -lt 1 -or $pairPort -gt 65535 -or $pairPort -eq 4310){throw 'Invalid configured pairing port. Correct config.json before retrying. The service and restaurant data have not been changed.'}
 $defaultsPath=Join-Path $InstallDir 'resources\hub\dinedesk-dev-setup.json'
 if(Test-Path -LiteralPath $defaultsPath){
  $defaults=Get-Content -LiteralPath $defaultsPath -Raw | ConvertFrom-Json
  if(Merge-HubSetupDefaults $hubConfig $defaults){$writeConfig=$true}
 }
 $expectedVersion=[string](Get-Content (Join-Path $InstallDir 'resources\hub\printing-build.json') -Raw | ConvertFrom-Json).version
 if(!$expectedVersion){throw 'Packaged hub build manifest is missing its version.'}
}
if($service){Stop-Service DineDeskHub -Force; $service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(30))}
if($Action -eq 'Remove'){
 if($service){Native sc.exe @('delete','DineDeskHub')}
 Remove-NetFirewallRule -Name DineDeskWaiter -ErrorAction SilentlyContinue
 return # Restaurant data and operator group deliberately retained.
}
$data=Join-Path $env:ProgramData 'DineDesk\hub'
New-Item -ItemType Directory -Force $data | Out-Null
if(!(Get-LocalGroup DineDeskOperators -ErrorAction SilentlyContinue)){New-LocalGroup DineDeskOperators -Description 'Trusted restaurant POS operators' | Out-Null}
if(!(Get-LocalGroupMember DineDeskOperators | Where-Object Name -eq $operator)){Add-LocalGroupMember DineDeskOperators -Member $operator}
Set-HubDataPermissions $data
$sid=(New-Object System.Security.Principal.NTAccount($operator)).Translate([System.Security.Principal.SecurityIdentifier]).Value
$operatorProfile=(Get-CimInstance Win32_UserProfile | Where-Object SID -eq $sid).LocalPath
$legacy=Join-Path $operatorProfile 'AppData\Local\DineDesk\hub'
if(Test-Path (Join-Path $legacy 'restaurant.db')){
 Native (Join-Path $InstallDir 'resources\hub\node.exe') @((Join-Path $InstallDir 'resources\hub\adopt-hub.cjs'),$legacy,$data)
 # Copied private keys and other files must inherit the hub directory's ACL.
 Set-HubChildPermissions $data
}
if($writeConfig){Write-HubConfig $config $hubConfig}
$exe=Join-Path $InstallDir 'resources\hub\DineDeskHub.exe'
if(!$service){
 $created=Invoke-CimMethod -ClassName Win32_Service -MethodName Create -Arguments $createArguments
 if($created.ReturnValue -ne 0){throw "Service creation failed: $($created.ReturnValue)"}
}else{
 $changed=Get-CimInstance Win32_Service -Filter "Name='DineDeskHub'" | Invoke-CimMethod -MethodName Change -Arguments $changeArguments
 if($changed.ReturnValue -ne 0){throw "Service update failed: $($changed.ReturnValue)"}
}
Native sc.exe @('config','DineDeskHub','start=','delayed-auto')
Native sc.exe @('failure','DineDeskHub','reset=','86400','actions=','restart/5000/restart/15000/restart/60000')
Native sc.exe @('failureflag','DineDeskHub','1')
Remove-NetFirewallRule -Name DineDeskWaiter -ErrorAction SilentlyContinue
New-NetFirewallRule -Name DineDeskWaiter -DisplayName 'DineDesk paired Android HTTPS' -Direction Inbound -Action Allow -Profile Private -Protocol TCP -LocalPort $pairPort -RemoteAddress LocalSubnet -Program (Join-Path $InstallDir 'resources\hub\node.exe') | Out-Null
try{Start-Service DineDeskHub -ErrorAction Stop}catch{
 throw "Windows could not start DineDeskHub. Review $data\logs\service-host.log (launcher), $data\logs\hub.log (runtime), and Event Viewer > Windows Logs > System > Service Control Manager. Run resources\hub\collect-hub-startup.ps1 for a read-only diagnostic report. Restaurant data has been retained. Windows error: $($_.Exception.Message)"
}
$ready=$false
for($i=0;$i -lt 30;$i++){
 try{
  $health=Invoke-RestMethod http://127.0.0.1:4310/health -TimeoutSec 1
  $runningService=Get-CimInstance Win32_Service -Filter "Name='DineDeskHub'"
  $hubProcess=Get-CimInstance Win32_Process -Filter ("ProcessId="+[uint32]$health.pid)
  if($runningService.State -eq 'Running' -and $runningService.ProcessId -gt 0 -and $hubProcess.ParentProcessId -eq $runningService.ProcessId -and $health.service -eq 'outlet-hub' -and $health.ok -and $health.version -eq $expectedVersion){
   $adminToken=(Get-Content (Join-Path $data 'admin-token') -Raw).Trim()
   $null=Invoke-RestMethod http://127.0.0.1:4310/v1/staff/session -Headers @{Authorization=('Bearer '+$adminToken)} -TimeoutSec 1
   $ready=$true;break
  }
 }catch{}
 Start-Sleep -Seconds 1
}
if(!$ready){throw "Hub did not become ready. Review $data\logs\hub.log"}
