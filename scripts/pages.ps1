param(
    [ValidateSet('admin','owner')][string]$Portal,
    [string]$Project,
    [switch]$Publish
)
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $manifest = 'apps/company-admin/dist/pages-sha256.json'
    function Get-PortalFiles([string]$Name) {
        $root = (Resolve-Path "apps/company-admin/dist/$Name").Path
        foreach ($required in 'index.html','_headers') {
            if (!(Test-Path -LiteralPath "$root/$required")) { throw "Missing $required" }
        }
        Get-ChildItem -LiteralPath $root -Recurse -Force -File | Sort-Object FullName | ForEach-Object {
            $relative = $_.FullName.Substring($root.Length+1).Replace('\','/')
            if ($relative -notmatch '^(index\.html|_headers|(?:apple-touch-icon|dinedesk)\.png|assets/[\w.-]+\.(js|css)|workbooks/DineDesk_Branch_(Template|Six_Months)\.xlsx)$') {
                throw "Unexpected upload file $relative"
            }
            "$Name/$relative $((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash)"
        }
    }
    if ($Publish) {
        if (!$Portal -or $Project -notmatch '^[a-z0-9][a-z0-9-]*$') { throw 'Supply -Portal and -Project' }
        $expected = Get-Content $manifest -Raw | ConvertFrom-Json
        if (Compare-Object $expected.$Portal @(Get-PortalFiles $Portal)) { throw 'Build differs from manifest' }
        pnpm.cmd dlx wrangler@4 pages deploy "apps/company-admin/dist/$Portal" --project-name $Project --branch main
        if ($LASTEXITCODE) { throw 'Pages upload failed' }
    } else {
        foreach ($name in 'admin','owner') {
            pnpm.cmd -C apps/company-admin "pages:$name"
            if ($LASTEXITCODE) { throw "Build failed for $name" }
        }
        @{admin=@(Get-PortalFiles admin);owner=@(Get-PortalFiles owner)} | ConvertTo-Json | Set-Content $manifest -Encoding ascii
        Write-Output "Built both portals locally. Review $manifest before publishing."
    }
} finally { Pop-Location }
