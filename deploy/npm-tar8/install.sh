#!/usr/bin/env bash
# 把镜像里 npm 自带的 tar 7 换成 tar 8，并给 npm 里用到 tar 的代码打补丁（Dockerfile 的 base 阶段调用）。
# 为什么：tar 7 有二十多条高危漏洞，修复只在 tar 8；tar 8 改了 API，npm（截至 11.21.3、12.2.3）还按 tar 7 的 API 写，
# 只换 tar 会让 npm install、npm pack 失败，所以同时改 npm 里调用 tar 的 8 个文件。来源和对照结果见 README.md。
# 用法：install.sh <tar 8 的 tgz>（已按 sha512 校验过）。补丁打不上（例如 npm 升级后代码变了）时失败，镜像构建随之失败。
set -euo pipefail
tgz=$1
here=$(cd "$(dirname "$0")" && pwd)
npm_dir=/usr/local/lib/node_modules/npm
[ "$(node -p "require('$npm_dir/package.json').version")" = "${NPM_VERSION:?}" ] || { echo "npm 版本不是 $NPM_VERSION，补丁按它写" >&2; exit 1; }

# tar 8 没有依赖。npm 里只有 tar 用的 chownr、yallist、@isaacs/fs-minipass 一起删掉（minizlib 还被 npm-registry-fetch、minipass-fetch 用，保留）
rm -rf "$npm_dir/node_modules/tar" "$npm_dir/node_modules/chownr" "$npm_dir/node_modules/yallist" "$npm_dir/node_modules/@isaacs/fs-minipass"
mkdir "$npm_dir/node_modules/tar"
tar -xzf "$tgz" -C "$npm_dir/node_modules/tar" --strip-components=1 --no-same-owner
# 剩下的包都不能再依赖删掉的那几个（各自 node_modules 下自带一份的除外）
node "$here/check-deps.cjs" "$npm_dir"

# git apply 在 npm 目录（不是 git 仓库）里按普通补丁应用；任何一处对不上就整份不改并报错
for p in "$here"/*.patch; do
  git -C "$npm_dir" apply --verbose "$p"
done
