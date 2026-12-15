# Eos 平台镜像：Ubuntu 24.04 + Node 24 + git + bubblewrap，外加 agent 跑任务常用的 Python 3 和编译工具链。
# 执行器运行环境里有什么、仓库的依赖怎么装，见 docs/deploy.md「执行器环境」。

FROM node:24.22.3-bookworm-slim AS node

FROM ubuntu:24.04 AS base
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && ln -s ../lib/node_modules/corepack/dist/corepack.js /usr/local/bin/corepack \
 && corepack enable \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates git bubblewrap \
      python3 python3-venv python3-pip build-essential pkg-config \
 && rm -rf /var/lib/apt/lists/*
# Node 镜像自带的 npm 11.19.1 打包的 undici、brace-expansion 有已修复的高危漏洞（CI 的 Trivy 扫描会拦），换成修好的版本。
# agent 跑任务时也用这个 npm。先下载、按 registry 记录的 sha512 校验再装（和 package-lock.json 一样锁住内容）。
# CI（ci.yml）里用的是 Node 自带的 npm，两边的 npm 版本不同；改这里的版本时一起看 CI 要不要跟。extra_ca 的用法见下面 build 阶段。
ARG NPM_VERSION=11.21.2
ARG NPM_SHA512=7HPApk+AflMUavSseL1Pm6CnYqMIHk53x+KmuhqmTDqPkjPMgxIpTPcTqsE91EKNw4gFBJV9fnXiSdGm1DXq9A==
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    cd /tmp && npm pack --silent "npm@${NPM_VERSION}" > /dev/null \
 && echo "${NPM_SHA512}" | base64 -d | od -An -tx1 -v | tr -d ' \n' > npm.sha512 \
 && echo "$(cat npm.sha512)  npm-${NPM_VERSION}.tgz" | sha512sum -c - \
 && npm install -g --no-audit --no-fund "./npm-${NPM_VERSION}.tgz" \
 && rm -f "npm-${NPM_VERSION}.tgz" npm.sha512 && npm cache clean --force
# npm 自带的 tar 7 有高危漏洞，修复只在 tar 8；npm 还没有用 tar 8 的发布版。换成 tar 8，并给 npm 里调用 tar 的代码打补丁
# （deploy/npm-tar8/，来源和验证见那里的 README.md）。下载、校验 sha512 的做法同上；补丁打不上或冒烟不过时构建失败。
# 升级 NPM_VERSION 时：新版 npm 已经用 tar 8 的话删掉这一段和 deploy/npm-tar8/；否则按新版重做补丁。
ARG TAR_VERSION=8.1.4
ARG TAR_SHA512=ECla8hXoVFtWxeDk4vZe7841EcAwLBP+W6YqKHZ95O+GEiyw5xI94UF6fKe4jTg+fa+njyf2iaBLtpn3zzPx/g==
COPY deploy/npm-tar8/install.sh deploy/npm-tar8/check-deps.mjs deploy/npm-tar8/smoke.sh deploy/npm-tar8/*.patch /tmp/npm-tar8/
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    cd /tmp && npm pack --silent "tar@${TAR_VERSION}" > /dev/null \
 && echo "${TAR_SHA512}" | base64 -d | od -An -tx1 -v | tr -d ' \n' > tar.sha512 \
 && echo "$(cat tar.sha512)  tar-${TAR_VERSION}.tgz" | sha512sum -c - \
 && NPM_VERSION="${NPM_VERSION}" bash /tmp/npm-tar8/install.sh "/tmp/tar-${TAR_VERSION}.tgz" \
 && bash /tmp/npm-tar8/smoke.sh \
 && rm -rf /tmp/npm-tar8 "tar-${TAR_VERSION}.tgz" tar.sha512 && npm cache clean --force

FROM base AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY vendor ./vendor
# 可选的 build secret extra_ca：构建机在会解开 TLS 的代理后面时，传入代理的根证书（docker build --secret id=extra_ca,src=<证书>）。
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    npm ci --no-audit --no-fund
COPY . .
RUN npm run build:web
# typescript 只用来做类型检查（开发依赖），平台运行时用不到（tsx 不依赖它）；它带的 Go 编译器二进制有已修复的高危漏洞
# （CI 的 Trivy 扫描会拦），不放进运行镜像
RUN rm -rf node_modules/typescript node_modules/@typescript node_modules/.bin/tsc

FROM base
# 平台、检查命令、agent 各一个用户（docs/adr/006-docker-deployment.md）：平台 eos；检查命令 eos-check，读不到平台和 dsh 进程的环境；
# dsh 和 agent 用 eos-agent，读不到平台进程的环境（主密钥）。
# 共用组 eos-work 让检查命令和 agent 能写 worktree；eos-dsh 让平台和 dsh 共用 dsh 的数据目录（检查命令不在里面）。
# 数据目录 /data 是卷，第一次启动时由 Docker 按镜像里的属主创建。
RUN groupadd --gid 10010 eos-work \
 && groupadd --gid 10011 eos-dsh \
 && useradd --create-home --uid 10001 --shell /bin/bash --groups eos-work,eos-dsh eos \
 && useradd --create-home --uid 10002 --shell /usr/sbin/nologin --groups eos-work eos-check \
 && useradd --create-home --uid 10003 --shell /bin/bash --groups eos-work,eos-dsh eos-agent \
 && mkdir -p /data/repos && chown -R eos:eos /data
COPY --from=build --chown=root:root /app /app
COPY --chown=root:root --chmod=755 deploy/eos deploy/git /usr/local/bin/
WORKDIR /app
# 不设 NODE_ENV：dsh 把平台的环境传给 agent，NODE_ENV=production 会让 agent 的 npm install 不装 devDependencies。
ENV EOS_HOME=/data EOS_CHECK_USER=eos-check EOS_AGENT_USER=eos-agent
# dsh 经 deploy/dsh-launch.mjs 启动：先清掉平台切换用户用的能力。
ENV EOS_DSH_LAUNCHER=/app/deploy/dsh-launch.mjs
# agent 在 Landlock 下能写 /tmp。平台和 dsh 会加载的缓存不能放在那里，否则 agent 能往里放代码、在沙箱外运行：
# 关掉平台 tsx 的编译缓存和 Node 的字节码缓存（dsh 会打开它，默认放在 /tmp）；dsh 的 native 模块缓存放到家目录（agent 写不了）：
# 这里是平台自己的一份，dsh 以 eos-agent 运行时由 deploy/dsh-launch.mjs 改到 eos-agent 的家目录，平台不加载 eos-agent 能写的那份。
ENV TSX_DISABLE_CACHE=1 NODE_DISABLE_COMPILE_CACHE=1 NARB_NATIVE_CACHE_DIR=/home/eos/.cache/native-addons
# 反过来，agent 装依赖时用的 npm、pip、corepack 缓存要放在 agent 能写的地方（家目录在沙箱里不可写），由 deploy/eos 按 agent 的用户设。
# 这里不设：镜像的 ENV 对容器里所有用户都生效，几个用户共用一个缓存目录时，先建目录的用户会挡住后面的用户（EACCES）。
# 不设 XDG_CACHE_HOME：dsh 自己（沙箱外）也按它找缓存目录（例如 libreoffice-kit），不能指到 agent 能写的地方。
# 以 root 启动：eos 命令（deploy/eos）降到 eos，只带着 SETUID、SETGID（切换用户）和 KILL（给别的用户的进程发信号）。
# 进容器执行命令时用 docker compose exec eos eos <命令>；要以平台用户执行别的命令，加 -u eos。
VOLUME /data
EXPOSE 4317
CMD ["eos", "web", "--host", "0.0.0.0"]
