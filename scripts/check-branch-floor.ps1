param(
 [string]$HubRuntime=(Join-Path $env:ProgramFiles 'DineDesk POS\resources\hub\node.exe'),
 [string]$Database=(Join-Path $env:ProgramData 'DineDesk\hub\restaurant.db')
)
$ErrorActionPreference='Stop'
if(!(Test-Path -LiteralPath $HubRuntime -PathType Leaf)){throw 'Bundled Node runtime not found. Supply -HubRuntime with the installed node.exe path.'}
if(!(Test-Path -LiteralPath $Database -PathType Leaf)){throw 'Installed hub database was not found.'}
$hub=$null
if($Database -eq (Join-Path $env:ProgramData 'DineDesk\hub\restaurant.db')){
 try{$hub=Invoke-RestMethod 'http://127.0.0.1:4310/health' -TimeoutSec 2}catch{}
}
$script=@'
const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync(process.argv[2],{readOnly:true});
try{
 const has=name=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
 const state=db.prepare(`SELECT json_extract(body,'$.tenantId') AS localRestaurantId,
  json_extract(body,'$.outletId') AS localBranchId,
  json_array_length(body,'$.tables') AS localTableCount,
  EXISTS(SELECT 1 FROM json_each(body,'$.tables') WHERE json_extract(value,'$.id')='T01' OR json_extract(value,'$.name')='T01') AS hasT01
  FROM outlet_state WHERE id=1`).get();
 const rawScope=has('business_sync_meta')?db.prepare("SELECT value FROM business_sync_meta WHERE key='scope'").get()?.value:null;
 const scope=rawScope?JSON.parse(rawScope):{};
 const uuid=value=>typeof value==='string'&&/^[0-9a-f-]{36}$/i.test(value)?value:null;
 const upload=has('floor_upload_status')?db.prepare('SELECT attempted_at,error FROM floor_upload_status WHERE id=1').get():null;
 const applied=has('floor_delivery')?db.prepare('SELECT version FROM floor_delivery WHERE id=1').get():null;
 const failed=has('floor_apply_failure')?db.prepare('SELECT version FROM floor_apply_failure WHERE id=1').get():null;
 const knownError=/^(?:Awaiting a cloud response|Floor upload rejected by cloud, HTTP \d{3}(?: \([A-Z0-9]+\))?|Floor upload could not reach the cloud|Invalid cloud floor response|Cloud floor belongs to a different branch|Unable to apply floor to SQLite|Close or move the open order before archiving this table)$/;
 console.log(JSON.stringify({
  localRestaurantId:uuid(state.localRestaurantId),localBranchId:uuid(state.localBranchId),
  activatedRestaurantId:uuid(scope.restaurantId),activatedBranchId:uuid(scope.branchId),
  localTableCount:state.localTableCount,hasT01:Boolean(state.hasT01),
  localAppliedFloorVersion:applied?.version??(has('floor_delivery')?0:null),
  lastRejectedFloorVersion:failed?.version??null,
  lastFloorUploadAttempt:upload?.attempted_at??null,
  floorUploadError:upload?.error?(knownError.test(upload.error)?upload.error:'Unrecognized error omitted'):null,
  floorUploadEvidence:upload?'Recorded by hub':has('floor_upload_status')?'No upload attempt recorded':'Unavailable. This hub build did not record floor upload attempts or errors.',
 }));
}finally{db.close();}
'@
$result=$script | & $HubRuntime --disable-warning=ExperimentalWarning - $Database
if($LASTEXITCODE){throw 'Read-only SQLite query failed. Check permissions on the hub database.'}
[pscustomobject]@{
 computer=$env:COMPUTERNAME
 hubVersion=$hub.version
 data=($result | ConvertFrom-Json)
} | ConvertTo-Json -Depth 4
