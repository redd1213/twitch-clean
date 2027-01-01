# Met a jour Twitch Clean en silence depuis la derniere Release GitHub.
# Lance au demarrage par la tache planifiee "TwitchCleanUpdate" (toutes les heures).
# Ne fait rien si la version installee est deja la derniere.
$ErrorActionPreference = 'Stop'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}
$api = 'https://api.github.com/repos/redd1213/twitch-clean/releases/latest'
$dest = Join-Path $env:LOCALAPPDATA 'TwitchClean'
$log = Join-Path $dest 'update.log'
$tmp = Join-Path $env:TEMP ('twitch-clean-upd-' + [guid]::NewGuid().ToString('N'))
try {
  New-Item -ItemType Directory -Path $tmp -Force | Out-Null
  $rel = Invoke-RestMethod -Uri $api -Headers @{ 'User-Agent' = 'TwitchClean-Updater'; 'Accept' = 'application/vnd.github+json' }
  $asset = @($rel.assets) | Where-Object { $_.name -eq 'twitch-clean.zip' } | Select-Object -First 1
  if (-not $asset) { throw 'Release sans twitch-clean.zip' }
  $tagVersion = ([string]$rel.tag_name -replace '^v', '').Trim()
  $expected = ''
  if ($asset.digest -and $asset.digest -match '^sha256:([0-9a-fA-F]{64})$') { $expected = $Matches[1].ToLower() }
  if (-not $expected) { throw 'Empreinte SHA-256 absente de la Release' }
  $zip = Join-Path $tmp 'twitch-clean.zip'
  Invoke-WebRequest -UseBasicParsing -Uri $asset.browser_download_url -OutFile $zip
  $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash.ToLower()
  if ($actual -ne $expected) { throw 'Empreinte SHA-256 du ZIP incorrecte' }
  $new = Join-Path $tmp 'new'
  Expand-Archive -Path $zip -DestinationPath $new -Force
  $newManifest = Get-Content (Join-Path $new 'manifest.json') -Raw | ConvertFrom-Json
  if ($tagVersion -and ([string]$newManifest.version) -ne $tagVersion) { throw 'Version du ZIP differente de la Release' }
  $curPath = Join-Path $dest 'manifest.json'
  if (Test-Path $curPath) {
    $cur = Get-Content $curPath -Raw | ConvertFrom-Json
    if ($cur.version -eq $newManifest.version) { exit 0 }
  }
  New-Item -ItemType Directory -Path $dest -Force | Out-Null
  # manifest.json en dernier : jamais de melange ancien/nouveau si interruption.
  foreach ($item in @('src', 'rules', 'icons', 'INSTALL.txt', 'Twitch-Clean-Update.ps1', 'manifest.json')) {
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
