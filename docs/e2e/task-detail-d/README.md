# 任务详情 ④ 的证据

这个 PR 只删掉不再被引用的旧组件（`Trace`、`Detail`、`Answer`、`Gate`、`Corrections`、`Stages` 组件）和它们的样式，页面不应该有任何变化。

## pixels.json

`scripts/web-pixels.ts`：用同一份数据目录（下面这次 E2E 留下的），分别用 main（8491988）和本分支构建的网页截全部页面，逐像素比较。44 张，没有一张不同。

## report.json

`scripts/e2e-ci.ts`（假模型，不花钱）：建任务、开发、杀进程后续跑、人验收、修正、检查命令全过。记了提交（fecdb6d，没有未提交的改动），20 项核对全部通过。
