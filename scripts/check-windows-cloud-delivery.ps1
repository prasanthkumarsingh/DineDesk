$ErrorActionPreference = 'Stop'
$hub = Join-Path $env:ProgramData 'DineDesk\hub'
$loopback = 'http://127.0.0.1:4310'
$report = [ordered]@{}
try {
 $report.hubVersion = (Invoke-RestMethod "$loopback/health" -TimeoutSec 4).version
 $token = (Get-Content -LiteralPath (Join-Path $hub 'admin-token') -Raw).Trim()
 $headers = @{Authorization = "Bearer $token"}
 $report.activation = (Invoke-RestMethod "$loopback/v1/activation" -Headers $headers -TimeoutSec 4).state
 $sync = Invoke-RestMethod "$loopback/v1/sync/status" -Headers $headers -TimeoutSec 4
 $report.delivery = $sync | Select-Object confirmed,cloudReachable,pending,invalid,dirty,backfillComplete,lastSuccessfulUpload
} catch {
 $report.localCheck = 'Hub or status unavailable. Dismiss the uninstall dialog and run this from an Administrator PowerShell window on the affected PC.'
}

try {
 $config = Get-Content -LiteralPath (Join-Path $hub 'config.json') -Raw | ConvertFrom-Json
 $project = [uri]$config.POS_SETUP_URL
 $key = [string]$config.POS_SETUP_PUBLISHABLE_KEY
 if(!$project.IsAbsoluteUri -or $project.Scheme -ne 'https' -or $project.UserInfo -or !$key){
  $report.cloudCheck = 'Cloud project or public key is missing or invalid.'
 } else {
  $report.cloudHost = $project.DnsSafeHost
  # A deliberately invalid counter and empty batch probe routing without writing any records.
  $zero = '00000000-0000-0000-0000-000000000000'
  $body = ConvertTo-Json -Compress -InputObject @{
   device_secret = 'invalid-diagnostic-identity'
   restaurant_id = $zero
   branch_id = $zero
   records = @()
   delivery_status = @{}
  }
  $requestHeaders = @{apikey = $key}
  if(!$key.StartsWith('sb_publishable_')){$requestHeaders.Authorization = "Bearer $key"}
  $endpoint = [uri]::new($project,'/rest/v1/rpc/hub_business_exchange')
  try {
   $response = Invoke-WebRequest -Uri $endpoint -Method Post -Headers $requestHeaders -Body $body -ContentType 'application/json' -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 10
   $report.cloudHttp = [int]$response.StatusCode
   $report.cloudCheck = 'Unexpected response for the diagnostic identity.'
  } catch {
   if($_.Exception.Response){
    $report.cloudHttp = [int]$_.Exception.Response.StatusCode
    try {
     $code = ($_.ErrorDetails.Message | ConvertFrom-Json).code
     if($code -match '^(PGRST\d{3}|[A-Z0-9]{5})$'){$report.cloudCode = $code}
    } catch {}
    $report.cloudCheck = switch($report.cloudCode){
     '42501' {'Cloud responded. The diagnostic identity was refused as expected.'}
     'PGRST202' {'The configured cloud project cannot find the business delivery RPC.'}
     'PGRST301' {'The configured cloud key was rejected.'}
     default {'Cloud returned an HTTP error. Use the HTTP status and code to trace it.'}
    }
   } else {
    $report.cloudCheck = 'The cloud request did not get an HTTP response. Check network, DNS, proxy or TLS on this PC.'
   }
  }
 }
} catch {
 $report.cloudCheck = 'Could not read the configured cloud project.'
}
$report | ConvertTo-Json -Depth 4
