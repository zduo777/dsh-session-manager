# 0.6.1（2026-12-30）

修复官方客户端里会话根探测仍命中旧 DSH Desktop 数据目录的问题。

## 改动

- 优先使用运行中 profile 的 `profileContext.home`，把会话根固定在当前宿主
  home 的 `sessions/` 下；旧版没有 `profileContext` 时继续按候选目录探测。
- 影响回收站、结束状态扫描和 WebDAV 同步的会话日志根；不再在官方客户端里
  误读 `dsh-desktop/harness`。
- 未配置插件数据目录时也优先落在当前 profile home 下。

## 验证

- `npm test`：39 passed / 0 failed，新增 host home 固定会话根的单元测试。
- 官方客户端 0.4.0-rc.2 安装后由 GitHub 源码更新复测（见仓库发布记录）。
