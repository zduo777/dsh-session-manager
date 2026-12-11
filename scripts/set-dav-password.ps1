# 写入 WebDAV 口令（Windows）。
#
# 口令用 DPAPI（CurrentUser 范围）加密后存到插件数据目录，插件同步时再解密使用；
# 明文既不进配置文件，也不进命令行参数。换一个 Windows 用户读不出来。
#
# 用法（PowerShell）：
#   powershell -ExecutionPolicy Bypass -File scripts\set-dav-password.ps1 -User <用户> -DavHost <主机>
#   可选：-Out <文件路径>
#   也可以从管道喂：'口令' | powershell -File scripts\set-dav-password.ps1
#
# 只写口令；插件按「自定义命令 > 环境变量 DSH_DAV_PASSWORD > passwordFile > 平台默认」的顺序取。

param(
  [string]$User = '',
  [string]$DavHost = '',
  [string]$Out = (Join-Path $env:USERPROFILE '.dsh\qingchen-session-manager\dav-password.dpapi')
)

$ErrorActionPreference = 'Stop'

if (-not $User -or -not $DavHost) {
  throw '用法：powershell -File scripts\set-dav-password.ps1 -User <用户> -DavHost <主机>'
}

if ($PSVersionTable.PSEdition -eq 'Core') {
  try { Add-Type -AssemblyName System.Security.Cryptography.ProtectedData -ErrorAction Stop } catch { }
} else {
  Add-Type -AssemblyName System.Security
}

$target = [IO.Path]::GetFullPath($Out)
$directory = Split-Path -Parent $target
if (-not (Test-Path $directory)) { New-Item -ItemType Directory -Force -Path $directory | Out-Null }

$plain = $null
$pointer = [IntPtr]::Zero
if ([Console]::IsInputRedirected) {
  $plain = [Console]::In.ReadLine()
} else {
  $secure = Read-Host -Prompt "WebDAV 口令（$User@$DavHost，输入不回显）" -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
}

try {
  if ([string]::IsNullOrEmpty($plain)) { throw '口令为空，什么都没写。' }
  $bytes = [Text.Encoding]::UTF8.GetBytes($plain)
  $sealed = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, 'CurrentUser')
  [IO.File]::WriteAllBytes($target, $sealed)
  $bytes = $null
  Write-Host "已写入：$target"
  Write-Host '插件下次同步会读这个文件；想换口令就再跑一次本脚本。'
} finally {
  if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
  $plain = $null
}
