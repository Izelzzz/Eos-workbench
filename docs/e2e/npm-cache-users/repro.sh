#!/usr/bin/env bash
# 复现：同一个容器里两个用户先后从 registry npm install，用镜像默认的 npm 缓存设置（runuser 和 docker exec -u 一样，带着镜像的 ENV）。
# 用法：CA=<代理根证书> repro.sh <镜像>。这里经出网代理访问 registry（--network host、HTTPS_PROXY、NODE_EXTRA_CA_CERTS）。
set -u
image=$1
for order in "eos-agent eos-check" "eos-check eos-agent"; do
  echo "=== 顺序：$order ==="
  docker run --rm --network host --user root -e HTTPS_PROXY -e NODE_EXTRA_CA_CERTS=/ca.crt -v "$CA:/ca.crt:ro" \
    --entrypoint bash "$image" -c '
      echo "umask=$(umask) 镜像 ENV 里的 npm_config_cache=${npm_config_cache:-<未设>}"
      for u in '"$order"'; do
        echo "--- $u：npm install is-number@7.0.0"
        runuser -u "$u" -- bash -c "set -o pipefail; cd \"\$(mktemp -d)\" && echo \"cache=\$(npm config get cache)\" && npm install --no-audit --no-fund is-number@7.0.0 2>&1 | tail -4"
        echo "exit=$?"
      done'
done
