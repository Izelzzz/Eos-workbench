#!/bin/bash
# usage: run.sh <npm-dir> <out-dir> ; runs a set of npm commands and writes normalized results
set -u
NPMDIR=$1; OUT=$2; rm -rf "$OUT"; mkdir -p "$OUT"; cd "$OUT"
npm() { node "$NPMDIR/bin/npm-cli.js" "$@"; }
export npm_config_cache=$OUT/cache npm_config_fund=false npm_config_audit=false npm_config_update_notifier=false
step() { echo "== $1: exit=$2" >> "$OUT/summary.txt"; }
# 1 pack (with a bin, a .gitignore, nested dirs)
mkdir -p pkg/bin pkg/lib/deep && cd pkg
printf '{"name":"demo-pkg","version":"1.0.0","bin":{"demo":"./bin/demo.js"}}\n' > package.json
printf '#!/usr/bin/env node\nconsole.log("demo ok")\n' > bin/demo.js; chmod 755 bin/demo.js
echo 'module.exports=1' > lib/deep/a.js; echo 'x' > .gitignore; echo 'readme' > README.md
npm pack >/dev/null 2>"$OUT/pack.err"; step pack $?
sha512sum demo-pkg-1.0.0.tgz | cut -d' ' -f1 > "$OUT/pack.sha"
tar tvzf demo-pkg-1.0.0.tgz > "$OUT/pack.list"
npm pack --dry-run --json 2>/dev/null > "$OUT/pack.json"; step pack-json $?
git init -q && git add -A && git -c user.email=a@b -c user.name=t commit -qm init; cd ..
# 2 install: registry packages (bins, many files, scoped), local tgz, git dep
mkdir app && cd app && printf '{"name":"app","version":"1.0.0"}\n' > package.json
npm install is-number@7.0.0 semver@7.6.3 @types/node@22.10.0 rimraf@5.0.10 ../pkg/demo-pkg-1.0.0.tgz >"$OUT/install.out" 2>&1; step install $?
npm install "git+file://$OUT/pkg" --no-save >"$OUT/git.out" 2>&1; step install-git $?
ls node_modules/demo-pkg >/dev/null 2>&1; step git-dep-present $?
rm -rf node_modules; npm ci >"$OUT/ci.out" 2>&1; step ci $?
(find node_modules -path node_modules/.package-lock.json -prune -o -printf '%M %s %P\n' | grep -v '^l' | sort) > "$OUT/tree.txt"
./node_modules/.bin/demo > "$OUT/bin.out" 2>&1; step bin $?
node -e "require('semver');require('rimraf');console.log(require('is-number')(1))" > "$OUT/require.out" 2>&1; step require $?
# 3 offline from cache
rm -rf node_modules; npm ci --offline >/dev/null 2>&1; step ci-offline $?
cd ..
# 4 diff between two registry versions
npm diff --diff=is-number@6.0.0 --diff=is-number@7.0.0 > "$OUT/diff.out" 2>"$OUT/diff.err"; step diff $?
# 5 node-gyp: download node headers
node "$NPMDIR/node_modules/node-gyp/bin/node-gyp.js" install --devdir "$OUT/gyp" >"$OUT/gyp.out" 2>&1; step node-gyp-install $?
(cd "$OUT/gyp" && find . -type f | sort | head -2000 | xargs sha256sum) > "$OUT/gyp.sums" 2>/dev/null
