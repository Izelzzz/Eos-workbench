set -euo pipefail
echo "user: $(id -un)  npm $(npm --version)  tar $(node -p "require('/usr/local/lib/node_modules/npm/node_modules/tar/package.json').version")"
ls /usr/local/lib/node_modules/npm/node_modules | grep -xE 'tar|chownr|yallist|minizlib' | tr '\n' ' '; echo
d=$(mktemp -d) && cd "$d"
echo '$ npm install（registry，需要解 tarball）'
mkdir app && cd app && printf '{"name":"app","version":"1.0.0","private":true,"scripts":{"test":"node -e \\"require(\x27semver\x27);require(\x27rimraf\x27);console.log(\x27test ok\x27)\\""}}\n' > package.json
npm install --no-audit --no-fund semver@7.6.3 rimraf@5.0.10 is-number@7.0.0 2>&1 | tail -2
ls node_modules | wc -l | xargs echo "installed top-level dirs:"
ls -l node_modules/.bin/rimraf node_modules/rimraf/dist/esm/bin.mjs | sed 's/  */ /g'
echo '$ npm ci'
rm -rf node_modules && npm ci --no-audit --no-fund 2>&1 | tail -1
echo '$ npm test'
npm test 2>&1 | tail -1
echo '$ npm pack（打包一个依赖 registry 包的项目）'
mkdir ../lib && cd ../lib && printf '{"name":"agent-lib","version":"0.1.0","bin":{"agent-lib":"cli.js"},"dependencies":{"is-number":"7.0.0"}}\n' > package.json && printf '#!/usr/bin/env node\nconsole.log(require("is-number")(3))\n' > cli.js
npm pack 2>&1 | grep -E 'filename|total files|integrity'
echo '$ npm install 刚打的 tgz，运行它的 bin'
cd ../app && npm install --no-audit --no-fund ../lib/agent-lib-0.1.0.tgz 2>&1 | tail -1 && ./node_modules/.bin/agent-lib
echo '$ npm diff（registry 两个版本）'
npm diff --diff=is-number@6.0.0 --diff=is-number@7.0.0 | head -3
echo '$ node-gyp：下载 Node 头文件并编译一个原生模块'
mkdir ../native && cd ../native && printf '{"name":"native","version":"1.0.0","gypfile":true}\n' > package.json
printf "{'targets':[{'target_name':'hello','sources':['hello.c']}]}\n" > binding.gyp
printf '#include <node_api.h>\nstatic napi_value Init(napi_env env, napi_value exports){napi_value s;napi_create_string_utf8(env,"native ok",NAPI_AUTO_LENGTH,&s);return s;}\nNAPI_MODULE(NODE_GYP_MODULE_NAME, Init)\n' > hello.c
npm_config_devdir=/tmp/cache/node-gyp npm install --no-audit --no-fund 2>&1 | tail -1
node -p "require('./build/Release/hello.node')"
echo "all ok"
