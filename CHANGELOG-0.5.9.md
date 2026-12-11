# 0.5.9（2026-11-16）

修完「定位到当前会话」按钮后收尾：**移除诊断代码**，只保留修复本身。

0.5.5 → 0.5.9 是一轮连续的排查，记录在此。

## 现象

macOS 上 DSH Desktop（web profile）侧栏「工作区」标题行没有准星按钮；
同一版本应用、同一插件在 Windows（desktop profile）上却有。

## 真正的成因

不是探测失败，**按钮一直插在正确容器里，是被裁掉了**。

诊断回传的真实几何（0.5.7 采样，`harness/qingchen-session-manager/locate-diag.json`）：

```
headerActions  overflow:hidden  width:60   ← 正好两个 28px 图标
sectionHeader  overflow:hidden  width:268
按钮 rect      w:28 h:28 x:275            ← x 已越过容器右边界
```

`bhn1Oq_headerActions` 是定宽 60px（28×2 + 间隔）且 `overflow:hidden` 的图标条。
0.5.2–0.5.7 一直用 `appendChild` 追加到队尾，于是新按钮排在第三个位置，
起点落在容器右边界之外，被整块剪掉——DOM 里存在，视觉上没有。

Windows 上的 `0.4.4` 之所以能用，是它用的是 `insertBefore(firstChild)`，
抢的是**可见的第一个位**，同样 60px 的容器里它看得见，被挤出去的是别人。

## 改法（0.5.8）

1. **插到首位**：`anchor.insertBefore(button, anchor.firstChild)`，与 0.4.4 一致；
2. **撑开容器**：`width:auto` + `minWidth:fit-content` + `flexShrink:0`，溢出从 `hidden` 改为 `visible`；
   实测容器由 60px 变 92px，能装三个图标，且仍落在 268px 的标题行内（按钮 x 由 275 回到 179）。

## 过程里作废的两个判断

- **0.5.4 的三级兜底不是解法**：它加固了「找容器」，但问题是「找到容器后放哪」，
  兜底再宽也救不了队尾被裁。
- **第一次诊断结论 `buttons: []` 是假信号**：当时上报器加了「只报一次」，
  采样发生在应用挂载前（`href: dsh-app://app/`，页面里还没有按钮）。
  0.5.7 改成「按钮数 ≥ 2 才采样，最多 8 次，另加 6 秒强制补采」后才拿到真实几何。

## 平台差异（重要）

Windows 跑的是 `desktop` profile、插件停在 0.4.4；macOS 跑 `web`、升到 0.5.9。
两边的 profile 与安装路径不同，升级要显式指定：

```
# macOS
node scripts/install.mjs --tarball dist/qingchen-dsh-session-manager-0.5.9.tgz --profile web
# Windows
node scripts/install.mjs --tarball <tgz> --profile desktop
```

不要为了「版本对齐」顺手改另一台机器。

## 验收

macOS 侧栏「工作区」行最左侧出现准星图标，点击后滚动并高亮当前会话。
