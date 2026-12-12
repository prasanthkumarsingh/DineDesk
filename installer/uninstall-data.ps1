param([Parameter(Mandatory)][string]$InstallDir)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

function Assert-RegularPath([string]$Path) {
 for($ancestor=$Path;$ancestor;$ancestor=Split-Path -Parent $ancestor){
  $item=Get-Item -LiteralPath $ancestor -Force
  if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Unexpected Windows link at $ancestor. Contact DineDesk."}
 }
}

function Get-Tree([string]$Path,[string]$Prefix='') {
 foreach($item in Get-ChildItem -LiteralPath $Path -Force){
  if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Unexpected Windows link at $($item.FullName). Contact DineDesk."}
  $relative=$Prefix+$item.Name
  [pscustomobject]@{Path=$item.FullName;Relative=$relative;Directory=$item.PSIsContainer}
  if($item.PSIsContainer){Get-Tree $item.FullName ($relative+'\')}
 }
}

function Get-CloudWarning {
  try {
   $settings=Get-Content -LiteralPath (Join-Path $data 'config.json') -Raw -Encoding UTF8 | ConvertFrom-Json
   $cloudHost=([uri]$settings.POS_SETUP_URL).DnsSafeHost
   if($cloudHost){$null=[Net.Dns]::GetHostAddresses($cloudHost)}
  } catch [Net.Sockets.SocketException] {
   return "Windows cannot resolve the cloud host $cloudHost. Check DNS and the Supabase project."
  } catch {
   # The hub validates missing or malformed configuration before sending.
  }
}

function Get-RemovalPlan {
 try {
  $inspection=Invoke-HubMaintenance 'inspect-removal'
 } catch {
  $reason=$_.Exception.Message
  if((Test-Path -LiteralPath $fence) -or $reason -notmatch '^(There are unsynced restaurant records\.|Close all open (orders|shifts) )'){throw}
  if($reason -like 'There are unsynced*'){
   $warning=Get-CloudWarning
   if($warning){$reason="$warning`r`n$reason"}
  }
  return @{Archive=$true;Reason=$reason}
 }
 $assigned=$inspection.binding
 if($assigned -and !(Test-Path -LiteralPath $fence)){
  $warning=Get-CloudWarning
  if($warning){return @{Archive=$true;Reason="$warning`r`nRestaurant: $($assigned.restaurantName)`r`nBranch: $($assigned.branchName)"}}
 }
 return @{Archive=$false;Binding=$assigned}
}

function Confirm-ArchiveReset([string]$Reason){
 $prompt="$Reason`r`n`r`nClear the active hotel database and saved logins for all users on this PC? The next installation will ask for hotel activation.`r`n`r`nUnsynced records and open work will be available only in the backup and will not sync automatically. The old cloud assignment may need administrator release before activation. Choose No to cancel and keep working."
 return [Windows.Forms.MessageBox]::Show($prompt,'Reset hotel after verified backup?','YesNo','Warning','Button2') -eq 'Yes'
}

function Complete-RemovalPlan($Plan){
 if($Plan.Archive){
  if(!(Confirm-ArchiveReset $Plan.Reason)){return 'Cancel'}
  return 'Archive'
 }
 if($Plan.Binding){
  try {$null=Invoke-HubMaintenance 'release-counter'}
  catch {
   # An interrupted release may have committed. Keep the service for retry.
   if(Test-Path -LiteralPath $fence){throw}
   if(!(Confirm-ArchiveReset $_.Exception.Message)){return 'Cancel'}
   return 'Archive'
  }
 }
 return 'Clear'
}

function Stop-Hub {
 $service.Refresh()
 if($service.Status -ne 'Stopped'){
  Stop-Service -InputObject $service
  $service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(30))
 }
}

function Invoke-HubMaintenance([string]$Mode) {
 Remove-Item -LiteralPath $resultPath,($resultPath+'.tmp') -Force -ErrorAction SilentlyContinue
 if(Test-Path -LiteralPath $resultPath){throw 'Could not clear the previous hub check result.'}
 $output=& sc.exe start DineDeskHub $Mode
 if($LASTEXITCODE -ne 0){throw "Windows could not start the installed hub for the removal checks. $output"}
 try {
  $deadline=[DateTime]::UtcNow.AddSeconds(60)
  while(!(Test-Path -LiteralPath $resultPath)){
   if([DateTime]::UtcNow -ge $deadline){throw 'The installed hub did not finish checking the counter. Retry or contact DineDesk.'}
   Start-Sleep -Milliseconds 200
  }
  $result=Get-Content -LiteralPath $resultPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if(!$result.ok){throw $result.error}
  return $result
 } finally {
  Stop-Hub
  Remove-Item -LiteralPath $resultPath,($resultPath+'.tmp') -Force -ErrorAction SilentlyContinue
 }
}

$data=Join-Path $env:ProgramData 'DineDesk\hub'
$resultPath=Join-Path $data 'counter-removal-result.json'
$fence=Join-Path $data 'counter-release-pending'
$restart=$false
$clearing=$false
try {
 $principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
 if(!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Windows administrator authorization is required to remove local data.'}
 $roots=@()
 foreach($profile in Get-CimInstance Win32_UserProfile | Where-Object { !$_.Special -and $_.LocalPath }){
  $legacy=Join-Path $profile.LocalPath 'AppData\Local\DineDesk\hub\restaurant.db'
  if(Test-Path -LiteralPath $legacy){throw 'An older standalone restaurant database is still on this PC. Contact DineDesk to verify and resolve it before removal.'}
  foreach($name in @('DineDesk POS','dinedesk-pos')){
   $desktop=Join-Path $profile.LocalPath ('AppData\Roaming\'+$name)
   if(Test-Path -LiteralPath $desktop){$roots+=@{Path=$desktop;Name=('desktop-'+$roots.Count)}}
  }
 }
 $plan=@{Archive=$false}
 $service=Get-Service DineDeskHub -ErrorAction SilentlyContinue
 if(Test-Path -LiteralPath $data){
  Assert-RegularPath $data
  $null=Get-Tree $data
  $roots+=@{Path=$data;Name='hub'}
  if(!$service){throw 'The installed hub service is missing. Reinstall DineDesk to verify this counter before retrying removal.'}
  $installed=Get-CimInstance Win32_Service -Filter "Name='DineDeskHub'"
  $expected='"'+(Join-Path $InstallDir 'resources\hub\DineDeskHub.exe')+'"'
  if($installed.PathName -ne $expected){throw 'The Windows hub belongs to a different installation. Run the uninstaller for that installation.'}
  $restart=$service.Status -eq 'Running'
  Stop-Hub
  $plan=Get-RemovalPlan
 } elseif($service){
  throw 'The restaurant data folder is missing. Contact DineDesk to verify the counter assignment.'
 }
 if(!$plan.Archive){
  $binding=$plan.Binding
  $scope=if($binding){"Restaurant: $($binding.restaurantName)`r`nBranch: $($binding.branchName)"}else{'Restaurant and branch: This PC has no assigned counter.'}
  $confirmation=[Windows.Forms.MessageBox]::Show("$scope`r`n`r`nRemove this counter's local data after verifying its backup? Cloud records and sales history will be kept.",'Remove local data','OKCancel','Warning','Button2')
  if($confirmation -ne 'OK'){exit 2}
 }
 if($roots.Count){
  $backupBase=Join-Path $env:ProgramData 'DineDesk\UninstallBackups'
  foreach($root in $roots){
   Assert-RegularPath $root.Path
   foreach($removed in @($root.Path,$InstallDir)){
    $prefix=[IO.Path]::GetFullPath($removed).TrimEnd('\')+'\'
    if(($backupBase+'\').StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)){throw 'The backup folder must be outside all folders being removed.'}
   }
  }
  $null=New-Item -ItemType Directory -Path $backupBase -Force
  Assert-RegularPath $backupBase
  $backup=Join-Path $backupBase ((Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+[Guid]::NewGuid().ToString('N'))
  $acl=New-Object Security.AccessControl.DirectorySecurity
  $acl.SetAccessRuleProtection($true,$false)
  foreach($sid in @('S-1-5-18','S-1-5-32-544')){
   $identity=[Security.Principal.SecurityIdentifier]::new($sid)
   $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
  }
  $null=[IO.Directory]::CreateDirectory($backup,$acl)
  $manifest=@()
  foreach($root in $roots){
   $target=Join-Path $backup $root.Name
   $null=New-Item -ItemType Directory -Path $target
   $entries=@(Get-Tree $root.Path)
   foreach($entry in $entries){
    $copy=Join-Path $target $entry.Relative
    if($entry.Directory){$null=New-Item -ItemType Directory -Path $copy}
    else{
     $inputFile=[IO.File]::OpenRead($entry.Path)
     try{
      $outputFile=[IO.File]::Open($copy,'CreateNew','Write','None')
      try{$inputFile.CopyTo($outputFile);$outputFile.Flush($true)}finally{$outputFile.Dispose()}
     }finally{$inputFile.Dispose()}
    }
   }
   foreach($entry in $entries | Where-Object { !$_.Directory }){
    $hash=(Get-FileHash -LiteralPath $entry.Path).Hash
    if($hash -ne (Get-FileHash -LiteralPath (Join-Path $target $entry.Relative)).Hash){
     throw "Backup verification failed for $($entry.Relative)."
    }
    $manifest+=@{Source=$entry.Path;Backup=(Join-Path $root.Name $entry.Relative);SHA256=$hash}
   }
   $after=@(Get-Tree $root.Path)
   if($after.Count -ne $entries.Count -or ($after.Count -and (Compare-Object $entries $after -Property Relative,Directory))){
    throw 'Local data changed during backup verification.'
   }
  }
  ConvertTo-Json -InputObject $manifest | Set-Content -LiteralPath (Join-Path $backup 'backup-manifest.json') -Encoding UTF8
  $decision=Complete-RemovalPlan $plan
  if($decision -eq 'Cancel'){exit 2}
  $notice=''
  if($decision -eq 'Archive'){
   $notice="Cloud release was not confirmed. Contact your administrator to reconcile unsynced records and the old counter before reactivation."
   Set-Content -LiteralPath (Join-Path $backup 'RECOVERY-REQUIRED.txt') -Value $notice -Encoding UTF8
  }elseif($decision -ne 'Clear'){throw 'Unexpected removal decision.'}
  $clearing=$true
  foreach($root in $roots){
   Assert-RegularPath $root.Path
   $null=Get-Tree $root.Path
   Remove-Item -LiteralPath $root.Path -Force -Recurse
   if(Test-Path -LiteralPath $root.Path){throw "Could not clear $($root.Path)."}
  }
  $null=[Windows.Forms.MessageBox]::Show("Local data removed. Reinstall to activate a hotel.`r`n$notice`r`nVerified backup:`r`n$backup",'DineDesk POS Uninstall','OK','Information')
 }
 exit 0
} catch {
 $message=$_.Exception.Message
 if($clearing){$message+="`r`n`r`nCleanup could not finish. A verified backup is available at $backup."}
 elseif(Test-Path -LiteralPath $fence){$message+="`r`n`r`nLocal data is intact. The counter is paused until cloud release can be confirmed."}
 else{$message+="`r`n`r`nLocal restaurant data is intact."}
 $null=[Windows.Forms.MessageBox]::Show($message,'DineDesk POS Uninstall','OK','Error')
 exit 1
} finally {
 if($restart -and !$clearing -and !(Test-Path -LiteralPath $fence)){
  Start-Service -InputObject $service -ErrorAction SilentlyContinue
 }
}
