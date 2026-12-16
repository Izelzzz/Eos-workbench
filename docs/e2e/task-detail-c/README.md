# 任务详情 ③ 的证据

## web-e2e/

`scripts/web-e2e.ts`，真实模型（dsh，deepseek-flash），全程浏览器操作新的任务详情页：新建任务、在提问卡片上回答（一组 4 个问题）、开发进行中杀掉 Web 服务、重启后自动续跑、任务完成。`report.json` 记了提交（43174fe，没有未提交的改动），10 项核对全部通过。截图按步骤编号。

`trace-executor.txt`：从这次运行的数据目录读出的 trace，每次调用都是 `executor=dsh model=deepseek-flash`。

这是这个 PR 的第 2 次真实模型运行，用户批准过：第 1 次在新建任务表单那一步就停了（仓库输入框的写法过时），没有建任务、没有调用模型。

## gate-web/

`scripts/gate-web-e2e.ts`（假执行器，不调模型）：验收、打回、修正，以及画板用鼠标和键盘选阶段、瀑布图展开调用看「由 fake · fake 运行」、点一步右栏换成它的输入和输出、带步骤的地址直达、390 宽。`gate-web-report.json` 记了提交。

## workbench/

`scripts/workbench-web-e2e.ts`（不调模型）：工作台的浏览器核对，验收卡片和提问卡片也用在任务详情页上。

## pages/

`scripts/task-detail-shots.ts`：每个地址亮色、暗色 × 1920、1440、1024、390 宽截整页图，每张都跑 `scripts/lib/layout-check.ts` 的布局核对，结果在各目录的 `report.json`。

- `fixture/`：`scripts/workbench-fixture.ts` 的假数据（停在人验收、agent 提问、对话轮数用完后的提问）。
- `real-run/`：上面那次真实运行的任务，直达 `?node=plan&call=c1`（规划的调用展开）。
- `stress/`：`scripts/stress-fixture.ts` 的压力数据（超长的标题和内容）里的 3 个任务。

## layout-sweep/

`scripts/layout-sweep.ts`：用压力数据把其他页面扫一遍（任务详情页由上面的 pages/ 核对）。

## gallery/

`scripts/web-ui-gallery.ts`：组件样张，新加的「提交」（`Commit`：commit 加前 7 位、复制完整 SHA 的按钮）在里面，亮暗色 × 1440/390 宽。
