# 0.5.1 —— 会话同步跨平台（Windows + macOS）

基线：Mac 上的 0.5.0（含 `remoteSessions` / `pull` 下行恢复）。
0.5.1 在它之上做平台化，功能不减，两平台同一份包。

## 新增

| 文件 | 作用 |
|---|---|
| `dsh/platform.js` | 平台差异集中处：口令来源、DNS、空设备、curl 位置、PowerShell 调用、DPAPI 读写 |
| `scripts/set-dav-password.ps1` | Windows：交互读口令 → DPAPI（CurrentUser）加密到 `dataDir/dav-password.dpapi` |
| `scripts/set-dav-password.sh` | macOS：写登录钥匙串（服务名为配置的 WebDAV 主机） |

## 改

- `scripts/set-dav-password.sh`：改用 `security add-internet-password -U -r htps -p 443 -P /` 就地更新条目。原来先 `delete` 再 `add`，而 delete 在条目不匹配或钥匙串未解锁时会静默失败（脚本还带了 `|| true`），于是 add 直接报 `The specified item already exists in the keychain`，看起来像“密码错误”。
- `dsh/sync.js`
  - 口令来源顺序：`sync.passwordCommand` → `DSH_DAV_PASSWORD` → `sync.passwordFile` → 平台默认（macOS 钥匙串 / Windows DPAPI）。
  - 口令不再写 `.dav-curl.conf`，改用 `curl --config -` 从 stdin 进；升级时自动删掉遗留的明文 conf。
  - DNS：macOS 保留 `dig` 多解析器；Windows 用 `Resolve-DnsName -Type A -DnsOnly`，拿不到就交给系统解析。
  - 空设备：Windows 用 `NUL`，其余 `/dev/null`。
  - `requireCredential()`：没口令时在同步开始就报清楚，不再等第一个 PUT。
  - 401 统一成「认证失败（HTTP 401），检查 WebDAV 口令」；MKCOL 失败带状态码。
  - `remoteSessions()` 读远端清单失败时返回 `{ok:false, error}`，不再 500。
- `dsh/index.js`
  - 新增 `GET /api/qingchen-session-manager/sync/check`（口令是否就绪）。
  - **修 bug**：新增 `ctx.effect` 调 `syncer.start()/stop()`——0.5.0 及以前 `sync.enabled` 只写在配置里，`start()` 从没被调用，定时同步是空话。
- `lib/client.js`（产物，手工改文案）
  - 「同步」页签多显示「平台（含定时同步开关）」与「口令来源」。
  - 本机不可用时禁用「立即同步」并显示原因。
  - 底部说明改为「口令只经 stdin 交给 curl：macOS 钥匙串 / Windows DPAPI」。
- `package.json`：0.5.1；`files` 加 `scripts`。
- `README.md`：新增「口令怎么配（一次性）」「平台差异」，配置表补 `sync.user` / `sync.passwordFile` / `sync.passwordCommand`，加 0.5.1 的 Windows 验收记录。

## 构建与分发

- 源码在本地工程目录（已更新到 0.5.1），`lib/client.js` 由 `node scripts/build.mjs` 重新构建（87054 字节），Windows 侧安装的是同一份产物。
- 发布物：`dist/dsh-session-manager.tgz`（48084 字节，sha256 `c235d2eb…`），两台机器装的都是这个文件，sha256 一致。
- Mac 安装：DSH Desktop 的插件页对「会话管理」重新安装一次即可（generation 会升到 0.5.1）；Windows 已装好，重启 Harness 生效。

## 验证（2026-11-08）

Mac（macOS 26.2，Node 26.13）：
- `node --test tests/*.test.mjs` → 27 passed / 0 failed
- `status()` → `platform=macOS`、`credential=macOS 钥匙串`、`available=true`
- `scripts/build.mjs` 构建成功

Windows（Node 24，本机）：
- `status()` → `platform=Windows`、`credential=Windows DPAPI 凭据文件`、`available=true`
- DPAPI 含中文口令往返 `MATCH`（base64 出站，绕开 PowerShell 5.1 控制台编码）
- `set-dav-password.ps1` 端到端可写（BOM + 管道输入都验过）
- `Resolve-DnsName` 解析 A 记录 0.5–1.2 s（10 分钟缓存）
- `curl --config -` + `-o NUL` 打到 WebDAV 根：code=0、HTTP 401（链路通、未认证）
- 伪造口令跑真实 PUT：`认证失败（HTTP 401），检查 WebDAV 口令`
- 自动同步 effect 注册出 `qingchen-session-manager: sync timer`，`scheduled=true`

## 待办

- Windows 上没做真机 GUI 点击验收（需要重启 Harness 后人工看一眼「同步」页签）。
- Mac 上装完 0.5.1 后同样建议点一次「立即同步」确认钥匙串路径没变。
