// 截图：Git 令牌和代码托管两个页签，压力数据（scripts/stress-fixture.ts）4 种宽度 × 亮/暗，空数据 1440/390。用法：NODE_PATH=/opt/node-tools/node_modules node --import tsx docs/e2e/settings-git-forge/shots.mts（先 npm run build:web）
import { mkdirSync, mkdtempSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NOON, serveStress } from '/home/user/Eos-workbench/scripts/stress-fixture.ts'
const { chromium } = createRequire('/opt/node-tools/node_modules/')('playwright')
const out = '/home/user/Eos-workbench/docs/e2e/settings-git-forge/shots'
mkdirSync(out, { recursive: true })
const b = await chromium.launch()
for (const data of ['stress', 'empty'] as const) {
  const { base, close } = await serveStress(mkdtempSync(join(tmpdir(), 'eos-shots-')), { empty: data === 'empty' })
  for (const [name, hash, ready] of [['git', '#/settings/git', 'section[aria-label="Git 令牌"]'], ['forge', '#/settings/forge', 'section[aria-label="代码托管"]']] as const)
    for (const w of [1920, 1440, 1024, 390])
      for (const scheme of ['light', 'dark']) {
        if (data === 'empty' && w !== 1440 && w !== 390) continue
        const ctx = await b.newContext({ viewport: { width: w, height: 900 }, colorScheme: scheme, deviceScaleFactor: 1 })
        const p = await ctx.newPage()
        await p.clock.setFixedTime(new Date(NOON))
        await p.goto(`${base}/${hash}`)
        await p.locator(ready).waitFor()
        await p.waitForLoadState('networkidle')
        await p.waitForTimeout(400)
        await p.screenshot({ path: join(out, `${data}-${name}-${w}-${scheme}.png`), fullPage: true })
        await ctx.close()
      }
  close()
}
await b.close()
