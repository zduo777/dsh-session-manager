# 0.5.2 —— 远端清单改为合并，不再互相覆盖

## 问题

0.5.1 及以前 `uploadManifest()` 把本地 `sync-manifest.json` **整份 PUT** 到
`<remoteBase>/dsh/manifest.json`。两台机器轮流同步时，最后同步的那台会把另一台的清单覆盖掉：

- Mac 传了 202 条 → 远端 37 KB
- Windows 同步一次 → 远端只剩 12 条、2.2 KB
- 结果：Mac 的「远端会话」里只看到 Windows 那 12 条，看起来像"本机缺 12 个"，实际是清单丢了

文件本身没丢（远端 214 个 `.zstd` 都在），丢的是"远端有哪些会话"这份索引。

## 改法

`uploadManifest(removed)`：

1. 先 `readRemoteManifest()` 拉现有清单；
2. 与本地清单做并集，**本地优先**（冲突时以本机 size/mtime 为准）；
3. 把 `removed`（本机这轮确实删掉的条目）从结果里剔掉，避免被其它机器的旧条目带回来；
4. 写到 `dataDir/.merged-manifest.json`，再 PUT，最后删临时文件。

`runOnce()` 里顺带算出 `removed = 旧本地清单的键 − nextManifest 的键`。

远端读取失败（首次、网络抖动）时不阻塞上传，退化为只传本地那份。

## 验证

- Mac 工程 `node --test tests/*.test.mjs` → 27 passed / 0 failed
- 待两端重启后端到端确认：远端 `manifest.json` 体积应从 2.2 KB 涨到 40 KB 量级（并集），
  「远端会话」列表里两边的会话都能看到

## 已知取舍

并集意味着：某台机器删掉会话后，如果另一台的清单里还记着、且文件仍在远端，条目会保留到那次删除同步的 `removed` 生效为止。极端情况下「远端恢复」列表可能出现一条已删会话的残留，点恢复时因文件已不存在而失败——比"整份清单被覆盖"轻得多。
