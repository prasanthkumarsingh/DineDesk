$ErrorActionPreference='Stop'
# Load only the decision functions. Never invoke service control or cleanup.
$source=Get-Content (Join-Path $PSScriptRoot '..\installer\uninstall-data.ps1') -Raw
$ast=[scriptblock]::Create($source).Ast
foreach($fn in $ast.EndBlock.Statements){
 if($fn -is [Management.Automation.Language.FunctionDefinitionAst] -and $fn.Name -in 'Get-RemovalPlan','Complete-RemovalPlan','Get-CloudWarning'){
  . ([scriptblock]::Create($fn.Extent.Text))
 }
}
function Assert-Equal($Actual,$Expected){
 if($Actual -cne $Expected){throw "Expected $Expected, received $Actual"}
}
function Test-Path {param($LiteralPath) return $paused}
function Get-Content {param($LiteralPath,[switch]$Raw,$Encoding) return '{"POS_SETUP_URL":"https://127.0.0.1"}'}
function Confirm-ArchiveReset {return $approve}
function Invoke-HubMaintenance($Mode){
 if($Mode -eq 'inspect-removal'){
  if($problem){throw $problem}
  return @{binding=$assignment;ok=$true}
 }
 $script:releases++
 if($failRelease){throw 'Release failed'}
}
$approve=$true
$paused=$false
$failRelease=$false
$problem=''
$assignment=$null
$releases=0
$data=$PSScriptRoot
$fence='mock'
Assert-Equal (Complete-RemovalPlan (Get-RemovalPlan)) Clear
Assert-Equal $releases 0
$assignment=@{restaurantName='Example';branchName='Test'}
$approve=$false
$problem='There are unsynced restaurant records. Pending: 3'
Assert-Equal (Complete-RemovalPlan (Get-RemovalPlan)) Cancel
$approve=$true
foreach($problem in 'There are unsynced restaurant records. Pending: 3','Close all open orders before removing local data.','Close all open shifts before removing local data.'){
 Assert-Equal (Complete-RemovalPlan (Get-RemovalPlan)) Archive
}
Assert-Equal $releases 0
$problem='Database integrity failed'
try{Get-RemovalPlan;throw 'Integrity check ignored'}catch{Assert-Equal $_.Exception.Message $problem}
$problem=''
$plan=Get-RemovalPlan
Assert-Equal (Complete-RemovalPlan $plan) Clear
Assert-Equal $releases 1
function Get-CloudWarning {return 'DNS unavailable'}
Assert-Equal (Complete-RemovalPlan (Get-RemovalPlan)) Archive
Assert-Equal $releases 1
$failRelease=$true
$approve=$false
Assert-Equal (Complete-RemovalPlan $plan) Cancel
$approve=$true
Assert-Equal (Complete-RemovalPlan $plan) Archive
$paused=$true
try{Complete-RemovalPlan $plan;throw 'Uncertain release ignored'}catch{Assert-Equal $_.Exception.Message 'Release failed'}
$problem='There are unsynced restaurant records.'
try{Get-RemovalPlan;throw 'Paused counter ignored'}catch{Assert-Equal $_.Exception.Message $problem}
'Removal decision tests passed'