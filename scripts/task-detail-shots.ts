// 任务详情页的截图和布局核对：每个地址按亮色、暗色和 scripts/lib/layout-check.ts 的四种宽度截整页图，
// 每张图都跑一遍布局核对（横向滚动、内容超出容器、挤成一字一行），记下页面报错。时钟固定在 2026-11-28 中午。
// 结果写进 <输出目录>/report.json，有问题时退出码 1。
// 用法：node --import tsx scripts/task-detail-shots.ts <base-url> <输出目录> <地址>...
// 例如先用 scripts/workbench-fixture.ts --serve 起服务，再截 '#/tasks/t-0142'。
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { layoutProblems, WIDTHS } from './lib/layout-check.ts'

// Playwright 用环境里预装的那份，不装进项目依赖，所以这里不做类型检查。
const require = createRequire(import.meta.url)
const { chromium } = require('playwright') as { chromium: { launch: () => Promise<any> } }

const [base, out, ...hashes] = process.argv.slice(2)
if (base === undefined || out === undefined || hashes.length === 0) throw new Error('用法：task-detail-shots.ts <base-url> <输出目录> <地址>...')
mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const errors: string[] = []
const shots: { file: string; problems: string[] }[] = []
for (const scheme of ['light', 'dark'])
  for (const width of WIDTHS)
    for (const hash of hashes) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: scheme, deviceScaleFactor: 1 })
      page.on('pageerror', (e: Error) => errors.push(String(e)))
      page.on('console', (m: any) => m.type() === 'error' && errors.push(m.text()))
      await page.clock.setFixedTime(new Date('2026-11-28T12:00:00Z'))
      await page.goto(`${base}/${hash}`)
      await page.waitForSelector('[data-stage]', { timeout: 15_000 })
      await page.waitForTimeout(800)
      // 不是固定外壳：任务详情整页滚动。跳过两处：
      // - 画板（React Flow）里的节点和连线按画布坐标摆放，超出画板的部分本来就被裁掉；
      // - 「过程」这一版沿用旧的 trace 树（.trace），它的列宽是旧页面定的，窄时名字列放不下缩进和徽标。任务详情 ③ 换成瀑布图后去掉这一项
      const problems = await layoutProblems(page, { fixedShell: false, ignore: ['.react-flow', '.trace'] })
      const file = `${hash.replace(/[^\w-]/g, '_')}-${scheme}-${width}.png`
      await page.screenshot({ path: join(out, file), fullPage: true })
      shots.push({ file, problems })
      console.log(file, problems.length === 0 ? '布局没有问题' : problems.join('；'))
      await page.close()
    }
await browser.close()
const ok = errors.length === 0 && shots.every(s => s.problems.length === 0)
writeFileSync(join(out, 'report.json'), JSON.stringify({ ok, base, hashes, widths: WIDTHS, errors, shots }, null, 2))
console.log(ok ? '全部通过' : `有问题：页面报错 ${errors.length} 条`)
process.exit(ok ? 0 : 1)
