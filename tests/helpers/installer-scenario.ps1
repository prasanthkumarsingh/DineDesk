param([string]$Source,[string]$Root,[ValidateSet('fresh','upgrade','restricted-config','remove','create-failed','start-failed','wrong-hub','bad-config','no-operator','port-busy')][string]$Scenario)
$ErrorActionPreference='Stop'
# Full orchestration test double: every OS-changing command is intercepted.
# Only fixture files under Root are touched. This is NOT an SCM installation test.
$env:ProgramData=Join-Path $Root 'ProgramData'
$fixtureInstall=Join-Path $Root 'Installed App'
$data=Join-Path $env:ProgramData 'DineDesk\hub'
$null=[IO.Directory]::CreateDirectory((Join-Path $fixtureInstall 'resources\hub'))
$null=[IO.Directory]::CreateDirectory((Join-Path $data 'backups'))
$null=[IO.Directory]::CreateDirectory((Join-Path $data 'waiter-https'))
[IO.File]::WriteAllText((Join-Path $fixtureInstall 'resources\hub\printing-build.json'),'{"version":"test-version"}')
[IO.File]::WriteAllText((Join-Path $data 'restaurant.db'),'DATABASE SENTINEL')
[IO.File]::WriteAllText((Join-Path $data 'backups\saved.db'),'BACKUP SENTINEL')
[IO.File]::WriteAllText((Join-Path $data 'waiter-https\local-hub.key'),'PRIVATE KEY SENTINEL')
[IO.File]::WriteAllText((Join-Path $data 'admin-token'),'fixture-token')
[IO.File]::WriteAllText((Join-Path $data 'config.json'),$(switch($Scenario){
 'bad-config' {'{"HUB_PAIRING_PORT":"4310"}'}
 'restricted-config' {'{"HUB_PAIRING_PORT":"4312"}'}
 default {'{"HUB_PAIRING_PORT":"4311"}'}
}))
$script:fixture=@{events=New-Object 'System.Collections.Generic.List[string]';exists=$Scenario -in @('upgrade','restricted-config','remove','bad-config','no-operator');group=$false;state='Stopped';processId=[uint32]120;identity='NT AUTHORITY\LocalService';arguments=@{};configReadable=$Scenario -ne 'restricted-config';configOwned=$false}
function Record([string]$Event){$script:fixture.events.Add($Event)}
function Import-Module {param($Name,$ErrorAction)}
function Get-CimClass {
 $parameters=@{}
 foreach($name in @('Name','DisplayName','PathName','StartMode','StartName','StartPassword')){$parameters[$name]=@{CimType='String'}}
 $parameters.ServiceType=@{CimType='UInt8'};$parameters.ErrorControl=@{CimType='UInt8'};$parameters.DesktopInteract=@{CimType='Boolean'}
 return @{CimClassMethods=@{Create=@{Parameters=$parameters};Change=@{Parameters=$parameters}}}
}
function Get-Service {param($Name,$ErrorAction)
 if(!$script:fixture.exists){return}
 $value=[pscustomobject]@{Status='Running'}
 $value | Add-Member -MemberType ScriptMethod -Name WaitForStatus -Value {param($status,$timeout) Record 'wait-stopped'}
 return $value
}
function Stop-Service {param($Name,[switch]$Force) Record 'stop';$script:fixture.state='Stopped'}
function Get-CimInstance {param($ClassName,$Filter)
 switch($ClassName){
  'Win32_ComputerSystem' {return @{UserName=$(if($Scenario -eq 'no-operator'){''}else{[Security.Principal.WindowsIdentity]::GetCurrent().Name})}}
  'Win32_UserProfile' {return @{SID=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;LocalPath=(Join-Path $Root 'Operator Profile')}}
  'Win32_Service' {return @{State=$script:fixture.state;ProcessId=$script:fixture.processId;StartName=$script:fixture.identity}}
  'Win32_Process' {return @{ParentProcessId=$(if($Scenario -eq 'wrong-hub'){[uint32]999}else{$script:fixture.processId})}}
  default {throw "Unexpected fixture CIM query: $ClassName"}
 }
}
function Get-LocalGroup {param($Name,$ErrorAction) if($script:fixture.group){return @{Name=$Name}}}
function New-LocalGroup {param($Name,$Description) Record 'create-group';$script:fixture.group=$true}
function Get-LocalGroupMember {param($Name)}
function Add-LocalGroupMember {param($Group,$Member) Record 'add-operator'}
function Get-Content {param($Path,$LiteralPath,[switch]$Raw)
 if($LiteralPath -and !$script:fixture.configReadable){throw [System.UnauthorizedAccessException]::new('Fixture cannot read config.json')}
 if($LiteralPath){Microsoft.PowerShell.Management\Get-Content -LiteralPath $LiteralPath -Raw:$Raw}
 else{Microsoft.PowerShell.Management\Get-Content -Path $Path -Raw:$Raw}
}
function icacls.exe {
 if($args[0] -like '*\config.json' -and $args[1] -eq '/grant:r'){
  Record 'grant-config'
  if(!$script:fixture.configOwned){$global:LASTEXITCODE=5;return}
  $script:fixture.configReadable=$true
 }elseif($args[1] -eq '/reset'){
  Record ('inherit '+(Split-Path -Leaf $args[0]))
 }else{Record 'acl'}
 $global:LASTEXITCODE=0
}
function takeown.exe {Record 'own-config';$script:fixture.configOwned=$true;$global:LASTEXITCODE=0}
function sc.exe {Record ('sc '+($args -join ' '));$global:LASTEXITCODE=0}
function Remove-NetFirewallRule {param($Name,$ErrorAction) Record 'remove-firewall'}
function New-NetFirewallRule {param($Name,$DisplayName,$Direction,$Action,$Profile,$Protocol,$LocalPort,$RemoteAddress,$Program)
 $expectedPort=if($Scenario -eq 'restricted-config'){4312}else{4311}
 if($Profile -ne 'Private' -or $RemoteAddress -ne 'LocalSubnet' -or $LocalPort -ne $expectedPort){throw 'Unexpected firewall rule'}
 Record 'create-firewall'
}
function Invoke-CimMethod {param([Parameter(ValueFromPipeline=$true)]$InputObject,$ClassName,$MethodName,[hashtable]$Arguments)
 Record ('cim-'+$MethodName);$script:fixture.arguments[$MethodName]=$Arguments
 if($MethodName -eq 'Create'){
  if($Arguments.ServiceType.GetType() -ne [byte] -or $Arguments.ErrorControl.GetType() -ne [byte]){throw 'CIM type mismatch'}
  if($Scenario -eq 'create-failed'){return @{ReturnValue=[uint32]5}}
  $script:fixture.exists=$true
 }else{if($Arguments.ContainsKey('StartName') -or $Arguments.ContainsKey('StartPassword')){throw 'Existing identity changed'}}
 return @{ReturnValue=[uint32]0}
}
function Start-Service {param($Name) Record 'start';if($Scenario -eq 'start-failed'){throw 'Fixture service startup failure'};$script:fixture.state='Running'}
function Start-Sleep {param($Seconds)}
function Invoke-RestMethod {param($Uri,$TimeoutSec,$Headers)
 if($Uri -like '*/health'){Record 'health';return @{ok=$true;service='outlet-hub';version='test-version';pid=[uint32]121}}
 if($Headers.Authorization -ne 'Bearer fixture-token'){throw 'Authentication missing'}
 Record 'authenticated-ready';return @{}
}
function New-Object {param($TypeName,[object[]]$ArgumentList)
 if($TypeName -eq 'System.Net.Sockets.TcpListener'){
  $listener=[pscustomobject]@{}
  $listener | Add-Member -MemberType ScriptMethod -Name Start -Value {if($Scenario -eq 'port-busy'){throw 'Occupied port'}}
  $listener | Add-Member -MemberType ScriptMethod -Name Stop -Value {}
  return $listener
 }
 return Microsoft.PowerShell.Utility\New-Object -TypeName $TypeName -ArgumentList $ArgumentList
}
$failure=''
try{. $Source -Action $(if($Scenario -eq 'remove'){'Remove'}else{'Install'}) -InstallDir $fixtureInstall}catch{$failure=$_.Exception.Message}
$retained=@{}
foreach($file in @('restaurant.db','backups\saved.db','waiter-https\local-hub.key','admin-token')){$retained[$file]=[IO.File]::ReadAllText((Join-Path $data $file))}
@{scenario=$Scenario;error=$failure;events=@($script:fixture.events.ToArray());arguments=$script:fixture.arguments;identity=$script:fixture.identity;retained=$retained;config=[IO.File]::ReadAllText((Join-Path $data 'config.json'))} | ConvertTo-Json -Depth 8 -Compress
