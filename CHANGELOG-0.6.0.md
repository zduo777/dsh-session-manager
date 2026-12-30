# 0.6.0（2026-12-30）

兼容官方 DeepSeek Harness `0.4.0-rc.2`，同时保留 DSH Desktop `0.2.3-alpha.4` 的兼容路径。

## 改动

- **工作区路径**：DSH 0.4 的 `Workspace` 不再暴露 `path`，路径改由
  `defaultEnvironmentId` 指向的 environment 提供。插件优先读
  `workspaceRegistry.environments.mainDirectory(id)`，旧版继续读
  `workspace.path`。面板的「未归属」问题由此修复。
- **投影缓存**：DSH 0.4 移除了
  `sessionProjectionCache.cachedSnapshot(header)`。新增
  `checkpointRowsForHeader(header)` 读取路径，取 `title`、
  `sessionStats`、`sessionListMetadata` 三行的 `val`；旧版
  `cachedSnapshot` 仍作为回退。
- `availability.projectionCache` 改为检查实际存在的读取方法，不再只看服务是否存在。
- `package.json` 增加 `engines.dsh: ^0.2.3-alpha.4 || ^0.4.0-rc.2`，避免安装到不兼容的宿主流。

## 验证

- `npm test`：38 passed / 0 failed（新增 `tests/compat.test.mjs`，覆盖新旧缓存读取和 v3 工作区路径解析）。
- 官方客户端 `0.4.0-rc.2` 隔离 home 安装 `0.6.0` 后：486 个会话中 478 个读到标题、
  全部 486 个归入工作区，9 个工作区、归档/置顶数量与旧宿主一致。
- 同一客户端导出 Markdown 成功；内容搜索因官方部署未启用 session-query 索引而按插件设计回退为不可用。
- 旧版 `0.2.3-alpha.4` 的缓存读取路径由单元测试覆盖；未在当前桌面客户端上做整机重启验证。
