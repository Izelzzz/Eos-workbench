# 自动生成的主密钥：Docker 部署下的验证记录

| 文件 | 怎么来的 | 提交 | 调用模型 |
|---|---|---|---|
| `probe-report.json` | `scripts/master-key-file-probe.ts` | d82c6e1，工作区干净 | 否 |
| `deploy-e2e-report.json`、`deploy-e2e-run.log`、`deploy-e2e-platform.log`、`deploy-e2e-task-logs.txt` | `EOS_E2E_AUTO_KEY=1 scripts/deploy-e2e.ts`（真实模型，mini 工作流） | e8ea2e3，工作区干净 | 是，这个 PR 唯一的一次 |

## probe-report.json

`scripts/master-key-file-probe.ts` 的结果。不调用模型，不设置 `EOS_MASTER_KEY`，模型 key 是假值。报告里只有主密钥的指纹，没有主密钥本身。

| 项 | 值 |
|---|---|
| 提交 | d82c6e1，工作区干净（报告的 `commit`、`uncommitted`） |
| 新镜像 | 这个提交构建 |
| 旧镜像 | main 的 59049bb 构建（还不会生成密钥） |
| 运行环境 | 内核 6.18，Docker 29.9。另加了一个只用于这个云端环境的 compose 文件（没有提交）：host 网络、出网代理和代理的根证书，见 `docs/e2e/deploy-2-image/README.md` |

13 项核对全部为 true（`checks`）：

| 核对 | 依据（报告里的字段） |
|---|---|
| 旧镜像跑过的数据卷，换成新镜像后第一次启动生成密钥 | `beforeUpgrade` 里没有 `secrets`；`afterUpgrade.doctor` |
| `/data/secrets` 0700、`master-key` 0600，属于 `eos` | `afterUpgrade.layout` |
| 数据卷、`/tmp`、`/app` 里只有密钥文件含有密钥；没有进程的环境里有它，也没有进程设置了非空的 `EOS_MASTER_KEY` | `keyOccurrences` |
| `docker compose exec` 以 `eos-check`、`eos-agent`、root 读文件、列目录都是 Permission denied；`eos` 能读（对照） | `execAs` |
| 平台（`eos`，带三个能力）用真正的切换方式：检查命令（`runChecks`，`eos-check`）、沙箱外的 `eos-agent`（dsh 启动的 MCP 服务是这样运行的）、Landlock 里的 `eos-agent`（agent）都是 Permission denied；平台自己能读 | `viaPlatform` |
| 不做任何配置，经凭据接口直接存进凭据 | `saveCredential` |
| 手工把权限放宽到 755、644，重启后改回 700、600 | `widenThenRestart` |
| 换镜像标签重建容器：权限、指纹不变，凭据读得出来 | `imageUpgrade` |
| 按 `docs/deploy.md` 的命令备份：备份文件 0600；备份里的密钥目录 0700、文件 0600，属主 uid 10001（`eos`） | `backup` |
| 删卷、恢复到新卷：权限、指纹不变，凭据读得出来 | `restore` |
| 设上另一把 `EOS_MASTER_KEY`：doctor 列出 `deepseek` 要重新录入，写明去掉 `EOS_MASTER_KEY` 就能读回来；密钥文件没被改动 | `switchToEnv` |
| 去掉 `EOS_MASTER_KEY`：又能读出凭据 | `switchBack` |
| 按 `docs/deploy.md`「把密钥和数据分开放」把密钥移到 `EOS_MASTER_KEY`、删掉文件：指纹不变，凭据读得出来，不再生成文件 | `moveToEnv` |

- 「把密钥和数据分开放」第 1 步的管道是原样运行的，只是把输出追加到一个临时文件，而不是仓库目录下的 `.env`。
- `switchToEnv` 时 `deepseek` 读不出来，平台不启动（容器会重启），所以这一步用 `docker compose run` 运行 doctor。

## deploy-e2e-report.json

按用户实际的用法跑：`.env` 里没有 `EOS_MASTER_KEY`；第一次启动后经凭据接口保存 `deepseek`，去掉环境变量里的 `DEEPSEEK_API_KEY` 重建容器，再跑一个真实任务。本环境的模型 key 由出网代理注入，脚本存进凭据的是占位值。

13 项核对全部为 true，其中和这次改动直接相关的：

- 经凭据接口存进了模型 key（200）。
- doctor：「凭据主密钥：平台自动生成，存在 /data/secrets/master-key」，「DeepSeek API key：来自凭据存储」。
- 任务运行、dsh 在跑时，以 `eos-check`、`eos-agent` 读密钥文件都是 Permission denied（`keyFileReads`）。
- 任务 `t2612040752183ba` 完成；检查命令以 `eos-check` 运行；down 再 up 之后任务和 worktree 都在。
