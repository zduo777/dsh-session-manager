# dsh-session-manager

DSH 的会话管理插件：把散落在各个工作区的历史会话收进一个整页面板，支持检索、标签备注、批量归档、Markdown 导出和可恢复的回收站。

![会话管理面板](docs/preview.png)

## 兼容性

- 官方 DeepSeek Harness `0.4.0-rc.2`：工作区路径从 `workspaceRegistry.environments.mainDirectory(...)` 读取，标题、轮次和最近提问从 `sessionProjectionCache.checkpointRowsForHeader(header)` 的投影行读取（DSH 0.4 移除了 `cachedSnapshot`）。
- 官方客户端的宿主 home 通过 `profileContext.home` 固定；回收站、结束状态扫描和 WebDAV 同步只扫当前 profile 的 `sessions/`，不会误读旧 DSH Desktop 数据。
- DSH Desktop `0.2.3-alpha.4`：继续兼容旧的工作区 `path` 字段与 `sessionProjectionCache.cachedSnapshot(header)`。
- 两种宿主 API 自动探测；`package.json` 的 `engines.dsh` 同时声明 `^0.2.3-alpha.4 || ^0.4.0-rc.2`。

## 做什么

- **总览**：全部工作区的会话按最近活动排序，显示标题、工作区、轮次、体积、最近活动；只读快照与投影缓存，不打开会话日志，几百个会话也是毫秒级。
- **筛选**：工作区、标签、全部 / 未读 / 进行中 / 空会话 / 大会话（≥5 MB）/ 90 天未用 / 已置顶 / 上次异常 / 已归档。默认视图不含已归档，「已归档」才看归档会话。页签与筛选记在 sessionStorage，跳去会话再回来保持原样。
- **实时状态**：「未读」跟侧栏同一份数据——侧栏手动标记的未读（`dsh.workspace.view.v5` 的 `unreadSessionIds`）加上后台跑完还没打开完成提醒（`uiSession` 的 `completionUnread`）；「进行中」取会话此刻是否有回合在跑（`sessions` 列表的 `running`）。订阅侧栏状态、不轮询；在侧栏标记未读后切回面板也会现读一次 localStorage。
- **排序**：点标题 / 工作区 / 轮次 / 大小 / 最近活动 / 定时任务列头，按「倒序 → 正序 → 还原」三档循环；还原回到默认顺序，选择记在 localStorage。
- **定时任务**：每行显示该会话绑定了几个定时任务；「定时任务」页签列出全部任务（标题、绑定会话、规则、下次触发、状态），可按进行中/已结束筛选，勾选后批量删除（进行中的会提示删掉后不再触发），页签默认只看「进行中」，也可跳回对应会话；会话筛选条支持「有定时任务」。
- **检索**：标题、路径、标签、备注即时匹配；挂了全文搜索后端时同时搜索历史内容。
- **标签与备注**：存在插件自己的 `session-meta.json`，不碰会话日志。
- **批量操作**：归档 / 取消归档、导出 Markdown、移入回收站；「导出筛选结果（N）」把当前筛选下的会话按 25 条一批全部导出。
- **导出**：一条会话渲染成可读 Markdown（用户、助手、工具调用与结果），自动去掉运行时上下文和系统提醒。
- **回收站**：把会话目录整体搬到插件数据目录，随时恢复；恢复时原位置被占用则拒绝覆盖。列表支持勾选、全选、反选、批量恢复与批量彻底删除。
- **结束状态**：扫会话日志里最后一条 `turn/end` 的原因，标出被中断（interrupted）、用户中止（aborted）、出错（error）的会话，可按「有异常结束」筛选；扫描按文件签名缓存，首次约 1 秒，之后毫秒级。
- **会话同步**：面板「同步」页签，把会话日志增量推到自己的 WebDAV（默认关闭，填好 `sync.host` 与 `sync.user` 才可用），默认 30 分钟一次、可手动触发；每次成功同步会把 `manifest.json` 一起推上去，换机器后在同一个页签能看到「远端有、本机缺」的会话并勾选恢复。只传 `session.v4.jsonl.zstd`；口令 macOS 从钥匙串读、Windows 从 DPAPI 凭据文件读，配置里不存明文，交给 curl 时也只走 stdin。
- **定位当前会话**：侧栏「工作区」标题行多一个准星按钮，点一下自动展开折叠的会话列表、滚到当前会话并高亮 1.5 秒。会话行按 `data-row-key="session:<id>"` 认，当前会话 id 取自 `uiWorkspace.mainReference`（面板打开时 DSH 不给任何行标 `aria-selected`，只认选中态会静默失败）；面板占着主视图时会先切回这条会话。找不到时按钮抖一下并在 title 说明原因。按钮落点三级兜底（`headerActions` → 行内最后一个按钮的同级容器 → 按「工作区」标题文字找那一行），DSH 换类名时最多退一格，不会整个消失。

入口：左侧栏的「会话管理」图标（全局面板），以及会话行 `…` 菜单里的「导出 Markdown」。

## 验收记录

### 2026-11-19（0.5.11：未读 / 进行中筛选）

| 项目 | 方式 | 结果 |
|---|---|---|
| 未读筛选 | jsdom：`unreadSessionIds: ['s2']` + `completionUnread: s1` | 2 行（手动 1 + 跑完 1），标题与预期一致 |
| 进行中筛选 | jsdom：`sessions.list` 里 `s1.running=true` | 1 行，只有 s1 |
| 面板回归 | `node tests/client-dom.mjs` | 原有列表、详情、排序、定时任务、回收站、恢复筛选全过 |
| 服务缺失兜底 | `ctx.get` 返回 undefined（server render 冒烟） | 面板照常渲染，两个筛选返回空集合，不报错 |
| 真实 GUI | 待完整退出并重开 DSH 后点击两个筛选 | 待验证 |

### 2026-11-09（0.5.3：generation 安装 + 清单 v2 + 按工作区恢复）

| 项目 | 方式 | 结果 |
|---|---|---|
| 安装脚本能装 | `node scripts/install.mjs`，Mac web profile | 生成 `qingchen+dsh-session-manager+0.5.3+bdfbe10aca64`，id 与 `sha256(pnpm-lock.yaml)` 前 12 位自校验一致 |
| 版本不再漂移 | 比对 profile 的三处声明 | `dependencies` 0.5.3 / `pnpm.overrides` 指向 0.5.3 generation / `generationProjection.visibleVersion` 0.5.3 |
| 重启后不会回退 | 直接调用 DSH 的 `projectGenerations(home,'web')` 复核 | `linked` 4 个、`unlinked` 0；`node_modules/@qingchen/dsh-session-manager` 链接已指向 0.5.3，`package.json` 复写后仍是 0.5.3 |
| 清单 v2 + 墓碑 | `node --test tests/*.test.mjs` | 31 passed / 0 failed（新增 4 条：v1 兼容、合并取新、墓碑语义、工作区取值） |
| 安装脚本失败可见 | `--host nosuch.invalid --no-notify` 跑 dsh-config-sync 的 export | 退出码 1、错误写进 `~/.dsh-export-state.json`、`lastSuccess` 保留 |
| 待重启验证 | 面板「同步」页签 | 按工作区分组、「拉取该工作区」、「拉回并备份本机」需重启 Harness 后在真实 GUI 复核 |


### 2026-11-08（真实 GUI 无头 Chrome 审计，0.4.7）

| 项目 | 结果 |
|---|---|
| 定位按钮 | 在「工作区」标题行内；点击后当前会话进入视口并高亮，1.6 秒后高亮消失；侧栏收起后按钮仍可见 |
| 三档排序 | 大小列：降序（会话 A）→ 升序（未命名）→ `aria-sort=none` 还原；刷新页面后仍是 `size desc`，localStorage 一致 |
| 回收站勾选 | 真实 34 条：勾选框 34、全选「已选 34 条」、反选归零、单选 1 条、删除按钮随之启用 |
| 定时任务 | 34 条（进行中 8 / 已结束 26），筛选数字与列表一致 |
| 结束列 | 徽标按语义着色（中止=灰 / 中断=橙 / 出错=红）；详情显示最近一次异常的类型、时间、轮次 |
| 主按钮对比度 | 深色主题下 `rgb(15,17,21)` 底 + 白字，宽 320px |
| 同步页签 | 徽标「正常」为 `tone=ok`（绿色语义）；显示源、远端、间隔、最近成功时间 |
| 窄窗口 | 700px 宽：页面、列表、根容器均无横向溢出，可见列收敛到 5 个 |

### 2026-11-08（0.5.1 跨平台同步，Windows 本机）

| 项目 | 方式 | 结果 |
|---|---|---|
| 平台识别 | `syncer.status()` | `platform=Windows`、`credential=Windows DPAPI 凭据文件`、`available=true` |
| DPAPI 往返 | 含中文口令写入后读回 | `MATCH`（base64 出站，绕开 PowerShell 5.1 控制台编码） |
| DNS | `Resolve-DnsName -DnsOnly` | 解析出 A 记录，约 0.5–1.2 s（10 分钟缓存） |
| curl 传参 | `--config -` 走 stdin + `-o NUL` | code=0，对 WebDAV 根返回 401（链路通、未认证） |
| 未配口令 | 点同步前 | 立即报「无法读取 WebDAV 口令（来源：未配置…）」，不传半个文件 |
| 口令错 | 伪造 DPAPI 口令跑真实 PUT | `认证失败（HTTP 401），检查 WebDAV 口令`，无异常堆栈 |
| 自动同步接线 | `sync.enabled: true` | effect 注册出 `qingchen-session-manager: sync timer`，`scheduled=true` |

### 2026-11-07

- **0.4.2 结束列**：196 条会话中 52 条有异常（出错 32 / 被中断 13 / 用户中止 7），与直接扫日志的分布一致；筛选「有异常结束」返回 52 行，0 个 JS 错误。
- **0.4.3 样式**：主按钮改反色方案修掉白底白字；同步徽标由警告橙改为成功绿。
- **0.5.0 下行同步**：CLI 集成测试通过——上传清单（201 个文件）、空目录读远端清单得 201 个缺失、拉 2 条全部成功；GUI 恢复区待重启验收。

### 2026-11-06（0.2.2 首轮，本机 web profile）

| 项目 | 方式 | 结果 |
|---|---|---|
| 插件加载 | `include:qingchen-session-manager` | active |
| 总览 | 真实接口 | 200，两百多条会话，毫秒级 |
| 侧栏入口 | 无头 Chrome 点击 | 图标出现，点击切到整页面板 |
| 详情 | 点击行 | 字段、标签、备注输入与 6 个操作按钮齐全 |
| 保存标签备注 | 界面保存后回读 | toast「已保存」+ 行内标签出现；测试数据已清 |
| 筛选 | 「空会话」 | 35 条，与统计一致 |
| 内容搜索 | 输入 OpenViking | 27 条（含标题不含关键词、靠正文命中的会话） |
| 导出 | 行内按钮 / 行菜单 | 都触发下载，Markdown 内容正确；行菜单点击后关闭 |
| 归档 | 接口往返 | 7 → 8 → 7，与原状态一致 |
| 回收站 | 临时目录 + 假会话走路由 | 移入、列表、恢复、彻底删除、找不到目录的报错都对 |
| 批量操作 | 选中 3 条 | 批量栏出现「已选 3 条」与 5 个动作 |
| 列排序 | 依次点列头 | 大小降序首行 12.6 MB 会话、升序首行 28.5 KB 空会话；轮次降序首行 329 轮；最近活动默认降序；`aria-sort` 与箭头同步；选择写入 localStorage |
| 打开会话 | 详情按钮 | 切走面板并进入对话 |

窄窗口重排与定位按钮已在 2026-11-08 补测通过。仍未经真实点击验证的只剩两个破坏性动作：`移入回收站`、`彻底删除`——无头浏览器里 `confirm` 会被自动取消，需要人工点一次确认。


## 安装与升级（generation）

插件不在 npm 上，DSH 的插件页对它没有「更新」入口。升级别手改
`profiles/.generations/live/<旧 id>` 里的代码——那样声明版本（`package.json`）和实跑版本会漂移，
DSH 一旦重建 generation 就回退。用仓库自带的安装脚本，它是照 DSH 自己的 generation 规则来的：

```sh
node scripts/build.mjs                              # 先构建 bundle
npm pack --pack-destination dist                    # 打出 tarball
node scripts/install.mjs                            # 默认用 dist/dsh-session-manager.tgz
node scripts/install.mjs --dry-run                  # 只看计划
node scripts/install.mjs --rollback <旧 generation id>   # 回滚
```

脚本做的事（与 `dsh-desktop-market-installer` 同规则）：

1. 在 `profiles/.generations/staging/<uuid>` 建独立 pnpm 工作区，`pnpm add file:<tarball>`；
2. 删掉 generation 里自带的宿主单例（`react` / `react-dom` / `@deepseek-ai/*`）；
3. `id = <包名>+<版本>+sha256(pnpm-lock.yaml) 前 12 位`，写 `generation.json` 后 rename 进 `live/`；
4. `desired.json` 把本插件换成新 id，别的插件不动；
5. 按 DSH 的推导规则同步 `profile/package.json`（dependencies / pnpm.overrides /
   generationProjection / bundles），备份为 `package.json.bak-<时间戳>`。

装完**完整退出并重开 DSH**（托盘或 ⌘Q，只关窗口不算），面板上的版本应与包内版本一致。

Windows 上同一个脚本可用，指定安装包和 profile：

```powershell
node scripts\install.mjs --tarball "C:\Users\<你>\dsh-session-manager.tgz" --profile desktop
```

## 配置

`cordis.patch.yml` 里两条：

| 字段 | 必填 | 含义 |
|---|---|---|
| `root` | 是 | 插件数据目录（标签、备注、回收站） |
| `sessionsRoot` | 否 | 会话日志根目录；留空时按常见位置探测（桌面 Harness、`~/.dsh`） |
| `sync.enabled` | 否 | 是否开启自动同步（默认 `false`，要用时在 `cordis.patch.yml` 里显式写 `true`；0.5.1 起真正接线，插件加载即起定时器） |
| `sync.intervalMinutes` | 否 | 同步间隔，默认 30 |
| `sync.host` / `sync.remoteBase` / `sync.remoteDir` | `host` 是 | 没有预置主机：`host` 留空时同步显示「未配置同步主机或用户名」；`remoteBase` 默认 `/dsh`，`remoteDir` 默认 `dsh` |
| `sync.user` | 是 | WebDAV 用户名，无默认值；和 `host` 一起决定同步是否可用 |
| `sync.passwordFile` | 否 | 指定口令文件；Windows 读 DPAPI 密文，其它平台读明文。默认 `dataDir/dav-password.dpapi` |
| `sync.passwordCommand` | 否 | 自定义取口令命令（stdout 即口令），优先级最高；配合系统密钥工具用 |
| `sync.conflictPolicy` | 否 | 同一会话两端都改过时：`local-wins`（默认，照旧以本机为准上传）或 `skip`（先不传，等人工处置） |

### 同步：多机合并、冲突与整组恢复（0.5.3）

- **远端清单 v2**：`manifest.json` 变成 `{version, files, tombstones}`。本机删掉的会话会留一条删除时间
  （墓碑），另一台合并时看到墓碑比文件 mtime 新就不再保留它——「远端列表里有一堆本机早就删掉的会话」
  这个问题就是靠墓碑收掉的。v1 的扁平清单仍能读。
- **冲突**：同一会话两端都改过（远端 mtime 更晚）时，默认仍以本机为准上传，但会记进
  `sync-status.json` 的 `conflictCount` / `conflicts`，面板上单独提示。要改成先不动就设
  `sync.conflictPolicy: skip`。
- **拉回会备份**：`POST /api/qingchen-session-manager/sync/pull` 默认只拉本机缺失的；带
  `{overwrite: true}` 时会先把你本机那份挪进插件数据目录 `conflicts/<时间戳>/<原相对路径>`，
  再下远端版本，不删不合并。
- **按工作区整组恢复**：面板「远端会话」按工作区分组，每组一个「拉取该工作区」；
  接口也支持 `{workspace: "--D-cache-proj--"}`，返回里带 `rels` 便于核对。

### 口令怎么配（一次性）

按 `passwordCommand` → 环境变量 `DSH_DAV_PASSWORD` → `passwordFile` → 平台默认 的顺序取，命中即用；口令只在内存里，交给 curl 时走 stdin，不落盘、不进命令行。

**macOS**（写进钥匙串，默认来源）：

```sh
sh scripts/set-dav-password.sh          # 交互输入，不进 shell 历史
```

**Windows**（DPAPI 加密到插件数据目录，默认来源）：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\set-dav-password.ps1
```

没配口令时，「立即同步」会直接报「无法读取 WebDAV 口令（来源：…）」，不会传半个文件上去。

### 平台差异

| 项 | macOS | Windows |
|---|---|---|
| 口令 | 钥匙串 `security find-internet-password` | `scripts/set-dav-password.ps1` 写 DPAPI 密文，PowerShell 解密 |
| DNS | `dig`（223.5.5.5 / 119.29.29.29 / 8.8.8.8 依次问） | `Resolve-DnsName -Type A -DnsOnly` |
| 空设备 | `/dev/null` | `NUL` |
| 传输 | 同一个 `curl`，配置从 stdin 进 | 同左，用系统自带 `curl.exe` |

## 目录

```
dsh/index.js      服务端入口：路由、总览、归档、导出、回收站、同步定时器
dsh/overview.js   总览折叠（纯函数）
dsh/markdown.js   会话 → Markdown
dsh/store.js      标签与备注存储
dsh/trash.js      回收站与目录定位
dsh/sync.js       会话同步（manifest v2 + 墓碑、重试、423 兜底、冲突、按工作区拉回）
dsh/platform.js   平台差异：口令来源、DNS、curl、空设备
scripts/install.mjs           把 tarball 装成 DSH generation（两平台通用）
scripts/set-dav-password.ps1  Windows 写 DPAPI 口令
scripts/set-dav-password.sh   macOS 写钥匙串口令
src/client.jsx    浏览器侧面板
lib/client.js     构建产物（不要手改）
```

> `lib/client.js` 是 esbuild 产物。0.5.1 在 Windows 上只改了服务端与少量面板文案，没有重新构建；改 `src/client.jsx` 后仍需 `node scripts/build.mjs`。

## 开发

```sh
node scripts/build.mjs     # 构建客户端 bundle
node --test tests/*.test.mjs
node tests/smoke.local.mjs # 用本机真实 Harness 数据跑一遍总览
```

客户端改动需要重新构建并重启 Harness 才会生效。
