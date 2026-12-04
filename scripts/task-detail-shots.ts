// 任务详情页的截图：每个地址按亮色、暗色和 1440、390 两种宽度截整页图，记下有没有横向滚动和页面报错。时钟固定在 2026-11-28 中午。
// 用法：node --import tsx scripts/task-detail-shots.ts <base-url> <输出目录> <地址>...
// 例如先用 scripts/workbench-fixture.ts --serve 起服务，再截 '#/tasks/t-0142'。
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

// Playwright 用环境里预装的那份，不装进项目依赖，所以这里不做类型检查。
const require = createRequire(import.meta.url)
const { chromium } = require('playwright') as { chromium: { launch: () => Promise<any> } }

const [base, out, ...hashes] = process.argv.slice(2)
if (base === undefined || out === undefined || hashes.length === 0) throw new Error('用法：task-detail-shots.ts <base-url> <输出目录> <地址>...')
mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const errors: string[] = []
for (const scheme of ['light', 'dark'])
  for (const width of [1440, 390])
    for (const hash of hashes) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: scheme, deviceScaleFactor: 1 })
      page.on('pageerror', (e: Error) => errors.push(String(e)))
      page.on('console', (m: any) => m.type() === 'error' && errors.push(m.text()))
      await page.clock.setFixedTime(new Date('2026-11-28T12:00:00Z'))
      await page.goto(`${base}/${hash}`)
      await page.waitForSelector('[data-stage]', { timeout: 15_000 })
      await page.waitForTimeout(800)
      const [scroll, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
      const name = hash.replace(/[^\w-]/g, '_')
      await page.screenshot({ path: join(out, `${name}-${scheme}-${width}.png`), fullPage: true })
      console.log(name, scheme, width, 'overflow', scroll > inner, [scroll, inner])
      await page.close()
    }
console.log('errors', JSON.stringify(errors))
await browser.close()
