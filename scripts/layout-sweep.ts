// 用压力数据把所有页面扫一遍：每个页面 × 四种宽度 × 亮暗色，跑共用的布局断言（scripts/lib/layout-check.ts）。
// 数据两份：压力数据（超长的标题和理由、几十条、带很多卡片的长对话）和空的数据目录（空状态），见 scripts/stress-fixture.ts。
// 任务详情页（#/tasks/<id>）不在这里：它由新的任务详情页自己的核对接上同样的断言。
// 有问题的页面截图（亮色和暗色），结果写到 <输出目录>/report.json。
// 用法：node --import tsx scripts/layout-sweep.ts <输出目录>（先 npm run build:web）
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { layoutProblems, WIDTHS } from './lib/layout-check.ts'
import { NOON, serveStress } from './stress-fixture.ts'

// Playwright 经 NODE_PATH 找到：本地是环境里预装的那份，CI 是 .github/layout-sweep 里锁定版本的那份。不装进项目依赖，所以这里不做类型检查。
const require = createRequire(import.meta.url)
const { chromium } = require('playwright') as { chromium: { launch: (o?: unknown) => Promise<any> } }

const ROOT = join(import.meta.dirname, '..')
const out = process.argv[2]
if (out === undefined) throw new Error('用法：layout-sweep.ts <输出目录>')
mkdirSync(out, { recursive: true })
const codeState = () => {
  const git = (...a: string[]) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' })
  return {
    commit: git('rev-parse', 'HEAD').trim(),
    uncommitted: git('status', '--porcelain', '--untracked-files=all')
      .split('\n')
      .filter(l => l !== '' && !l.includes(out.replace(`${ROOT}/`, ''))),
  }
}
const atStart = codeState()

/**
 * 要扫的页面。ready：页面真的显示出来时会有的元素（防止地址没对上、退回别的页面却照样被查）；
 * fixed：从这个宽度起是一屏高的固定外壳（文档不能比窗口高）；stressOnly：只在压力数据里有
 */
/** click：显示出来之后先点这些元素（例如展开的行），再查 */
type Page = { name: string; hash: string; ready: string; fixed?: number; stressOnly?: boolean; ignore?: string[]; click?: string }
const PAGES: Page[] = [
  { name: 'workbench', hash: '#/', ready: '#wb-pending', fixed: 900 },
  { name: 'tasks', hash: '#/tasks', ready: 'main h1' },
  { name: 'new', hash: '#/new', ready: 'main form' },
  { name: 'chat-new', hash: '#/chat', ready: 'textarea#chat-say', fixed: 768 },
  { name: 'chat-long', hash: '#/chat/clong', ready: 'section[data-slot=card]', fixed: 768, stressOnly: true },
  { name: 'chat-all', hash: '#/chat/all', ready: '#chat-q' },
  { name: 'chat-archived', hash: '#/chat/archived', ready: '#chat-q' },
  // 没有任务时统计页只有一句「还没有任务。」，没有标题
  { name: 'insights', hash: '#/insights', ready: 'main h1, main p.muted' },
  { name: 'improve', hash: '#/improve', ready: '.improve .panel' },
  { name: 'improve-detail', hash: '#/improve/1', ready: '.improve.proposal', stressOnly: true },
  { name: 'conventions', hash: '#/conventions', ready: 'main h1' },
  { name: 'convention-workflow', hash: '#/conventions/workflow/standard', ready: 'main h1' },
  { name: 'settings-services', hash: '#/settings/services', ready: 'section[aria-label="模型服务"]' },
  { name: 'settings-executors', hash: '#/settings/executors', ready: 'section[aria-label="执行器"]' },
  { name: 'settings-executors-open', hash: '#/settings/executors', ready: 'section[aria-label="执行器"] button[aria-expanded]', click: 'section[aria-label="执行器"] button[aria-expanded]' },
  { name: 'settings-git', hash: '#/settings/git', ready: 'main h1' },
  { name: 'settings-forge', hash: '#/settings/forge', ready: 'main h1' },
]

const browser = await chromium.launch()
const results: { data: string; page: string; width: number; scheme: string; problems: string[] }[] = []
const errors: string[] = []
const shots: string[] = []
for (const data of ['stress', 'empty'] as const) {
  const { base, close } = await serveStress(mkdtempSync(join(tmpdir(), `eos-${data}-`)), { empty: data === 'empty' })
  for (const p of PAGES) {
    if (p.stressOnly === true && data === 'empty') continue
    for (const width of WIDTHS)
      for (const scheme of ['light', 'dark'] as const) {
        const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, colorScheme: scheme })
        const page = await context.newPage()
        await page.clock.setFixedTime(new Date(NOON))
        page.on('pageerror', (e: Error) => errors.push(`${data} ${p.name} ${width} ${scheme} pageerror: ${e.message}`))
        await page.goto(`${base}/${p.hash}`)
        const shown = await page
          .locator(p.ready)
          .first()
          .waitFor({ timeout: 10_000 })
          .then(() => true)
          .catch(() => false)
        if (!shown) {
          results.push({ data, page: p.name, width, scheme, problems: [`页面没有显示出来：等不到 ${p.ready}`] })
          console.log(`FAIL ${data} ${p.name} ${width} ${scheme} 页面没有显示出来`)
          await context.close()
          continue
        }
        if (p.click !== undefined) for (const b of await page.locator(p.click).all()) await b.click()
        await page.waitForLoadState('networkidle')
        await page.waitForTimeout(400)
        const problems = await layoutProblems(page, { fixedShell: p.fixed !== undefined && width >= p.fixed, ...(p.ignore === undefined ? {} : { ignore: p.ignore }) })
        results.push({ data, page: p.name, width, scheme, problems })
        console.log(`${problems.length === 0 ? 'ok  ' : 'FAIL'} ${data} ${p.name} ${width} ${scheme}${problems.length === 0 ? '' : ` ${JSON.stringify(problems.slice(0, 3))}`}`)
        if (problems.length > 0) {
          const file = `${data}-${p.name}-${scheme}-${width}.png`
          // 只截一屏：几十条数据的整页图太大
          await page.screenshot({ path: join(out, file) })
          shots.push(file)
        }
        await context.close()
      }
  }
  close()
}
await browser.close()

const failed = results.filter(r => r.problems.length > 0)
const ok = failed.length === 0 && errors.length === 0
writeFileSync(join(out, 'report.json'), JSON.stringify({ ok, ...atStart, pages: PAGES.map(p => p.name), widths: WIDTHS, checked: results.length, failed, errors, shots }, null, 1))
console.log(JSON.stringify({ ok, checked: results.length, failed: failed.length, errors }, null, 1))
process.exit(ok ? 0 : 1)
