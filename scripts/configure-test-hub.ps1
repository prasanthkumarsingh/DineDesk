#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:ProgramData 'DineDesk\hub'
$file = Join-Path $dir 'config.json'
$config = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
if ($config.POS_SETUP_URL -or $config.POS_SETUP_PUBLISHABLE_KEY) { throw 'Existing cloud settings found. No changes made.' }
$token = (Get-Content -LiteralPath (Join-Path $dir 'admin-token') -Raw).Trim()
$state = Invoke-RestMethod 'http://127.0.0.1:4310/v1/activation' -Headers @{Authorization="Bearer $token"} -TimeoutSec 5
if ($state.state -ne 'fresh') { throw 'Only a fresh hub can use this setup.' }
$settings = ConvertFrom-StringData (Get-Content (Join-Path $PSScriptRoot '../apps/company-admin/.env.local') -Raw)
$url = $settings.VITE_SUPABASE_URL
$key = $settings.VITE_SUPABASE_PUBLISHABLE_KEY
if ($url -cne 'https://styacdhkswkbpvjjhkkj.supabase.co' -or $key -cnotmatch '^sb_publishable_[\w-]+$') { throw 'Expected the linked dinedesk-dev project and publishable key.' }
$null = Invoke-RestMethod "$url/auth/v1/health" -Headers @{apikey=$key} -TimeoutSec 10
$config | Add-Member POS_SETUP_URL $url -Force
$config | Add-Member POS_SETUP_PUBLISHABLE_KEY $key -Force
$backup = "$file.$([guid]::NewGuid()).bak"
Copy-Item -LiteralPath $file -Destination $backup
try {
    $config | ConvertTo-Json -Depth 50 | Set-Content -LiteralPath $file -Encoding UTF8
    Restart-Service -Name DineDeskHub
} catch {
    Copy-Item -LiteralPath $backup -Destination $file -Force
    Start-Service -Name DineDeskHub
    throw
}
