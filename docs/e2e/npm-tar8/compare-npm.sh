#!/bin/bash
# 原版 npm 和打补丁的 npm 跑同一组命令，比较结果（compare-npm.txt 由它生成）。要联网（registry、nodejs.org）。
# 用法：compare-npm.sh <原版 npm 目录> <打补丁的 npm 目录> <只换 tar、不打补丁的 npm 目录> <输出目录>
# npm 目录是解开的 npm tgz（里面有 bin/npm-cli.js）；三份都要先准备好（install.sh 的步骤去掉补丁就是第三份）。
set -u
ORIG=$1 PATCHED=$2 SWAPONLY=$3 OUT=$4
SMOKE=$(cd "$(dirname "$0")/../../../deploy/npm-tar8" && pwd)/smoke.sh
rm -rf "$OUT" && mkdir -p "$OUT"

run() { # <npm 目录> <输出目录>
  local NPMDIR=$1 D=$2
  mkdir -p "$D" && cd "$D"
  npm() { node "$NPMDIR/bin/npm-cli.js" "$@"; }
  export npm_config_cache=$D/cache npm_config_fund=false npm_config_audit=false npm_config_update_notifier=false
  step() { echo "$1: exit=$2" >> "$D/summary.txt"; }
  # 打包：带 bin、.gitignore、多层目录
  mkdir -p pkg/bin pkg/lib/deep && cd pkg
  printf '{"name":"demo-pkg","version":"1.0.0","bin":{"demo":"./bin/demo.js"}}\n' > package.json
  printf '#!/usr/bin/env node\nconsole.log("demo ok")\n' > bin/demo.js; chmod 755 bin/demo.js
  echo 'module.exports=1' > lib/deep/a.js; echo 'x' > .gitignore; echo 'readme' > README.md
  npm pack >/dev/null 2>&1; step pack $?
  sha512sum demo-pkg-1.0.0.tgz | cut -d' ' -f1 > "$D/pack.sha"
  tar tvzf demo-pkg-1.0.0.tgz > "$D/pack.list"
  npm pack --dry-run --json 2>/dev/null > "$D/pack.json"; step pack-json $?
  git init -q && git add -A && git -c user.email=e2e@localhost -c user.name=e2e commit -qm init; cd ..
  # 安装：registry 的包（有 bin、文件多、带 scope）、本地 tgz、git 依赖
  mkdir app && cd app && printf '{"name":"app","version":"1.0.0"}\n' > package.json
  npm install is-number@7.0.0 semver@7.6.3 @types/node@22.10.0 rimraf@5.0.10 ../pkg/demo-pkg-1.0.0.tgz >/dev/null 2>&1; step install $?
  npm install "git+file://$D/pkg" --no-save >/dev/null 2>&1; step install-git $?
  rm -rf node_modules; npm ci >/dev/null 2>&1; step ci $?
  (find node_modules -path node_modules/.package-lock.json -prune -o -printf '%M %s %P\n' | grep -v '^l' | sort) > "$D/tree.txt"
  ./node_modules/.bin/demo > "$D/bin.out" 2>&1; step bin $?
  node -e "require('semver');require('rimraf');console.log(require('is-number')(1))" > "$D/require.out" 2>&1; step require $?
  rm -rf node_modules; npm ci --offline >/dev/null 2>&1; step ci-offline $?
  # npm diff：registry 的两个版本；和 node_modules 里装的版本比（libnpmdiff 自己打包 node_modules 里的目录）
  npm diff --diff=is-number@6.0.0 --diff=is-number@7.0.0 > "$D/diff.out" 2>/dev/null; step diff $?
  npm diff --diff=is-number@6.0.0 > "$D/diff-local.out" 2>/dev/null; step diff-local $?
  cd ..
  # node-gyp：下载 Node 头文件
  node "$NPMDIR/node_modules/node-gyp/bin/node-gyp.js" install --devdir "$D/gyp" >/dev/null 2>&1; step node-gyp-install $?
  (cd "$D/gyp" && find . -type f | sort | head -2000 | xargs sha256sum) > "$D/gyp.sums" 2>/dev/null
  # 出错的输入
  mkdir bad && cd bad && printf '{"name":"b","version":"1.0.0"}\n' > package.json
  head -c 150 ../pkg/demo-pkg-1.0.0.tgz > mid.tgz
  timeout 60 node "$NPMDIR/bin/npm-cli.js" install ./mid.tgz > mid.out 2>&1; rc=$?; step "install-truncated-middle（$(grep -m1 -o 'unexpected end of file' mid.out)）" $rc
  rm -rf node_modules package-lock.json
  head -c $(($(stat -c %s ../pkg/demo-pkg-1.0.0.tgz) - 3)) ../pkg/demo-pkg-1.0.0.tgz > trailer.tgz
  timeout 60 node "$NPMDIR/bin/npm-cli.js" install ./trailer.tgz > trailer.out 2>&1; rc=$?; step "install-missing-gzip-trailer（$(grep -m1 -o 'unexpected end of file' trailer.out)）" $rc
  mkdir ../ci-bad && cd ../ci-bad && cp ../app/package.json .
  node -e "const f=require('fs');const d=JSON.parse(f.readFileSync('../app/package-lock.json'));d.packages['node_modules/is-number'].integrity='sha512-'+'A'.repeat(86)+'==';f.writeFileSync('package-lock.json',JSON.stringify(d,null,2))"
  timeout 120 node "$NPMDIR/bin/npm-cli.js" ci --cache "$D/cache-empty" > ci.out 2>&1; rc=$?; step "ci-bad-integrity（$(grep -m1 -o EINTEGRITY ci.out)）" $rc
  cd "$D"
  # 冒烟脚本
  mkdir -p shim && printf '#!/bin/sh\nexec node %s/bin/npm-cli.js "$@"\n' "$NPMDIR" > shim/npm && chmod +x shim/npm
  PATH="$D/shim:$PATH" timeout 300 bash "$SMOKE" > smoke.out 2>&1; step smoke $?
}

run "$ORIG" "$OUT/orig"
run "$PATCHED" "$OUT/patched"
(
  mkdir -p "$OUT/swaponly/shim" && printf '#!/bin/sh\nexec node %s/bin/npm-cli.js "$@"\n' "$SWAPONLY" > "$OUT/swaponly/shim/npm" && chmod +x "$OUT/swaponly/shim/npm"
  PATH="$OUT/swaponly/shim:$PATH" timeout 300 bash "$SMOKE" > "$OUT/swaponly/smoke.out" 2>&1
  echo "smoke: exit=$?" > "$OUT/swaponly/summary.txt"
)

cd "$OUT"
echo "# 原版 npm（$(node -p "require('$ORIG/package.json').version")，tar $(node -p "require('$ORIG/node_modules/tar/package.json').version")）和打补丁的 npm（tar $(node -p "require('$PATCHED/node_modules/tar/package.json').version")），本机 Node $(node -v)"
echo "## 各步退出码"
paste -d'|' orig/summary.txt patched/summary.txt | sed 's/^/原版 /; s/|/ ｜ 打补丁 /'
echo "只换 tar、不打补丁的 npm：$(cat swaponly/summary.txt)"
echo "## 输出逐字节比较"
for f in pack.sha pack.list pack.json tree.txt bin.out require.out diff.out diff-local.out gyp.sums; do
  if cmp -s "orig/$f" "patched/$f"; then echo "相同 $f（$(wc -l < "patched/$f") 行）"; else echo "不同 $f"; fi
done
echo "gyp.sums 是下载的头文件按路径排序后前 2000 个文件的 sha256"
