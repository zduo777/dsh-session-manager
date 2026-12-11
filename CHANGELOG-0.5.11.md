# 0.5.11（2026-11-19）

会话筛选条加两个实时筛选：**未读**、**进行中**。

## 口径

- **未读**：跟 DSH 侧栏显示的是同一份状态，不另记一套。
  - 侧栏手动标记的未读：localStorage `dsh.workspace.view.v5` 的 `unreadSessionIds`；
  - 后台跑完、还没打开过的完成提醒：`uiSession.sessionStatus` 里的 `completionUnread`。
  两者取并集。键名优先读 `v5`，读不到时扫 `dsh.workspace.view.*` 兼容后续版本。
- **进行中**：会话此刻有回合在跑，取 `sessions` 列表的 `running`，再与
  `uiSession.sessionStatus.running` 合并。

## 实现

- 面板订阅 `sessions.list` 与 `uiSession.sessionStatus`，状态变了才 `setState`，
  不轮询；窗口重新聚焦、`visibilitychange`、`storage` 事件时再读一次 localStorage，
  覆盖「在侧栏标记未读后切回面板」的场景。
- 筛选本身还会现读一次 `unreadSessionIds`，避免开着面板在侧栏改动后读到旧集合。
- 两个服务任一不可用都只返回空集合，面板其余功能不受影响（server render 冒烟同样通过）。
- 顺手修了样式 effect 在没有 `document` 的环境（SSR 冒烟）直接抛错的问题。

## 测试

- `tests/client-dom.mjs`：新增两个筛选用例——手动未读 + 完成未读共 2 行；进行中 1 行；
  其后原有列表、详情、排序、定时任务、回收站与状态恢复断言全过。
- `node --test tests/*.test.mjs`：31 passed / 0 failed。
- `node tests/client-render.mjs`、`node tests/bundle-smoke.mjs`：通过。

## 待验证

真实 GUI 点击「未读」「进行中」两个筛选，确认计数与侧栏未读点、正在跑的会话一致。
需完整退出并重开 DSH 后验收。
