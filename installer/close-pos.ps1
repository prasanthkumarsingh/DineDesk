param([Parameter(Mandatory)][string]$AppPath)
$ErrorActionPreference='Stop'
$path=[IO.Path]::GetFullPath($AppPath)
$name=[IO.Path]::GetFileNameWithoutExtension($path)
$deadline=[Diagnostics.Stopwatch]::StartNew()
do {
 $running=$false
 foreach($process in [Diagnostics.Process]::GetProcessesByName($name)){
  try {
   if($process.HasExited){continue}
   try {$image=$process.MainModule.FileName} catch {
    if($process.HasExited){continue}
    throw
   }
   if($image -ne $path){continue}
   $running=$true
   if($process.MainWindowHandle -ne [IntPtr]::Zero){$null=$process.CloseMainWindow()}
  } finally {$process.Dispose()}
 }
 if(!$running){exit 0}
 Start-Sleep -Milliseconds 250
} while($deadline.Elapsed.TotalSeconds -lt 8)
[Console]::Error.WriteLine('The application is still running.')
exit 1
