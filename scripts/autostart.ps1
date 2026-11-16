# Cho video-tool (web + worker + TTS) tu chay khi dang nhap Windows, de VCA AI giao lo video ma khong can mo tay.
#   powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1           -> bat tu chay (chay ngay lan dau)
#   powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1 -Remove   -> tat tu chay
# Chay bang tai khoan cua anh (khong can quyen admin). Nhat ky: data\autostart.log
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$Root = Split-Path $PSScriptRoot -Parent
$Name = 'VideoTool-AutoStart'

if ($Remove) {
    Unregister-ScheduledTask -TaskName $Name -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "Da tat tu chay ($Name)."
    exit 0
}

$npm = (Get-Command npm.cmd -ErrorAction Stop).Source
New-Item -ItemType Directory -Force -Path (Join-Path $Root 'data') | Out-Null
$log = Join-Path $Root 'data\autostart.log'
# npm run dev = vite + server + worker + TTS (giong cach anh dang chay tay).
$cmd = "/c cd /d `"$Root`" && `"$npm`" run dev >> `"$log`" 2>&1"
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument $cmd -WorkingDirectory $Root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 2) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $Name -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Write-Host "Da bat tu chay: $Name (moi lan dang nhap Windows). Nhat ky: $log"
Write-Host 'Luu y: MongoDB phai dang chay nhu dich vu Windows; may khong duoc ngu khi dang co lo video (tool tu giu may thuc trong luc chay).'
$running = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*src/worker/main.ts*' }
if ($running) { Write-Host 'video-tool dang chay san - khong khoi dong them.' } else { Start-ScheduledTask -TaskName $Name; Write-Host 'Da khoi dong video-tool.' }
