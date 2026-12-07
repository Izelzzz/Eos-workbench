# 镜像里的 npm 用 tar 8

镜像里 npm（`Dockerfile` 的 `NPM_VERSION`，现在是 11.21.2）自带的 tar 换成了 tar 8（`TAR_VERSION`）。npm 里调用 tar 的代码按 tar 8 的 API 打了补丁。这个目录是替换和补丁，读者是升级 npm 或 tar、改这几个文件的人。

## 为什么要打补丁

- npm 自带的 tar 7 有二十多条高危漏洞，修复只在 tar 8。tar 的作者不再给 7.x 出修复。
- npm 现有的发布版都还依赖 tar 7（11.21.3、12.2.3 都是 `tar@^7.5.22`）。
- tar 8 改了 API：`extract`、`list` 返回 Promise，输入从 `input` 传；`create` 返回 web `ReadableStream`；不再提供 Node 流和回调。只换 tar、不改 npm，`npm install` 和 `npm pack` 都会失败。
- npm 的依赖是打包在 npm 里的（bundleDependencies），`overrides` 管不到，所以直接替换目录。

## 文件

| 文件 | 内容 |
|---|---|
| `install.sh` | 换掉 tar，删掉只被 tar 7 用的 `chownr`、`yallist`、`@isaacs/fs-minipass`，再用 `git apply` 打补丁。npm 版本不对或补丁打不上时失败 |
| `check-deps.cjs` | 核对 npm 里剩下的包不再依赖删掉的那几个 |
| `smoke.sh` | 不联网的冒烟：`npm pack`、`npm install <tgz>`、`npm ci`、`npm diff`。`Dockerfile` 在打补丁之后运行，失败时镜像建不出来 |
| `pacote.patch` | 解包（`npm install`、`npm ci`）和打包（`npm pack`、git 依赖）：`lib/fetcher.js`、`lib/dir.js`、`lib/util/tar-create-options.js` |
| `npm-lib.patch` | npm 自己读 tarball 内容的两处：`lib/utils/tar.js`（`npm pack`、`npm publish` 打印的文件清单）、`lib/commands/stage/download.js` |
| `libnpmdiff.patch` | `npm diff`：`lib/tarball.js`、`lib/untar.js` |
| `node-gyp.patch` | 编译原生模块时下载 Node 头文件：`lib/install.js` |

## 补丁的来源

| 补丁 | 来源 |
|---|---|
| `pacote.patch` | 移植自 npm/pacote 的拉取请求「deps: tar@^8.1.1」（提交 `bae6bcb549654f47dad23b432e194b800e5d3e29`，未合并）。它针对 pacote 22，npm 11.21.2 带的是 pacote 21.5.2：pacote 22 才有的 `patchedDependencies` 相关改动没有移植，其余照搬 |
| `npm-lib.patch`、`libnpmdiff.patch`、`node-gyp.patch` | 本仓库自己写的，没有上游版本 |

## 升级 npm 或 tar 时

1. 先看新版 npm 依赖的 tar：已经是 8.x 的话，删掉 `Dockerfile` 里替换 tar 的那一段和这个目录。
2. 还是 7.x 的话，补丁多半打不上，镜像构建会在 `install.sh` 失败。按新版的代码重做补丁：在 npm 的原始目录和改好的目录之间用 `git diff --no-index` 生成，路径相对 npm 目录。
3. 只升级 tar 8 的小版本时，改 `TAR_VERSION` 和 `TAR_SHA512`。`TAR_SHA512` 是 `npm view tar@<版本> dist.integrity` 的值去掉开头的 `sha512-`。冒烟会核对新版本和补丁还能一起用。

## 已知的行为差异

| 情形 | tar 7（原版 npm） | tar 8（打补丁） |
|---|---|---|
| 本地 tarball 只缺 gzip 末尾的校验字段（CRC 和长度），tar 内容完整 | 报 `unexpected end of file` | 照常解开。从 registry 或 lockfile 装的包有 integrity 校验，不受影响；在中间截断的 tarball 两边都报错 |
| 打包（`npm pack`、`npm publish`、git 依赖）时 tar 发出警告 | 打印警告，照常打包 | 打包失败。和上游补丁一致：打包用 `strict: true` |
| `npm ls -g --all` | 正常 | 报 `ELSPROBLEMS`：npm、pacote、libnpmdiff、node-gyp 声明的是 tar 7，装的是 tar 8（`invalid`）。不影响安装和运行 |

## 证据

| 结论 | 证据 |
|---|---|
| 打补丁的 npm 和原版 npm 结果一致：`npm pack` 的 tgz 逐字节相同，`npm install`、`npm ci` 装出的文件（权限、大小）相同，`npm diff` 输出相同，`node-gyp install` 下载的头文件相同；在中间截断的 tarball、integrity 不符时两边都报错 | `docs/e2e/npm-tar8/compare-npm.txt`（由同目录的 `compare-npm.sh` 生成） |
| 镜像里以 eos-agent 运行 `npm install`、`npm ci`、`npm test`、`npm pack`、`npm diff` 和编译原生模块都成功 | `docs/e2e/npm-tar8/eos-agent-npm.txt` |
| 镜像扫描没有 tar 的豁免，0 个 HIGH、CRITICAL | `docs/e2e/npm-tar8/trivy-scan.txt` |
| 部署 E2E（真实模型）：agent 在沙箱里跑的 `npm test` 先 `npm install` 了一个 registry 的包，任务完成 | `docs/e2e/npm-tar8/README.md`、`docs/e2e/npm-tar8/e2e-report.json` |
