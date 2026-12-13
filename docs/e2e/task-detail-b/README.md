# 任务详情 ② 的证据

## gate-web/

`node --import tsx scripts/gate-web-e2e.ts docs/e2e/task-detail-b/gate-web`：真实的 Web 服务、Supervisor、git 和浏览器，agent 是不调模型的假执行器。在新的任务详情页上验收（打回、通过）、从「更多」提交修正、390 宽度。结果在 `gate-web-report.json`（记了提交），截图按步骤编号。

## pages/

`node --import tsx scripts/task-detail-shots.ts <base-url> docs/e2e/task-detail-b/pages <地址>...`，每个地址亮色、暗色 × 1440、390 宽。`overflow.txt` 是每张图有没有横向滚动和页面报错。

- `t-0142`、`t-0147`、`t-0149`：`scripts/workbench-fixture.ts --serve` 的假数据，分别停在人验收、agent 提问、对话轮数用完的提问上。服务端的「已用」按真实时钟算，所以是一百多小时。
- `t261204080745zuz`：任务详情 ① 那次真实模型 E2E（`docs/e2e/task-detail-a/`）的数据目录，用 `eos web` 打开，是一个走完的任务。

## workbench/

`node --import tsx scripts/workbench-web-e2e.ts docs/e2e/task-detail-b/workbench`：工作台的浏览器核对（不调模型）。验收卡片去掉了「之前」一行，任务页上答一组提问改成用新页面的提问卡片，所以这次也跑了一遍。
