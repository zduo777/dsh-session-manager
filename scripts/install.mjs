/**
 * 把 dist 里的插件 tarball 装成一个 DSH generation（受支持的升级/安装路径）。
 *
 * 为什么不手改 live 目录：DSH 的 generation 是不可变目录，插件到底跑哪份代码
 * 由 `.generations/desired.json` 决定；profile/package.json 里的
 * dependencies / pnpm.overrides / generationProjection 都是启动时**推导**出来的。
 * 直接覆盖 live 里的代码会让声明版本（0.5.0）和实跑版本（0.5.2）漂移，
 * DSH 一旦重建 generation 就回退。
 *
 * 这里复刻 dsh-desktop-market-installer 的做法（照搬它的规则，不复制它的代码）：
 *   1. 在 `.generations/staging/<uuid>` 建独立 pnpm 工作区
 *   2. `pnpm add file:<tarball>`（node-linker=hoisted）
 *   3. 删掉 generation 里的宿主单例（react / react-dom / @deepseek-ai/*）
 *   4. id = `<name>+<version>+` + sha256(pnpm-lock.yaml) 前 12 位
 *   5. 写 generation.json，rename 进 `.generations/live/<id>`
 *   6. `desired.json` 把该插件的旧 id 换成新 id（别的插件不动）
 *   7. 按 DSH 的推导规则同步 profile/package.json，重启前状态就是自洽的
 *
 * 用法：
 *   node scripts/install.mjs                      # 用 dist/dsh-session-manager.tgz
 *   node scripts/install.mjs --dry-run            # 只看计划，不动任何文件
 *   node scripts/install.mjs --tarball <path>     # 指定安装包（Windows 上常用）
 *   node scripts/install.mjs --rollback <旧 id>   # desired 指回旧 generation
 *
 * 平台：macOS 默认 profile=web，Windows 默认 profile=desktop；
 * harness 位置按平台探测，也可用 --dsh-home 指定。装完需完整重启 Harness。
 */
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, existsSync, openSync, rmSync, statSync, writeSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const PLUGIN_NAME = (() => {
  const i = process.argv.indexOf('--plugin')
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : '@qingchen/dsh-session-manager'
})()
const HOST_SINGLETONS = ['react', 'react-dom', '@deepseek-ai']
const PLAN_VERSION = 1
const LOCK_STALE_MS = 10 * 60 * 1000

const arg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback
}
const flag = (name) => process.argv.includes(`--${name}`)
const say = (line = '') => console.log(line)

/** 默认 harness：桌面版的真实 harness，别用 ~/.dsh（那台机器上通常没有插件）。 */
const defaultDshHome = () => {
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'dsh-desktop', 'harness')
  if (process.platform === 'win32') {
    return join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'dsh-desktop', 'harness')
  }
  return join(homedir(), '.config', 'dsh-desktop', 'harness')
}

const scriptDir = resolve(fileURLToPath(new URL('.', import.meta.url)))
const repoRoot = dirname(scriptDir)
const dshHome = resolve(arg('dsh-home', defaultDshHome()))
const profileName = arg('profile', process.platform === 'win32' ? 'desktop' : 'web')
const profileDir = join(dshHome, 'profiles', profileName)
const registryRoot = join(dshHome, 'profiles', '.generations')
const generationsDir = join(registryRoot, 'live')
const stagingRoot = join(registryRoot, 'staging')
const desiredPath = join(registryRoot, 'desired.json')
const lockPath = join(registryRoot, '.lock')
const dryRun = flag('dry-run')
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)

const fail = (message) => {
  console.error(`\n安装失败：${message}`)
  process.exit(1)
}

const isDirectory = async (path) => {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/** 从 tarball 里读 package/package.json：自己解 gzip + tar，不依赖平台上的 tar 命令。 */
const readTarballManifest = async (tarball) => {
  const raw = gunzipSync(await readFile(tarball))
  let offset = 0
  while (offset + 512 <= raw.length) {
    const header = raw.subarray(offset, offset + 512)
    if (header.every((byte) => byte === 0)) break
    const type = String.fromCharCode(header[156] ?? 0)
    const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/u, '')
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/u, '')
    const size = Number.parseInt(header.subarray(124, 136).toString('utf8').replace(/\0.*$/u, '').trim() || '0', 8)
    const dataStart = offset + 512
    // 'x'/'g' 是 pax 扩展头，内容是元数据，不是文件
    if (type !== 'x' && type !== 'g' && (prefix ? `${prefix}/${name}` : name) === 'package/package.json') {
      return JSON.parse(raw.subarray(dataStart, dataStart + size).toString('utf8'))
    }
    offset = dataStart + Math.ceil(size / 512) * 512
  }
  throw new Error(`tarball 里没有 package/package.json：${tarball}`)
}

const sha256 = async (path) => createHash('sha256').update(await readFile(path)).digest('hex')

const generationId = (pluginName, version, lockfileText) => {
  const safeName = pluginName.replace(/^@/u, '').replace(/[/\\]/gu, '+')
  return `${safeName}+${version}+${createHash('sha256').update(lockfileText).digest('hex').slice(0, 12)}`
}

const readDesired = async () => {
  try {
    const parsed = JSON.parse(await readFile(desiredPath, 'utf8'))
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}

const writeDesired = async (ids) => {
  const temporary = `${desiredPath}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify([...new Set(ids)].sort(), undefined, 2)}\n`, 'utf8')
  await rename(temporary, desiredPath)
}

/** 跨进程锁和 dsh-market 用同一个文件；旧锁（>10 分钟）按已死处理。 */
const acquireLock = () => {
  try {
    const handle = openSync(lockPath, 'wx')
    writeSync(handle, `${process.pid} ${new Date().toISOString()}\n`)
    closeSync(handle)
    return true
  } catch (error) {
    if (error?.code !== 'EEXIST') return false
    try {
      if (Date.now() - statSync(lockPath).mtimeMs > LOCK_STALE_MS) {
        rmSync(lockPath, { force: true })
        return acquireLock()
      }
    } catch {
      // 拿不到锁信息就按失败处理，让用户自己决定
    }
    return false
  }
}

const generationMeta = async (id) => {
  try {
    return JSON.parse(await readFile(join(generationsDir, id, 'generation.json'), 'utf8'))
  } catch {
    return null
  }
}

/** 现有 generation 里属于本插件的 id（desired 之外的也算，回滚用）。 */
const idsForPlugin = async () => {
  const found = []
  for (const entry of await readdir(generationsDir, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue
    const meta = await generationMeta(entry.name)
    if (meta?.pluginName === PLUGIN_NAME) found.push({ id: entry.name, version: meta.version })
  }
  return found
}

const pnpmEntry = async () => {
  const names = process.platform === 'win32' ? ['pnpm.cmd', 'pnpm'] : ['pnpm']
  for (const name of names) {
    const candidate = join(dshHome, '.desktop-bin', name)
    if (existsSync(candidate)) return candidate
  }
  return names[0]
}

/** 宿主单例必须由宿主提供：generation 里自带一份 react 会让 hooks 断掉。 */
const hoistHostSingletons = async (stagingDir, pluginName) => {
  const removed = []
  const roots = [join(stagingDir, 'node_modules'), join(stagingDir, 'node_modules', pluginName, 'node_modules')]
  for (const modules of roots) {
    for (const name of HOST_SINGLETONS) {
      const target = join(modules, name)
      if (!existsSync(target)) continue
      await rm(target, { recursive: true, force: true })
      removed.push(`${name}（${modules.replace(stagingDir, '')}）`)
    }
  }
  return removed
}

const syncProfileManifest = async ({ id, version }) => {
  const manifestPath = join(profileDir, 'package.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const backup = `${manifestPath}.bak-${stamp}`
  await copyFile(manifestPath, backup)

  manifest.dependencies = { ...(manifest.dependencies ?? {}), [PLUGIN_NAME]: version }
  manifest.pnpm = manifest.pnpm ?? {}
  // 相对 profile 目录：profiles/web → ../.generations/live/<id>/node_modules/<name>
  const linkSpec = `link:../.generations/live/${id}/node_modules/${PLUGIN_NAME}`
  manifest.pnpm.overrides = { ...(manifest.pnpm.overrides ?? {}), [PLUGIN_NAME]: linkSpec }

  manifest.dsh = manifest.dsh ?? {}
  const desktop = { ...(manifest.dsh.desktop ?? {}) }
  const previous = desktop.generationProjection?.version === PLAN_VERSION ? desktop.generationProjection : null
  desktop.generationProjection = {
    version: PLAN_VERSION,
    plugins: {
      ...(previous?.plugins ?? {}),
      [PLUGIN_NAME]: {
        generationId: id,
        visibleVersion: version,
        previousOverride: previous?.plugins?.[PLUGIN_NAME]?.previousOverride ?? { present: false }
      }
    }
  }
  manifest.dsh.desktop = desktop

  const profile = { ...(manifest.dsh.profile ?? {}) }
  const bundles = [...(profile.bundles ?? [])]
  if (!bundles.includes(PLUGIN_NAME)) bundles.push(PLUGIN_NAME)
  profile.bundles = bundles
  manifest.dsh.profile = profile

  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return backup
}

/** desired 里换成这个 id，并把 profile 清单写自洽。 */
const activate = async ({ id, version }) => {
  const desired = await readDesired()
  const current = await idsForPlugin()
  const others = desired.filter((entry) => !current.some((item) => item.id === entry))
  await writeDesired([...others, id])
  const backup = await syncProfileManifest({ id, version })
  return { backup, previous: current.filter((item) => item.id !== id) }
}

const rollback = async (id) => {
  const meta = await generationMeta(id)
  if (meta === null) fail(`没有这个 generation：${join(generationsDir, id)}`)
  if (meta.pluginName !== PLUGIN_NAME) fail(`这个 generation 属于 ${meta.pluginName}，不是 ${PLUGIN_NAME}`)
  if (dryRun) return say(`（dry-run）desired 将指回 ${id}（${meta.version}），并同步 profile 清单`)
  const result = await activate({ id, version: meta.version })
  say(`已回滚到 ${id}（${meta.version}）`)
  say(`profile 清单备份：${result.backup}`)
  say('完整重启 Harness 后生效。')
}

const install = async () => {
  const tarballArg = arg('tarball', join(repoRoot, 'dist', 'dsh-session-manager.tgz'))
  const tarball = resolve(tarballArg)
  if (!existsSync(tarball)) {
    fail([
      `找不到安装包：${tarball}`,
      'Windows 上通常用 --tarball 指定已下载的包，例如：',
      '  node scripts/install.mjs --tarball "C:\\Users\\<你>\\dsh-session-manager.tgz"'
    ].join('\n'))
  }
  if (!(await isDirectory(profileDir))) {
    fail(`profile 目录不存在：${profileDir}（先用 DSH 启动过一次，或用 --profile 指定）`)
  }

  const pkg = await readTarballManifest(tarball)
  if (pkg.name !== PLUGIN_NAME) fail(`包里是 ${pkg.name}，不是 ${PLUGIN_NAME}`)
  const version = typeof pkg.version === 'string' ? pkg.version : ''
  if (!/^\d/u.test(version)) fail('包里的版本号不可用，无法生成 generation id')
  const digest = await sha256(tarball)
  const current = await idsForPlugin()
  const running = current.find((item) => item.version === version)

  say('安装计划')
  say(`  插件      ${PLUGIN_NAME}@${version}`)
  say(`  tarball   ${tarball}`)
  say(`  sha256    ${digest}`)
  say(`  harness   ${dshHome}`)
  say(`  profile   ${profileName}`)
  say(`  现有版本  ${current.map((item) => `${item.version}（${item.id}）`).join('、') || '未安装'}`)
  say(`  generation id 在 pnpm install 之后按 lockfile 计算（同输入必得同一 id）`)
  if (running !== undefined) say(`  注意：${version} 已经在 registry 里，会复用或换成新 id`)

  if (dryRun) {
    say('\n（dry-run）没有改动任何文件。')
    return
  }

  const claimed = acquireLock()
  if (!claimed) fail(`另一个插件操作正持有 registry 锁：${lockPath}（确认没有在用 DSH 装插件，等 10 分钟或删掉它）`)

  try {
    await mkdir(stagingRoot, { recursive: true })
    const staging = join(stagingRoot, randomUUID())
    await mkdir(staging, { recursive: true })
    await writeFile(
      join(staging, 'package.json'),
      `${JSON.stringify({ name: 'dsh-generation', private: true, version: '0.0.0' }, undefined, 2)}\n`
    )
    await writeFile(
      join(staging, '.npmrc'),
      ['node-linker=hoisted', 'side-effects-cache=false', 'auto-install-peers=false', 'minimum-release-age=0', ''].join('\n')
    )

    const pnpm = await pnpmEntry()
    say(`\n用 ${basename(pnpm)} 在 staging 里安装…`)
    const installResult = spawnSync(
      pnpm,
      ['add', `file:${tarball}`, '--config.auto-install-peers=false', '--config.minimum-release-age=0'],
      {
        cwd: staging,
        encoding: 'utf8',
        timeout: 180_000,
        // Windows 上 pnpm 是 pnpm.cmd；Node ≥18.20/20.12 起不允许直接 spawn .cmd
        // （CVE-2024-27980 的修复），必须经 shell 启动，否则 exit 恒为 null。
        shell: process.platform === 'win32',
        env: { ...process.env, CI: 'true', NO_COLOR: '1', ELECTRON_RUN_AS_NODE: '1' }
      }
    )
    if (installResult.status !== 0) {
      const tail = `${installResult.stderr || ''}${installResult.stdout || ''}`.trim().split('\n').slice(-6).join('\n')
      await rm(staging, { recursive: true, force: true })
      fail(`pnpm 安装失败（exit ${installResult.status}）\n${tail}`)
    }

    const installedManifestPath = join(staging, 'node_modules', PLUGIN_NAME, 'package.json')
    if (!existsSync(installedManifestPath)) {
      await rm(staging, { recursive: true, force: true })
      fail('pnpm 报成功，但 node_modules 里没有这个包')
    }
    const installed = JSON.parse(await readFile(installedManifestPath, 'utf8'))
    if (installed.version !== version) {
      await rm(staging, { recursive: true, force: true })
      fail(`装出来的版本是 ${installed.version}，与包里的 ${version} 不一致`)
    }
    if (!existsSync(join(staging, 'node_modules', PLUGIN_NAME, 'lib', 'client.js'))) {
      say('  提示：包里没有 lib/client.js，按无面板插件继续（仅 session-manager 用该路径校验）')
    }

    const hoisted = await hoistHostSingletons(staging, PLUGIN_NAME)
    if (hoisted.length > 0) say(`  删掉宿主单例：${hoisted.join('、')}`)

    const lockfileText = await readFile(join(staging, 'pnpm-lock.yaml'), 'utf8').catch(() => randomUUID())
    const id = generationId(PLUGIN_NAME, version, lockfileText)
    const target = join(generationsDir, id)
    // 全新机器上 live/ 可能还不存在（只有 trash/），rename 会 ENOENT
    await mkdir(generationsDir, { recursive: true })
    if (existsSync(target)) {
      say(`  ${id} 已存在，复用（不覆盖不可变目录）`)
      await rm(staging, { recursive: true, force: true })
    } else {
      await writeFile(
        join(staging, 'generation.json'),
        `${JSON.stringify({ pluginName: PLUGIN_NAME, version, sourceSpec: `file:${tarball}` }, undefined, 2)}\n`
      )
      await rename(staging, target)
      say(`  已晋升为 ${id}`)
    }

    const { backup, previous } = await activate({ id, version })
    say('\n完成')
    say(`  新 generation  ${id}（${version}）`)
    say(`  旧 generation  ${previous.map((item) => `${item.version}（${item.id}）`).join('、') || '无'}`)
    say(`  profile 清单备份  ${backup}`)
    say('\n下一步：完整退出并重开 DSH（托盘/⌘Q，别只关窗口），重启后在「插件」页与「会话管理」面板核对版本。')
    if (previous.length > 0) {
      say(`如需回滚：node ${join('scripts', 'install.mjs')} --rollback ${previous[0].id}`)
    }
  } finally {
    rmSync(lockPath, { force: true })
  }
}

const rollbackId = arg('rollback', '')
if (rollbackId) await rollback(rollbackId)
else await install()
