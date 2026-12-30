@echo off
setlocal
title Twitch Clean - installation / mise a jour

powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = 'Stop'; [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; $url = 'https://github.com/redd1213/twitch-clean/releases/latest/download/twitch-clean.zip'; $dest = Join-Path $env:LOCALAPPDATA 'TwitchClean'; $isNew = -not (Test-Path (Join-Path $dest 'manifest.json')); $tmp = Join-Path $env:TEMP ('twitch-clean-' + [guid]::NewGuid().ToString('N')); try { New-Item -ItemType Directory -Path $tmp -Force | Out-Null; $zip = Join-Path $tmp 'twitch-clean.zip'; Write-Host ''; Write-Host 'Telechargement de la derniere version de Twitch Clean...'; Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip; $new = Join-Path $tmp 'new'; Expand-Archive -Path $zip -DestinationPath $new -Force; New-Item -ItemType Directory -Path $dest -Force | Out-Null; foreach ($item in @('manifest.json','src','rules','icons','INSTALL.txt')) { $srcItem = Join-Path $new $item; $dstItem = Join-Path $dest $item; if (Test-Path $srcItem) { if ((Get-Item $srcItem).PSIsContainer) { if (Test-Path $dstItem) { Remove-Item $dstItem -Recurse -Force }; Copy-Item $srcItem $dstItem -Recurse -Force } else { Copy-Item $srcItem $dstItem -Force } } }; Write-Host ''; if ($isNew) { Write-Host 'Installation terminee.'; Write-Host '1. Ouvre brave://extensions (ou chrome://extensions / edge://extensions).'; Write-Host '2. Active le Mode developpeur.'; Write-Host '3. Clique Charger l extension non empaquetee et choisis ce dossier :'; Write-Host ('   ' + $dest); Write-Host '4. Pour les mises a jour, double-clique simplement sur Twitch-Clean.bat.'; Start-Process explorer.exe $dest } else { Write-Host 'Mise a jour terminee. L extension se recharge seule a la prochaine page Twitch.'; Write-Host 'Si besoin : brave://extensions puis Actualiser sur Twitch Clean.' } } catch { Write-Host ''; Write-Host ('Echec : ' + $_.Exception.Message); exit 1 } finally { if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue } }"

if errorlevel 1 (
  echo.
  echo La mise a jour a echoue. Verifie ta connexion Internet puis reessaie.
)
echo.
pause
endlocal
