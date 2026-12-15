# npm、pip、corepack 的缓存按用户分开的证据

镜像不再用 `ENV` 设共用的 `/tmp/cache/{npm,pip,corepack}`。`deploy/eos` 给平台进程设 `/tmp/cache-eos-agent/{npm,pip,corepack}`，经执行器的环境白名单交给 agent；检查命令和进容器执行的命令用各自家目录下的默认位置。

镜像都在一个出网要经 TLS 代理的构建环境里构建，apt 只能走 https。构建用的 Dockerfile 和仓库里的只差 `dockerfile-https.diff` 里的几行：apt 源改成 https，临时信任代理的根证书（装完即删）。

| 文件 | 内容 |
|---|---|
| `image-probe-before.txt` | 依赖探针（`.github/scripts/image-probe.ts`）跑在修复前的镜像（main 的 `4c613df`）上：新加的「依赖缓存」两条（eos-agent→eos-check、eos-check→eos-agent）都失败，`EACCES`，`/tmp/cache/npm` 属于先跑的用户；其余 18 条和用户核对通过 |
| `image-probe-after.txt` | 同一个探针跑在修复后的镜像上：20 条检查和用户核对全部通过 |
| `repro.sh`、`repro.txt` | 从 registry `npm install is-number@7.0.0`，两个用户、两种顺序，修复前后的镜像各一次。修复前后跑的一方 `exit=1`；修复后四次都是 `exit=0`，各用户的 `cache` 是自己的家目录 |
| `agent-cache-dir.txt` | 以和 `compose.yaml` 一样的能力启动 `eos`：`/tmp/cache-eos-agent` 由 `eos-agent` 建成 700，eos-check 和 eos 进不去；eos-check 先建了这个目录（777）或者放了符号链接时，`deploy/eos` 给出警告 |
| `deploy-e2e-1-report.json`、`deploy-e2e-1-run.log` | `scripts/deploy-e2e.ts` 用真实模型（DeepSeek）跑一次，见下 |
| `npm-notice-tail.txt` | 在镜像里以 eos 跑同样的 `npm test \| tail -8`：npm 的新版本提示把「ℹ fail 0」挤出了 tail，加 `npm_config_update_notifier=false` 后能看到，两次退出码都是 0 |

## 部署 E2E

- 运行：`DEEPSEEK_API_KEY=<key> EOS_E2E_COMPOSE_FILES=<覆盖文件> node --import tsx scripts/deploy-e2e.ts`。覆盖文件没有提交，内容是：用 host 网络，经出网代理访问模型，信任代理的根证书，用上面那份 Dockerfile 构建。
- 报告里的提交是 `e48e90b`，`uncommitted` 为空。
- 13 项核对里 12 项为 true，包括：
  - 「dsh（和 agent）的依赖缓存设在 /tmp/cache-eos-agent」：`dshCaches` 是 dsh 进程环境里的三个变量。
  - 「npm 缓存按用户分开」：`npmCaches` 记下 pretest 里各用户的 `npm config get cache`。agent 是 `/tmp/cache-eos-agent/npm`，检查命令是 `/home/eos-check/.npm`，进容器的 eos 是 `/home/eos/.npm`。三个用户都装上了依赖。
- `testUsers` 有 `eos-agent` 和 `eos-check`（`agentRanNpmTest` 为 true）。任务 `t2612140828527yg` 的状态是 done（mini 工作流，平台的 `npm test` 检查通过）。
- 「worktree 里 npm test 通过」为 false。报告里的 `npmTest` 是 `tail -8` 的输出，最后 5 行是 npm 的新版本提示（11.21.2 → 12.2.3），「ℹ fail 0」被挤到了 8 行之外。这一项要求输出里有「ℹ fail 0」。见 `npm-notice-tail.txt`。
- 跑完之后 `scripts/deploy-e2e.ts` 改成跑这一步时关掉新版本提示；`src/executor/claude-code.ts`、`src/executor/dsh.ts` 各改了一行注释。真实模型的 E2E 没有重跑。
