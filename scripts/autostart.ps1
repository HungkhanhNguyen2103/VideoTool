# Cai "nguoi gac cong" cua video-tool chay AN moi khi dang nhap Windows (chuong trinh nho, khong dung GPU).
# No giu ket noi voi Phong Video tren VCA AI: co lo video hoac anh bam "Bat video-tool" thi mo video-tool,
# ranh 15 phut thi tu tat (doi so phut: dong GATE_IDLE_MINUTES=30 trong .env).
#   powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1           -> cai + chay ngay
#   powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1 -Remove   -> go (va tat video-tool do no mo)
# Can lam truoc: scripts\vo.ps1 video-link ben AI-Virtual-Office (ghi VCA_URL, VCA_LINK_SECRET vao .env).
# Nhat ky: data\gatekeeper.log (nguoi gac cong), data\video-tool.log (video-tool).
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$Root = Split-Path $PSScriptRoot -Parent
$Name = 'VideoTool-AutoStart'

$existing = Get-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue
if ($existing) { Stop-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue }
if ($Remove) {
    if ($existing) { Unregister-ScheduledTask -TaskName $Name -Confirm:$false }
    Write-Host "Da go $Name. video-tool se khong tu bat nua."
    exit 0
}

$envFile = Join-Path $Root '.env'
if (-not (Test-Path $envFile) -or -not (Select-String -Path $envFile -Pattern '^\s*VCA_LINK_SECRET\s*=\s*\S' -Quiet)) {
    throw 'Chua noi voi VCA: chay "scripts\vo.ps1 video-link" trong thu muc AI-Virtual-Office truoc.'
}
$node = (Get-Command node.exe -ErrorAction Stop).Source
# conhost --headless: chay khong hien cua so (Windows 10 1809+ / 11).
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless `"$node`" `"$Root\scripts\gatekeeper.mjs`"" -WorkingDirectory $Root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $Name -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName $Name
Write-Host "Da cai ${Name}: chay an moi lan dang nhap Windows, dang chay ngay bay gio." -ForegroundColor Green
Write-Host 'Mo Phong Video tren VCA: trang thai phai la "May san sang (video-tool dang tat)".'
Write-Host 'Neu ban dang tu mo "npm run dev" bang tay thi tat cua so do di - tu nay de nguoi gac cong bat/tat.'
