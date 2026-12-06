// 改进详情页（#/improve/<id>）的浏览器核对，不调用模型：用 scripts/workbench-fixture.ts 摆好的数据起服务（里面有一条理由很长的提案 #1），
// 核对宽屏下一行文字不会太长（内容列有最大宽度）、「建议改动」这个标题，并截图（亮暗色 × 1920/1440/1024/390），每个宽度跑共用的布局断言（scripts/lib/layout-check.ts）。
// 用法：node --import tsx scripts/improve-page-web-e2e.ts <输出目录>（先 npm run build:web）
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { layoutProblems, WIDTHS } from './lib/layout-check.ts'

// Playwright 用环境里预装的那份（NODE_PATH 指向它），不装进项目依赖，所以这里不做类型检查。
const require = createRequire(import.meta.url)
const { chromium } = require('playwright') as { chromium: { launch: (o?: unknown) => Promise<any> } }

const ROOT = join(import.meta.dirname, '..')
const out = process.argv[2]
if (out === undefined) throw new Error('用法：improve-page-web-e2e.ts <输出目录>')
mkdirSync(out, { recursive: true })

const codeState = (): { commit?: string; uncommitted?: string[] } => {
  try {
    const git = (...a: string[]) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const uncommitted = git('status', '--porcelain', '-z', '--no-renames', '--untracked-files=all')
      .split('\0')
      .filter(Boolean)
      .map(l => l.slice(3))
    return { commit: git('rev-parse', 'HEAD').trim(), uncommitted }
  } catch {
    return {}
  }
}
const atStart = codeState()

const port = 43943
const base = `http://127.0.0.1:${port}`
let server: ChildProcess | undefined
process.on('exit', () => server?.kill('SIGKILL'))
await new Promise<void>((resolve, reject) => {
  let output = ''
  const p = spawn(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts', 'workbench-fixture.ts'), mkdtempSync(join(tmpdir(), 'eos-improve-')), '--serve', String(port)], { cwd: ROOT })
  server = p
  const on = (c: Buffer) => {
    output += c.toString()
    if (output.includes(base)) resolve()
  }
  p.stdout.on('data', on)
  p.stderr.on('data', on)
  p.on('exit', c => reject(new Error(`数据服务退出了（${c}）：${output}`)))
})

const checks: Record<string, boolean> = {}
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks[name] = ok
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`)
}
const errors: string[] = []
const shots: string[] = []
const browser = await chromium.launch()

/** 内容列最宽多少像素：一行中文大约 50 个字，差异里一行代码大约 100 个字符 */
const MAX = 880

for (const scheme of ['light', 'dark'] as const)
  for (const width of WIDTHS) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, colorScheme: scheme })
    const page = await context.newPage()
    page.on('pageerror', (e: Error) => errors.push(`${width} ${scheme} pageerror: ${e.message}`))
    page.on('console', (m: any) => m.type() === 'error' && errors.push(`${width} ${scheme} console: ${m.text()}`))
    await page.goto(`${base}/#/improve/1`)
    await page.getByRole('heading', { name: '提案 #1' }).waitFor()
    await page.waitForTimeout(300)
    if (scheme === 'light') {
      // 理由那一段：最长的一行有多宽
      const layout = await page.evaluate(() => {
        const column = document.querySelector('.improve.proposal')!.getBoundingClientRect()
        const panels = [...document.querySelectorAll('.improve.proposal .panel')].map(e => Math.round(e.getBoundingClientRect().width))
        const reason = document.querySelector('.proposal .rationale')!
        const range = document.createRange()
        range.selectNodeContents(reason)
        const line = Math.max(...[...range.getClientRects()].map(r => Math.round(r.width)))
        return { column: Math.round(column.width), panels, line, scroll: document.documentElement.scrollWidth, vw: innerWidth }
      })
      check(
        `${width} 宽：内容列最宽 ${MAX}px，理由一行不超过它（窄屏照旧占满、不横向滚动）`,
        layout.column <= MAX && layout.panels.every((w: number) => w <= MAX) && layout.line <= MAX && layout.scroll <= layout.vw,
        layout,
      )
      const headings = await page.locator('.improve.proposal h2').allInnerTexts()
      check(`${width} 宽：差异那一块的标题是「建议改动」`, headings.includes('建议改动') && !headings.some((h: string) => h.startsWith('改动（')), headings)
    }
    const problems = await layoutProblems(page)
    check(`布局 ${width} ${scheme}：没有溢出、一字一行、横向滚动`, problems.length === 0, problems.slice(0, 6))
    if (scheme === 'light' && width === 1440) {
      // 证据跳到任务详情里对应的节点：地址带上 ?node=<节点>（格式见任务详情页：#/tasks/<任务>?node=&call=&step=）
      const link = page.locator('ul.signals a', { hasText: 't-0149' })
      const href = await link.getAttribute('href')
      check('证据的链接带上节点：#/tasks/t-0149?node=review', href === '#/tasks/t-0149?node=review', href)
      await link.click()
      await page.waitForURL(/#\/tasks\/t-0149/)
      // 等任务页自己的内容（任务的需求「任务日志下载改成流式」），不拿改进详情页上本来就有的任务号当证据
      const landed = await page
        .getByText('任务日志下载改成流式')
        .first()
        .waitFor({ timeout: 10_000 })
        .then(() => true)
        .catch(() => false)
      check('点证据打开任务详情页，地址带着节点', page.url().endsWith('#/tasks/t-0149?node=review') && landed && (await page.locator('.improve.proposal').count()) === 0, page.url())
      await page.goto(`${base}/#/improve/1`)
      await page.getByRole('heading', { name: '提案 #1' }).waitFor()
    }
    const file = `improve-${scheme}-${width}.png`
    await page.screenshot({ path: join(out, file), fullPage: true })
    shots.push(file)
    await context.close()
  }
await browser.close()

const atEnd = codeState()
const ok = Object.values(checks).every(Boolean) && errors.length === 0
writeFileSync(join(out, 'report.json'), JSON.stringify({ ok, ...atStart, ...(atEnd.commit !== atStart.commit ? { commitAtEnd: atEnd.commit } : {}), checks, errors, shots }, null, 1))
console.log(JSON.stringify({ ok, failed: Object.keys(checks).filter(k => !checks[k]), errors }, null, 1))
process.exit(ok ? 0 : 1)
