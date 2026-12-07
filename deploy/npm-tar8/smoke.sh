#!/usr/bin/env bash
# npm 换成 tar 8 之后的冒烟（不联网）：Dockerfile 在打完补丁后运行，镜像建出来之前就拦下坏掉的 npm。
# 覆盖 npm 用到 tar 的几条路径：npm pack（打包）、npm install <tgz> 和 npm ci（解包）、npm diff（libnpmdiff 读 tarball）。
# 联网的路径（从 registry 装包、node-gyp 下载头文件）不在这里，见 README.md。
set -euo pipefail
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export npm_config_cache="$work/cache" npm_config_audit=false npm_config_fund=false npm_config_update_notifier=false npm_config_offline=true
cd "$work"

# 打包：带一个 bin（装的时候 npm 给它加可执行位，下面运行它）
mkdir -p pkg/bin pkg/lib
printf '{"name":"smoke-pkg","version":"1.0.0","bin":{"smoke":"bin/smoke.js"},"files":["bin","lib"]}\n' > pkg/package.json
printf '#!/usr/bin/env node\nconsole.log("smoke ok")\n' > pkg/bin/smoke.js
echo 'module.exports = 1' > pkg/lib/index.js
(cd pkg && npm pack --silent > /dev/null)
[ "$(tar -tzf pkg/smoke-pkg-1.0.0.tgz | sort | tr '\n' ' ')" = 'package/bin/smoke.js package/lib/index.js package/package.json ' ]
[ "$(cd pkg && npm pack --dry-run --json | node -p 'JSON.parse(require("fs").readFileSync(0)).at(0).entryCount')" = 3 ]

# 第二个版本，给 npm diff 用
cp -r pkg pkg2
sed -i 's/"1.0.0"/"1.0.1"/' pkg2/package.json
echo 'module.exports = 2' > pkg2/lib/index.js
(cd pkg2 && npm pack --silent > /dev/null)

# 解包：npm install 一个 tgz，再删掉 node_modules 按 lockfile 用 npm ci 装一次
mkdir app
printf '{"name":"app","version":"1.0.0","private":true}\n' > app/package.json
(cd app && npm install --silent ../pkg/smoke-pkg-1.0.0.tgz)
[ "$(app/node_modules/.bin/smoke)" = "smoke ok" ]
rm -rf app/node_modules
(cd app && npm ci --silent)
[ "$(app/node_modules/.bin/smoke)" = "smoke ok" ]
[ "$(cd app && node -p 'require("smoke-pkg/lib/index.js")')" = 1 ]

# libnpmdiff：比较两个 tgz
npm diff --diff=./pkg/smoke-pkg-1.0.0.tgz --diff=./pkg2/smoke-pkg-1.0.1.tgz > diff.out
grep -q '^+module.exports = 2$' diff.out
echo "npm（tar $(node -p 'require("/usr/local/lib/node_modules/npm/node_modules/tar/package.json").version')）冒烟通过：pack、install、ci、diff"
