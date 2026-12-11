/**
 * 平台差异集中在这里，别散到业务里。
 *
 * macOS：口令在钥匙串（security），DNS 用 dig，空设备 /dev/null。
 * Windows：口令在 DPAPI 凭据文件（PowerShell 读），DNS 用 Resolve-DnsName，空设备 NUL。
 * 两者都用 curl 传文件；找不到 curl 时按系统路径兜底。
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

export const IS_MAC = process.platform === 'darwin'
export const IS_WIN = process.platform === 'win32'
export const PLATFORM_LABEL = IS_MAC ? 'macOS' : IS_WIN ? 'Windows' : process.platform

/** curl 写临时输出的空设备。 */
export const DEV_NULL = IS_WIN ? 'NUL' : '/dev/null'

/** Windows 上读 DPAPI 需要 PowerShell 5.1；没有它就只能走别的口令来源。 */
const WINDOWS_POWERSHELL = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`

const PATH_DIRS = (process.env.PATH ?? '').split(IS_WIN ? ';' : ':').filter(Boolean)
const PATH_EXTS = IS_WIN ? (process.env.PATHEXT ?? '.EXE').split(';').filter(Boolean) : ['']

/** 命令在不在本机：先看系统固定位置，再按 PATH 扫一遍。 */
export function binaryExists(command) {
  if (existsSync(command)) return true
  for (const dir of PATH_DIRS) {
    for (const ext of PATH_EXTS) {
      if (existsSync(`${dir}${IS_WIN ? '\\' : '/'}${command}${ext.toLowerCase()}`)) return true
      if (existsSync(`${dir}${IS_WIN ? '\\' : '/'}${command}${ext.toUpperCase()}`)) return true
    }
  }
  return false
}

/** 会话同步在本平台能不能跑：缺 curl / PowerShell 就直接说清楚。 */
export function syncAvailability() {
  if (!binaryExists(resolveBinary('curl'))) {
    return { available: false, reason: '找不到 curl，无法同步（Windows 10+ 与 macOS 都自带）' }
  }
  if (IS_WIN && !existsSync(WINDOWS_POWERSHELL)) {
    return { available: false, reason: '找不到 Windows PowerShell，读不了 DPAPI 凭据（可改用环境变量 DSH_DAV_PASSWORD）' }
  }
  return { available: true, reason: '' }
}

/** 在 PATH 里找不到时按各平台默认位置兜底。 */
export function resolveBinary(command) {
  if (IS_WIN) {
    const bundled = { curl: `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\curl.exe` }[command]
    if (bundled && existsSync(bundled)) return bundled
    return command
  }
  if (IS_MAC) {
    const bundled = { curl: '/usr/bin/curl', security: '/usr/bin/security', dig: '/usr/bin/dig' }[command]
    if (bundled && existsSync(bundled)) return bundled
    return command
  }
  return command
}

export const powershellBinary = () =>
  IS_WIN ? (existsSync(WINDOWS_POWERSHELL) ? WINDOWS_POWERSHELL : 'powershell.exe') : 'pwsh'

/** 统一跑子进程：可选写 stdin，超时就杀，永不抛。 */
export const run = (command, args, { timeout = 60_000, input } = {}) =>
  new Promise((resolve) => {
    let child
    try {
      child = spawn(command, args, {
        stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        windowsHide: true
      })
    } catch (error) {
      resolve({ code: -1, stdout: '', stderr: String(error) })
      return
    }
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => child.kill(), timeout)
    child.stdout?.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr?.on('data', (chunk) => {
      stderr += chunk
    })
    if (input !== undefined && child.stdin) {
      child.stdin.on('error', () => undefined)
      child.stdin.end(input)
    }
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ code: -1, stdout, stderr: String(error) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? -1, stdout, stderr })
    })
  })

/** 跑一段 PowerShell 脚本，返回 stdout（用 -EncodedCommand 躲开引号转义）。 */
export async function runPowerShell(script, { timeout = 20_000 } = {}) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  const result = await run(powershellBinary(), ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { timeout })
  return { ...result, stdout: result.stdout.replace(/^\uFEFF/, '') }
}

const powerShellString = (value) => `'${String(value).replace(/'/g, "''")}'`

/**
 * 解析域名为 A 记录。系统解析器会间歇性失败，所以自己问 DNS；
 * 拿不到就返回 null，让 curl 用系统解析，不算错误。
 */
export async function resolveHostIp(host) {
  if (IS_MAC) {
    const servers = [[], ['@223.5.5.5'], ['@119.29.29.29'], ['@8.8.8.8']]
    for (const extra of servers) {
      const result = await run(resolveBinary('dig'), ['+short', '+time=2', '+tries=1', ...extra, host], { timeout: 8000 })
      const ip = result.stdout
        .split('\n')
        .map((line) => line.trim())
        .find((line) => /^\d+\.\d+\.\d+\.\d+$/.test(line))
      if (ip) return ip
    }
    return null
  }
  if (IS_WIN) {
    const script = `try { (Resolve-DnsName -Name ${powerShellString(host)} -Type A -DnsOnly -ErrorAction Stop |
      Where-Object { $_.IPAddress } | Select-Object -First 1).IPAddress } catch { }`
    const result = await runPowerShell(script, { timeout: 12_000 })
    return (
      result.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => /^\d+\.\d+\.\d+\.\d+$/.test(line)) ?? null
    )
  }
  return null
}

/**
 * 读 DPAPI 加密的口令文件（仅 Windows）。
 * 文件由 scripts/set-dav-password.ps1 写入，CurrentUser 范围，换用户读不出来。
 */
export async function readDpapiSecret(file) {
  if (!IS_WIN || !existsSync(file)) return ''
  // 口令可能含中文：用 base64 出站，绕开 PowerShell 控制台编码（5.1 默认不是 UTF-8）。
  const script = `Add-Type -AssemblyName System.Security
$bytes = [System.IO.File]::ReadAllBytes(${powerShellString(file)})
$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, 'CurrentUser')
[Console]::Out.Write([Convert]::ToBase64String($plain))`
  const result = await runPowerShell(script, { timeout: 20_000 })
  if (result.code !== 0) return ''
  const encoded = result.stdout.replace(/\s+/g, '')
  if (!encoded) return ''
  return Buffer.from(encoded, 'base64').toString('utf8').replace(/\r?\n$/, '')
}

/** 读明文口令文件（兜底，权限由用户自己保证）。 */
export async function readPlainSecret(file) {
  try {
    return (await readFile(file, 'utf8')).replace(/\r?\n$/, '')
  } catch {
    return ''
  }
}
