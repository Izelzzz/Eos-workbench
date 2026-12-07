# npm 用 tar 8（deploy/npm-tar8/）的证据

镜像里 npm 11.21.2 自带的 tar 换成了 tar 8.1.4，npm 调用 tar 的代码打了补丁（`deploy/npm-tar8/`）。这里是对照、镜像里的实测、镜像扫描和一次真实模型的部署 E2E。

所有镜像都在一个出网要经 TLS 代理的构建环境里构建，apt 只能走 https。构建用的是一份没有提交的 Dockerfile，它和仓库里的 `Dockerfile` 只差一处：apt 源改成 https，并临时信任代理的根证书（装完即删）。其余步骤，包括替换 tar、打补丁和冒烟，都和仓库里的一样。

| 文件 | 内容 |
|---|---|
| `compare-npm.sh`、`compare-npm.txt` | 原版 npm、打补丁的 npm、只换 tar 不打补丁的 npm 跑同一组命令。前两者：各步退出码一致（只缺 gzip 末尾 3 字节的本地 tgz 一项不同，见 `deploy/npm-tar8/README.md`「已知的行为差异」；integrity 不符一项两边都打印 EINTEGRITY 后在重试中被 `timeout 120` 结束，退出码都是 124）；`npm pack` 的 tgz、装出的文件树、`npm diff` 输出、`node-gyp install` 下载的头文件逐字节相同。只换 tar 不打补丁的 npm 冒烟失败。在本机 Node 22 上运行，没有调用模型 |
| `eos-agent-npm.sh`、`eos-agent-npm.txt` | 在构建出的镜像里以 eos-agent 运行：从 registry `npm install`、`npm ci`、`npm test`、`npm pack`、装上刚打的 tgz 并运行它的 bin、`npm diff`、node-gyp 下载头文件并编译一个原生模块。全部成功。npm 目录里只剩 `tar`（8.1.4）和 `minizlib`，`chownr`、`yallist` 已删 |
| `image-probe.txt` | CI 用的依赖探针（`.github/scripts/image-probe.ts`）：以 eos-agent、断网运行 18 条检查，包括 tar 是 8.x 和 `deploy/npm-tar8/smoke.sh`，全部通过 |
| `trivy-scan.txt` | 和 CI 一样的 Trivy（0.76.2，按 digest 锁定）和参数，漏洞库在扫描当天（2026-12-07）下载（文件里只有下载时的日志行）。豁免只剩 undici 的 4 条，没有 tar 的豁免；`Total: 0 (HIGH: 0, CRITICAL: 0)` |
| `build-tar8-step.txt` | 一次不走缓存的构建里替换 tar 那一步的输出：tar 8.1.4 的 sha512 校验通过、8 个文件的补丁全部打上、冒烟通过。部署 E2E 的构建日志里这一步是缓存（CACHED） |
| `e2e-report.json`、`e2e-run.log` | `scripts/deploy-e2e.ts` 用真实模型（DeepSeek）跑一次，11 项核对全部为 true |

## 部署 E2E

- 运行：`DEEPSEEK_API_KEY=<key> EOS_E2E_COMPOSE_FILES=<覆盖文件> node --import tsx scripts/deploy-e2e.ts`。覆盖文件没有提交，内容是：用 host 网络，经出网代理访问模型，信任代理的根证书，用上面那份 Dockerfile 构建。
- 报告里的提交是 `5eb7a2d`，`uncommitted` 为空。之后 `deploy/npm-tar8/check-deps.cjs` 改成了 ES 模块 `check-deps.mjs`（CI 的 lint 不允许 `require()`），逻辑没变。改后重新构建了镜像：`build-tar8-step.txt` 和 `image-probe.txt` 是改后的结果；真实模型的 E2E 没有重跑。
- 示例仓库依赖 `is-number@7.0.0`。`pretest` 先 `npm install`（要从 registry 下载 tarball 再解开），装好后按运行的用户记一个标记文件。
- `testUsers` 是 `eos-agent` 和 `eos-check`，`agentRanNpmTest` 为 true：agent 在沙箱里自己跑过 `npm test`，其中的 `npm install` 用的是镜像里打过补丁的 npm，装上了依赖。平台的检查命令（eos-check）也跑了一次。
- 任务 `t261207150514ic9` 的状态是 done（mini 工作流）。worktree 里 `npm test` 5 个测试全过；down 再 up 之后，任务和 worktree 都还在。
