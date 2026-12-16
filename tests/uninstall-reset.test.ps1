param([switch]$Synced,[string]$HubDirectory)
$ErrorActionPreference='Stop'
# Exercise the production backup and cleanup block using disposable data only.
$source=Get-Content (Join-Path $PSScriptRoot '..\installer\uninstall-data.ps1') -Raw
$ast=[scriptblock]::Create($source).Ast
foreach($fn in $ast.EndBlock.Statements){
 if($fn -is [Management.Automation.Language.FunctionDefinitionAst] -and $fn.Name -in 'Assert-RegularPath','Get-Tree','Complete-RemovalPlan'){
  . ([scriptblock]::Create($fn.Extent.Text))
 }
}
$start=$source.IndexOf(' if($roots.Count){')
$end=$source.IndexOf('  $null=[Windows.Forms.MessageBox]::Show("Local data removed.', $start)
$body=$source.Substring($start,$end-$start)+"`n }"
# Give the test user access to the fixture instead of requiring elevation.
$body=$body.Replace('$env:ProgramData','$fixture').Replace("'S-1-5-18','S-1-5-32-544'",'[Security.Principal.WindowsIdentity]::GetCurrent().User.Value')
$fixture=Join-Path ([IO.Path]::GetTempPath()) ('DineDeskTest-'+[guid]::NewGuid().ToString('N'))
$InstallDir=Join-Path $fixture 'Program'
$roots=@(@{Name='desktop-0';Path=(Join-Path $fixture 'desktop')},@{Name='hub';Path=(Join-Path $fixture 'hub')})
$released=$false
function Invoke-HubMaintenance($Mode){
 if($Mode -ne 'release-counter'){throw 'Unexpected maintenance operation'}
  if(!$Synced){throw 'Release failed'}
 $script:released=$true
 return @{ok=$true;binding=$plan.Binding}
}
$plan=@{Binding=@{branchId=[guid]::NewGuid();restaurantId=[guid]::NewGuid()}}
foreach($root in $roots){
 $null=New-Item -ItemType Directory -Path $root.Path
}
Set-Content -LiteralPath (Join-Path $roots[0].Path 'login') -Value 'old login'
Set-Content -LiteralPath (Join-Path $roots[1].Path 'restaurant.db') -Value 'pending records'
foreach($root in $roots){
 if((Resolve-Path -LiteralPath $root.Path).Path -ne (Join-Path $fixture (Split-Path $root.Path -Leaf))){throw 'Unexpected fixture path'}
}
try{. ([scriptblock]::Create($body))}catch{
 if($Synced -or $_.Exception.Message -ne 'Release failed'){throw}
 foreach($root in $roots){if(!(Test-Path -LiteralPath $root.Path)){throw 'Data lost'}}
 'Failed release retained local data'
 return
}
foreach($root in $roots){if(Test-Path -LiteralPath $root.Path){throw 'Live data survived reset'}}
if((Get-Content -LiteralPath (Join-Path $backup 'hub\restaurant.db')) -ne 'pending records'){throw 'Missing pending records'}
if((Get-Content -LiteralPath (Join-Path $backup 'desktop-0\login')) -ne 'old login'){throw 'Missing login backup'}
if($released -ne [bool]$Synced){throw 'Unexpected release decision'}
if((Test-Path -LiteralPath (Join-Path $backup 'RECOVERY-REQUIRED.txt')) -eq [bool]$Synced){throw 'Incorrect recovery status'}
$entries=Get-Content -LiteralPath (Join-Path $backup 'backup-manifest.json') -Raw | ConvertFrom-Json
if($entries.Count -ne 2){throw 'Invalid manifest'}
foreach($entry in $entries){
 if((Get-FileHash -LiteralPath (Join-Path $backup $entry.Backup)).Hash -ne $entry.SHA256){throw 'Backup hash mismatch'}
}
'Reset fixture passed'

if($HubDirectory){
 # Use a separate data root and port, with no real cloud credentials.
 $env:HUB_DATA_DIR=$roots[1].Path
 $env:HUB_DB_PATH=Join-Path $env:HUB_DATA_DIR 'restaurant.db'
 $env:DINEDESK_INSTALLED='0'
 $env:HUB_HOST='127.0.0.1'
 $env:HUB_PORT='49382'
 $env:HUB_PAIRING_PORT='49383'
 $env:POS_SETUP_URL='http://127.0.0.1:49384'
 $env:POS_SETUP_PUBLISHABLE_KEY='sb_publishable_test'
 $env:HUB_TOKEN=[guid]::NewGuid().ToString('N')
 $node=Join-Path $HubDirectory 'node.exe'
 $bundle=Join-Path $HubDirectory 'hub.cjs'
 $child=Start-Process -FilePath $node -ArgumentList ('"'+$bundle+'"') -WorkingDirectory $fixture -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $fixture 'stderr.log')
 try{
  for($i=0;$i -lt 30;$i++){
   if($child.HasExited){Get-Content (Join-Path $fixture 'stderr.log');throw 'Test hub failed'}
   try{$health=Invoke-RestMethod 'http://127.0.0.1:49382/health' -TimeoutSec 1;break}catch{Start-Sleep -Milliseconds 300}
  }
  if($health.pid -ne $child.Id){throw 'Test hub unavailable'}
  $status=Invoke-RestMethod 'http://127.0.0.1:49382/v1/activation' -Headers @{Authorization="Bearer $env:HUB_TOKEN"}
  if($status.state -ne 'fresh'){throw "Unexpected activation state $($status.state)"}
  "Synced=$Synced. Packaged hub activation state is fresh."
 }finally{if(!$child.HasExited){$child.Kill();$child.WaitForExit()}}
}