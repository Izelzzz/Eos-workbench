# 凭据页去掉「主密钥」的说法：验证记录

`scripts/credentials-web-e2e.ts` 的结果（`report.json`，21/21）。真实的 `eos web` 加 Playwright，不调用模型。在提交 7e45e16 的代码上运行（运行时工作区没有未提交的改动）。

| 步骤 | 截图 |
|---|---|
| 不设 `EOS_MASTER_KEY`：平台自己生成密钥，直接保存、替换、删除凭据；页面上没有「主密钥」这个词，状态列写「可用」 | `1-filling.png`、`2-saved.png`、`3-deleted.png`、`4-auto-key-{1440,390}-{light,dark}.png` |
| 设上另一把 `EOS_MASTER_KEY` 再启动：页面列出 `github.com` 读不出来、说去掉 `EOS_MASTER_KEY` 就能读回来；状态列写「读不出来」；保存按钮可用 | `5-stale-{1440,390}-{light,dark}.png` |
| 重新录入 `github.com`：提示消失，状态是「可用」 | `6-re-entered.png` |

- 页面、接口响应、服务输出、数据目录里都找不到凭据的值。
- 390 宽没有横向滚动。窄屏下藏起来的是「更新」列，「状态」列留着。
