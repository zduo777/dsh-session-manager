# 0.5.3（2026-11-09）

三件事：把「升级/安装」变成一条命令、把多机同步的清单与冲突管住、面板支持按工作区整组恢复。

## 1. 新增 `scripts/install.mjs`：受支持的安装/升级路径

背景：插件不在 npm 上，DSH 插件页没有「更新」按钮；之前 Mac 上是手改
`profiles/.generations/live/<旧 id>` 里的代码升级的，导致 `profiles/web/package.json`
声明 0.5.0、实际跑 0.5.2。DSH 一旦重建 generation 就回退。

现在按 DSH 自己的 generation 规则安装（与 `dsh-desktop-market-installer` 同规则）：

- 在 `profiles/.generations/staging/<uuid>` 建独立 pnpm 工作区，`pnpm add file:<tarball>`；
- 删掉 generation 自带的宿主单例（`react` / `react-dom` / `@deepseek-ai/*`）；
- `id = <包名>+<版本>+sha256(pnpm-lock.yaml) 前 12 位`，写 `generation.json`，rename 进 `live/`；
- `desired.json` 把本插件换成新 id（其它插件不动）；
- 按 DSH 的推导规则同步 `profile/package.json`（dependencies / pnpm.overrides /
  generationProjection / bundles），并留 `package.json.bak-<时间戳>`。

支持 `--dry-run`、`--tarball`、`--profile`、`--dsh-home`、`--rollback <id>`。
macOS 默认 `profile=web`，Windows 默认 `profile=desktop`。

验证：Mac 上用本脚本把 0.5.2 从 `…+0.5.0+2f506faffbc4`（手改过内容的旧 generation）
迁到 `qingchen+dsh-session-manager+0.5.2+586a3d3ca3f9`；再直接调用 DSH 的
`projectGenerations()` 复核——`linked` 正常、`unlinked` 为空、`node_modules` 链接已指向新
generation、`package.json` 里 dep/override/projection 三处都是 0.5.2。

## 2. 远端清单 v2：墓碑（tombstones）

问题：0.5.2 的并集只解决「互相覆盖」，没解决「本机删了、另一台清单还记着」——远端列表会
一直留着早就删掉的会话。

- `manifest.json` 升为 `{version: 2, uploadedAt, files, tombstones}`；`files` 是原来的文件表，
  `tombstones` 记 `相对路径 → 删除时间戳`。
- 合并规则：文件取 `mtime` 较新的一份（并列取本机）；墓碑取较晚的删除时间；
  墓碑比文件 `mtime` 新就把这条剔掉（删了之后又写过的会话保留）；墓碑保留 90 天。
- v1 的扁平清单仍能读（`normalizeRemoteManifest` 兼容）。

## 3. 冲突可见 + 拉回前备份

- 同步时如果同一会话两端都改过（远端 `mtime` 更晚），默认仍以本机为准上传
  （`local-wins`，行为不变），但记 `status.conflictCount` 与 `status.conflicts`（最多 8 条）；
  设 `sync.conflictPolicy: skip` 则跳过不传。
- `POST /sync/pull` 新增 `{overwrite: true}`：覆盖前把本机那份挪进插件数据目录
  `conflicts/<时间戳>/<原相对路径>`，返回里带 `backedUp` 计数。默认仍然只拉本机缺失的。

## 4. 按工作区整组恢复

- `remoteSessions()` 返回每条的 `workspace`（远端相对路径第一段）、`localMtime`、
  `remoteNewer`，以及按工作区聚合的 `workspaces` 和 `differs` 计数。
- 新接口用法：`POST /sync/pull` 带 `{workspace: "--D-cache-proj--"}` 一次拉完该工作区缺失的会话，
  返回 `rels` 便于核对。
- 面板「远端会话」改成按工作区分组（每组一个「拉取该工作区」），两端都改过的单独一条提示，
  带「拉回并备份本机（N）」。

## 测试

`node --test tests/*.test.mjs` → **31 passed / 0 failed**（新增 4 条：清单 v2 兼容、合并取新、
墓碑语义、工作区取值）。

本版只改服务端与面板源码，**装完需完整重启 Harness** 才生效（服务端在进程启动时加载）。
