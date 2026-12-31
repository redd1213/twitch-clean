# Met a jour Twitch Clean en silence depuis la derniere Release GitHub.
# Lance au demarrage par la tache planifiee "TwitchCleanUpdate" (toutes les heures).
# Ne fait rien si la version installee est deja la derniere.
$ErrorActionPreference = 'Stop'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}
$url = 'https://github.com/redd1213/twitch-clean/releases/latest/download/twitch-clean.zip'
$dest = Join-Path $env:LOCALAPPDATA 'TwitchClean'
$log = Join-Path $dest 'update.log'
$tmp = Join-Path $env:TEMP ('twitch-clean-upd-' + [guid]::NewGuid().ToString('N'))
try {
  New-Item -ItemType Directory -Path $tmp -Force | Out-Null
  $zip = Join-Path $tmp 'twitch-clean.zip'
  Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip
  $new = Join-Path $tmp 'new'
  Expand-Archive -Path $zip -DestinationPath $new -Force
  $newManifest = Get-Content (Join-Path $new 'manifest.json') -Raw | ConvertFrom-Json
  $curPath = Join-Path $dest 'manifest.json'
  if (Test-Path $curPath) {
    $cur = Get-Content $curPath -Raw | ConvertFrom-Json
    if ($cur.version -eq $newManifest.version) { exit 0 }
  }
  New-Item -ItemType Directory -Path $dest -Force | Out-Null
  foreach ($item in @('manifest.json', 'src', 'rules', 'icons', 'INSTALL.txt')) {
    $s = Join-Path $new $item
    $d = Join-Path $dest $item
    if (Test-Path $s) {
      if ((Get-Item $s).PSIsContainer) {
        if (Test-Path $d) { Remove-Item $d -Recurse -Force }
        Copy-Item $s $d -Recurse -Force
      } else {
        Copy-Item $s $d -Force
      }
    }
  }
  Add-Content -Path $log -Encoding UTF8 -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' : maj vers ' + $newManifest.version)
} catch {
  try { Add-Content -Path $log -Encoding UTF8 -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' : echec ' + $_.Exception.Message) } catch {}
  exit 1
} finally {
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}
