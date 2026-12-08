param([Parameter(Mandatory=$true)][string]$PathsFile)
$ErrorActionPreference='Stop'
$result=@(foreach($path in (Get-Content -LiteralPath $PathsFile -Raw | ConvertFrom-Json)){
 $version=[Diagnostics.FileVersionInfo]::GetVersionInfo($path)
 $signature=Get-AuthenticodeSignature -LiteralPath $path
 $assemblyVersion=$null;$references=@()
 if([IO.Path]::GetFileName($path) -eq 'DineDeskHub.exe'){
  # Reflection-only metadata context: cannot execute assembly methods/initializers.
  $assembly=[Reflection.Assembly]::ReflectionOnlyLoad([IO.File]::ReadAllBytes($path))
  $assemblyVersion=[string]$assembly.GetName().Version
  $references=@($assembly.GetReferencedAssemblies() | ForEach-Object {$_.FullName})
 }
 [pscustomobject]@{path=$path;fileVersion=$version.FileVersion;productVersion=$version.ProductVersion;originalFilename=$version.OriginalFilename;signatureStatus=[string]$signature.Status;signatureMessage=$signature.StatusMessage;signerSubject=$signature.SignerCertificate.Subject;signerThumbprint=$signature.SignerCertificate.Thumbprint;assemblyVersion=$assemblyVersion;assemblyReferences=$references}
})
ConvertTo-Json -InputObject $result -Depth 4
