// 工作台页面（web/src/workbench）的浏览器核对，不调用模型：用 scripts/workbench-fixture.ts 摆好的数据起服务，
// 核对首页是工作台、两栏布局、等你处理和进行中的任务、导航的小圆点、跳转，标题很长时区块标题、下拉和菜单的排版（1920/1440/390），并截图（亮暗色 × 1920/1440/390），另和设计稿并排截一张。
// 用法：node --import tsx scripts/workbench-web-e2e.ts <输出目录>（先 npm run build:web）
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
if (out === undefined) throw new Error('用法：workbench-web-e2e.ts <输出目录>')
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

const port = 43941
const base = `http://127.0.0.1:${port}`
let server: ChildProcess | undefined
process.on('exit', () => server?.kill('SIGKILL'))
await new Promise<void>((resolve, reject) => {
  let output = ''
  const p = spawn(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts', 'workbench-fixture.ts'), mkdtempSync(join(tmpdir(), 'eos-wb-')), '--serve', String(port)], { cwd: ROOT })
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
const check = (name: string, ok: boolean) => {
  checks[name] = ok
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`)
}
const errors: string[] = []
const browser = await chromium.launch()
const open = async (width: number, scheme: 'light' | 'dark' = 'light') => {
  const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, colorScheme: scheme })
  const page = await context.newPage()
  await page.clock.setFixedTime(new Date('2026-11-28T12:00:00Z'))
  // 只记工作台页面上的错误：摆好的任务没有真的仓库，点进任务详情后读改动会失败（那是任务详情页，不在这里核对）
  const onWorkbench = () => /#\/$/.test(page.url())
  page.on('pageerror', (e: Error) => onWorkbench() && errors.push(`${width} ${scheme} pageerror: ${e.message}`))
  // 409 是上面故意制造的「别处已经处理过」，不算错误
  page.on('console', (m: any) => m.type() === 'error' && onWorkbench() && !m.text().includes('status of 409') && errors.push(`${width} ${scheme} console: ${m.text()}`))
  await page.goto(`${base}/#/`)
  await page.waitForSelector('[aria-labelledby=wb-active] [data-slot=task-row]')
  await page.waitForTimeout(300)
  return page
}
/** 等页面稳定再截图：连续两次截图一样才保存（颜色、透明度的过渡结束） */
const stableShot = async (target: any, path: string) => {
  let last: Buffer | undefined
  for (let i = 0; i < 20; i++) {
    const shot: Buffer = await target.screenshot()
    if (last !== undefined && shot.equals(last)) return writeFileSync(path, shot)
    last = shot
    await new Promise(r => setTimeout(r, 100))
  }
  throw new Error(`截图一直在变，没有稳定下来：${path}`)
}
const pending = (page: any) => page.locator('[aria-labelledby=wb-pending]')
const active = (page: any) => page.locator('[aria-labelledby=wb-active]')
const shots: string[] = []

// ---- 宽屏 ----
{
  const page = await open(1440)
  const nav = page.getByRole('navigation', { name: '主导航' })
  check('首页 #/ 是工作台，导航当前项是「工作台」', (await nav.locator('a[aria-current="page"]').getAttribute('href')) === '#/')
  check(
    '导航「工作台」的读屏名字带上件数，有小圆点',
    (await nav.locator('a').first().getAttribute('aria-label')) === '工作台，5 件等你处理' && (await nav.locator('[data-slot=waiting-dot]').count()) === 1,
  )
  check(
    '等你处理：5 张卡片，按出现先后（提案、提问、验收、提问、提问）；每张都不淡（没有蒙层，不用先点一下）',
    (await pending(page).locator('#wb-pending').innerText()).replace(/\s+/g, '') === '等你处理5' &&
      JSON.stringify(await pending(page).locator('[data-card] [data-slot=card] p > span:first-child').allInnerTexts()) === JSON.stringify(['提案', '提问', '验收', '提问', '提问']) &&
      (await pending(page)
        .locator('[data-card]')
        .evaluateAll((els: Element[]) => els.map(e => getComputedStyle(e).opacity).join())) === '1,1,1,1,1',
  )
  const names = await active(page).locator('[data-slot=task-row]').allInnerTexts()
  check(
    '进行中的任务：7 个，等你处理的四个在前',
    names.length === 7 && names[0]!.startsWith('修复凭据页在窄屏下溢出') && names[1]!.startsWith('导出任务列表为 CSV') && names[2]!.startsWith('任务列表支持按状态筛选'),
  )
  check('进行中的任务：等你处理的四行有强调色圆点', (await active(page).locator('[data-slot=task-row][data-waiting]').count()) === 4)
  check(
    '进度按工作流节点数分段：带卡点的任务 4 段，其余 3 段',
    (await active(page).locator('[data-slot=task-row]').nth(2).locator('i').count()) === 4 && (await active(page).locator('[data-slot=task-row]').nth(0).locator('i').count()) === 3,
  )
  const left = await pending(page).boundingBox()
  const right = await page.locator('aside').boundingBox()
  check('宽屏：页面只有一屏高，卡片在左栏里自己滚（不把页面撑高）', (await page.evaluate(() => document.documentElement.scrollHeight)) === 900)
  check('宽屏两栏：右栏 600px 宽、在左栏右边、通到页面底', right.width === 600 && right.x > left.x + left.width && right.y === 0 && right.height >= 900)
  await active(page)
    .getByRole('button', { name: /统计页增加按仓库筛选/ })
    .click()
  const pane = page.locator('section[aria-labelledby=wb-pane-title]')
  await pane.getByRole('heading', { name: '统计页增加按仓库筛选' }).waitFor()
  check('点一行任务：右栏原地换成任务详情，地址不变', page.url() === `${base}/#/` && (await active(page).count()) === 0)
  check('详情：焦点在「进行中的任务」返回按钮上', await pane.getByRole('button', { name: '进行中的任务' }).evaluate((b: Element) => b === document.activeElement))
  check(
    '详情：阶段按工作流节点（plan、build、review），正在走的是 review',
    JSON.stringify(await pane.locator('ol[aria-label=阶段] li').allInnerTexts()) === JSON.stringify(['plan', 'build', 'review']) &&
      (await pane.locator('li[aria-current=step]').innerText()) === 'review',
  )
  check(
    '详情：「过程」列出调用，进行中的在最上面，不显示提示词',
    (await pane.getByRole('tabpanel').locator('li').count()) >= 3 &&
      (await pane.getByRole('tabpanel').locator('li').first().innerText()).includes('进行中') &&
      !(await pane.getByRole('tabpanel').innerText()).includes('# 你的角色'),
  )
  await page.screenshot({ path: join(out, 'pane-light-1440.png') })
  await pane.getByRole('tab', { name: '改动' }).click()
  await pane.getByText('insights.js').waitFor()
  check('详情：「改动」显示任务分支上的文件', await pane.getByText('insights.js').isVisible())
  await page.screenshot({ path: join(out, 'pane-diff-light-1440.png') })
  check('详情：「打开完整页面」链到任务页', (await pane.getByRole('link', { name: '打开完整页面' }).getAttribute('href')) === '#/tasks/t-0145')
  await pane.getByRole('button', { name: '进行中的任务' }).click()
  await active(page).waitFor()
  check('详情：返回后回到进行中的任务列表', (await active(page).locator('[data-slot=task-row]').count()) === 7)
  check(
    '详情：返回后焦点回到刚才打开的那一行',
    await active(page)
      .getByRole('button', { name: /统计页增加按仓库筛选/ })
      .evaluate((b: Element) => b === document.activeElement),
  )
  await active(page)
    .getByRole('button', { name: /统计页增加按仓库筛选/ })
    .click()
  await pane.getByRole('link', { name: '打开完整页面' }).click()
  await page.waitForTimeout(200)
  check('详情：点「打开完整页面」到任务页', page.url() === `${base}/#/tasks/t-0145`)
  await page.goto(`${base}/#/`)
  await active(page).getByRole('link', { name: '全部' }).click()
  await page.waitForSelector('table.tasks tbody tr')
  check(
    '「全部」到任务列表 #/tasks，导航当前项是「任务」',
    page.url() === `${base}/#/tasks` && (await page.getByRole('navigation', { name: '主导航' }).locator('a[aria-current="page"]').getAttribute('href')) === '#/tasks',
  )
  await page.context().close()
}

// ---- 窄屏 ----
{
  const page = await open(390)
  const left = await pending(page).boundingBox()
  const right = await page.locator('aside').boundingBox()
  check('窄屏：上下排，进行中的任务在等你处理下面', right.y > left.y + left.height && right.width === 390)
  // 左栏不拉满屏高：两块之间只有留白，没有大片空白
  check('窄屏：两块之间没有大片空白（不超过 80px）', right.y - (left.y + left.height) <= 80)
  check('窄屏：不横向滚动', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  // 窄屏时卡片随整页滚动：滚到第 3 张，标题右边跟着变成「3 / 5」
  await page.evaluate(() => {
    const card = document.querySelectorAll<HTMLElement>('[aria-labelledby=wb-pending] [data-card]')[2]!
    window.scrollTo({ top: card.getBoundingClientRect().top + window.scrollY - 60 })
  })
  await page.waitForTimeout(300)
  check(
    '窄屏：滚动整页时「N / 5」跟着当前那张变',
    (await pending(page)
      .getByRole('button', { name: /^3 \/ 5/ })
      .count()) === 1,
  )
  await page.context().close()
}

// ---- 标题很长的提案（第一张）：区块标题一行；下拉只占左栏、一行省略；上下按钮在它右边；菜单里每件一行 ----
for (const width of [1920, 1440, 390]) {
  const page = await open(width)
  const head = await page.locator('#wb-pending').boundingBox()
  const column = await pending(page).boundingBox()
  const trigger = pending(page).getByRole('button', { name: /^1 \/ 5/ })
  const t = await trigger.boundingBox()
  const up = await pending(page).getByRole('button', { name: '上一件' }).boundingBox()
  const down = await pending(page).getByRole('button', { name: '下一件' }).boundingBox()
  const mid = (b: { y: number; height: number }) => b.y + b.height / 2
  const layout = { head, column, trigger: t, up, down }
  check(
    `${width} 宽：标题很长时「等你处理」一行；下拉一行、不超出左栏；上下按钮在下拉右边、同一高度`,
    head.height < 30 &&
      t.height < 40 &&
      t.x > head.x + head.width &&
      down.x + down.width <= column.x + column.width + 0.5 &&
      up.x >= t.x + t.width &&
      down.x >= up.x + up.width &&
      Math.abs(mid(up) - mid(t)) < 2 &&
      Math.abs(mid(down) - mid(t)) < 2,
  )
  if (!checks[Object.keys(checks).at(-1)!]) console.log(JSON.stringify(layout))
  await trigger.click()
  const items = page.getByRole('menuitem')
  await items.first().waitFor()
  const heights = await items.evaluateAll((els: Element[]) => els.map(e => Math.round(e.getBoundingClientRect().height)))
  const menu = await page.getByRole('menu').boundingBox()
  check(`${width} 宽：菜单里每件一行（长标题省略）、菜单不超出屏幕`, heights.every((h: number) => h === heights[1]) && menu.x >= 0 && menu.x + menu.width <= width)
  if (!checks[Object.keys(checks).at(-1)!]) console.log(JSON.stringify({ heights, menu }))
  if (width === 1920) {
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(out, 'long-title-menu-light-1920.png') })
    shots.push('long-title-menu-light-1920.png')
  }
  await page.context().close()
}

// ---- 截图和布局断言（四种宽度 × 亮暗）：宽屏（≥ 900）是一屏高的固定外壳 ----
for (const scheme of ['light', 'dark'] as const)
  for (const width of WIDTHS) {
    const page = await open(width, scheme)
    const problems = await layoutProblems(page, { fixedShell: width >= 900 })
    check(`布局 ${width} ${scheme}：没有溢出、一字一行、横向滚动${width >= 900 ? '，页面不比窗口高' : ''}`, problems.length === 0)
    if (problems.length > 0) console.log(JSON.stringify(problems.slice(0, 8)))
    const file = `workbench-${scheme}-${width}.png`
    await page.screenshot({ path: join(out, file), fullPage: true })
    shots.push(file)
    await page.context().close()
  }
// 和设计稿并排（亮色 1440，左设计稿、右正式页面）
{
  const a = await open(1440)
  const right: Buffer = await a.screenshot()
  await a.goto(`file://${join(ROOT, 'docs', 'design', 'workbench.html')}`)
  await a.waitForTimeout(500)
  const left: Buffer = await a.screenshot()
  await a.setViewportSize({ width: 1440 * 2 + 24, height: 900 })
  await a.setContent(
    `<body style="margin:0;display:flex;gap:24px;background:#888"><img src="data:image/png;base64,${left.toString('base64')}"><img src="data:image/png;base64,${right.toString('base64')}"></body>`,
  )
  await a.waitForTimeout(100)
  await a.screenshot({ path: join(out, 'vs-design-light-1440.png') })
  shots.push('vs-design-light-1440.png')
  await a.context().close()
}
// ---- 在卡片上处理（会改数据，放在截图之后） ----
{
  const page = await open(1440)
  const trigger = pending(page).getByRole('button', { name: /^1 \/ 5/ })
  check('卡片列：标题右边是「1 / 5」和当前那件的标题', (await trigger.innerText()).includes('standard'))
  await pending(page).getByRole('button', { name: '下一件' }).click()
  await page.waitForTimeout(600)
  check(
    '卡片列：「下一件」翻到第 2 张',
    (await pending(page)
      .getByRole('button', { name: /^2 \/ 5/ })
      .count()) === 1,
  )
  check(
    '卡片列：当前那张（第 2 张）有一圈细边，别的没有；都不变淡',
    (await pending(page)
      .locator('[data-card]')
      .evaluateAll((els: Element[]) => els.map(e => `${getComputedStyle(e).outlineStyle}/${getComputedStyle(e).opacity}`).join())) === 'none/1,solid/1,none/1,none/1,none/1',
  )
  await pending(page)
    .getByRole('button', { name: /^2 \/ 5/ })
    .click()
  await page.getByRole('menuitem', { name: /导出任务列表为 CSV/ }).click()
  await page.waitForTimeout(600)
  check(
    '卡片列：下拉里选第 4 件，翻到那张',
    (await pending(page)
      .getByRole('button', { name: /^4 \/ 5/ })
      .count()) === 1,
  )
  check(
    '提问卡片：「看任务」链到任务页',
    (await pending(page).locator('[data-card]').filter({ hasText: '导出任务列表为 CSV' }).getByRole('link', { name: '看任务' }).getAttribute('href')) === '#/tasks/t-0147',
  )
  // 有选项的提问：选一个，回答
  const csv = pending(page).locator('[data-card]').filter({ hasText: '导出任务列表为 CSV' })
  const answer = csv.getByRole('button', { name: '回答' })
  check('提问卡片：没选之前「回答」不能点', await answer.isDisabled())
  await csv.getByText('不包含').click()
  await page.getByRole('textbox', { name: '其他' }).first().fill('只导出进行中的')
  check('提问卡片：在「其他」里写字后选项取消', (await csv.locator('input[type=radio]:checked').count()) === 0)
  await csv.getByText('不包含').click()
  await answer.click()
  await page.waitForFunction(() => document.querySelectorAll('[aria-labelledby=wb-pending] [data-card]').length === 4, null, { timeout: 10_000 })
  const t = await (await fetch(`${base}/api/tasks/t-0147`)).json()
  check('提问卡片：回答后卡片淡出、少一张；任务收到回答「不包含」、接着跑', t.status === 'running' && JSON.stringify(t.trace).includes('不包含'))
  check('回答后焦点交给补上来的那张卡片的标题，不掉到页面开头', await page.evaluate(() => document.activeElement?.tagName === 'H3' && document.activeElement.closest('[data-card]') !== null))
  check('回答后导航的件数跟着变', (await page.getByRole('navigation', { name: '主导航' }).locator('a').first().getAttribute('aria-label')) === '工作台，4 件等你处理')
  // 任务页上的同一组提问：一步一个问题（表格 — 按钮 — 汇总），不预选，回答了才能继续，汇总上提交。截图第二步和汇总，不提交
  {
    const tp = await page.context().newPage()
    await tp.goto(`${base}/#/tasks/t-0146`)
    // 任务详情页上的提问卡片（和工作台是同一张卡片）
    const form = tp.locator('[aria-labelledby="q-t-0146"]')
    await form.waitFor()
    const steps = form.getByRole('list', { name: '回答的步骤' })
    check(
      '任务页：一组提问分三步（表格、按钮、汇总），第一步是当前的，只显示第一个问题，没回答不能继续',
      JSON.stringify(await steps.getByRole('button').allInnerTexts()) === '["表格","按钮","汇总"]' &&
        (await steps.getByRole('button', { name: '表格' }).getAttribute('aria-current')) === 'step' &&
        (await form.locator('textarea').count()) === 1 &&
        (await form.locator('fieldset[data-slot=option-group]').count()) === 0 &&
        (await form.getByRole('button', { name: '上一步' }).count()) === 0 &&
        (await form.getByRole('button', { name: '继续' }).isDisabled()),
    )
    // 多行的回答：汇总里照原样分行
    await form.locator('textarea').fill('横向滚动\n首列固定')
    await form.getByRole('button', { name: '继续' }).click()
    check(
      '任务页：继续到第二步，焦点在这一步的内容上；选项带说明，不预选；「看汇总」要先选',
      (await form.getByText('每行一个「更多」按钮').isVisible()) &&
        (await form.locator('input[type=radio]:checked').count()) === 0 &&
        (await form.getByRole('button', { name: '看汇总' }).isDisabled()) &&
        (await tp.evaluate(() => document.activeElement?.getAttribute('tabindex') === '-1' && document.activeElement.querySelector('fieldset') !== null)),
    )
    await form.getByText('行尾', { exact: true }).click()
    const shoot = async (step: string, schemes: readonly ('light' | 'dark')[], widths: number[]) => {
      for (const scheme of schemes)
        for (const width of widths) {
          await tp.emulateMedia({ colorScheme: scheme })
          await tp.setViewportSize({ width, height: 900 })
          await form.scrollIntoViewIfNeeded()
          const name = `task-group-${step}-${scheme}-${width}.png`
          await stableShot(tp, join(out, name))
          shots.push(name)
        }
    }
    await shoot('step2', ['light', 'dark'], [1440, 390])
    // 在「其他」里写了按回车：等于点「看汇总」
    await form.getByRole('textbox', { name: '其他' }).fill('放在行首')
    await form.getByRole('textbox', { name: '其他' }).press('Enter')
    await form.getByRole('definition').first().waitFor()
    check(
      '任务页：在「其他」里按回车到汇总；汇总列出每个问题的回答（多行的照原样分行），前两步打勾，可以提交',
      (await form.getByRole('definition').allInnerTexts()).join('|') === '横向滚动\n首列固定|放在行首' &&
        (await steps.locator('svg').count()) === 2 &&
        !(await form.getByRole('button', { name: '回答' }).isDisabled()),
    )
    await shoot('summary', ['light', 'dark'], [1440, 390])
    await steps.getByRole('button', { name: '表格' }).click()
    check('任务页：点步骤条回到第一步，写过的回答还在', (await form.locator('textarea').inputValue()) === '横向滚动\n首列固定' && (await form.getByRole('button', { name: '上一步' }).count()) === 0)
    await tp.close()
  }
  // 工作台卡片上的一组提问：同样分步；直接跳到汇总时没回答的写明「还没回答」，不能提交
  const narrow = pending(page).locator('[data-card]').filter({ hasText: '修复凭据页在窄屏下溢出' })
  const narrowSteps = narrow.getByRole('list', { name: '回答的步骤' })
  check(
    '一组提问：卡片上分步，第一步只有第一个问题',
    (await narrowSteps.getByRole('button').count()) === 3 && (await narrow.locator('textarea').count()) === 1 && (await narrow.locator('fieldset[data-slot=option-group]').count()) === 0,
  )
  await narrow.locator('textarea').fill('横向滚动')
  await narrowSteps.getByRole('button', { name: '汇总' }).click()
  check(
    '一组提问：跳到汇总时，没回答的写「还没回答」，「回答」不能点',
    (await narrow.getByRole('definition').allInnerTexts()).join('|') === '横向滚动|还没回答' && (await narrow.getByRole('button', { name: '回答' }).isDisabled()),
  )
  await narrowSteps.getByRole('button', { name: '按钮' }).click()
  await narrow.getByText('收进菜单').click()
  await narrow.getByRole('button', { name: '看汇总' }).click()
  // 用标题右边的下拉跳到这张卡片，它成为当前那张（不淡），等稳定了再截图
  await pending(page)
    .getByRole('button', { name: /^\d+ \/ \d+/ })
    .click()
  await page.getByRole('menuitem', { name: /修复凭据页在窄屏下溢出/ }).click()
  await stableShot(narrow, join(out, 'card-group-summary-light-1440.png'))
  shots.push('card-group-summary-light-1440.png')
  await narrow.getByRole('button', { name: '回答' }).click()
  await page.waitForFunction(() => document.querySelectorAll('[aria-labelledby=wb-pending] [data-card]').length === 3, null, { timeout: 10_000 })
  const t2 = await (await fetch(`${base}/api/tasks/t-0146`)).json()
  check(
    '一组提问：在汇总上回答后卡片淡出，任务接着跑，回答按问题逐个记下',
    t2.status === 'running' && JSON.stringify(t2).includes('窄屏下表格要横向滚动，还是把列折成两行？：横向滚动\\n2. 【按钮】每行的操作按钮放在哪？：收进菜单'),
  )
  // 流程的提问（评审轮数用完）：没有程序在跑这个任务，回答后工作台让它接着跑
  check('流程的提问：回答前没有程序在跑这个任务', (await (await fetch(`${base}/api/tasks/t-0149`)).json()).runnerAlive === false)
  const loop = pending(page).locator('[data-card]').filter({ hasText: '任务日志下载改成流式' })
  if ((await loop.locator('input[type=radio]').count()) > 0) await loop.locator('[data-slot=option]').first().click()
  else await loop.getByRole('textbox').fill('再给一轮')
  await loop.getByRole('button', { name: '回答' }).click()
  await page.waitForFunction(() => document.querySelectorAll('[aria-labelledby=wb-pending] [data-card]').length === 2, null, { timeout: 10_000 })
  await page.waitForTimeout(500)
  check(
    '流程的提问：回答后自动继续，有程序在跑这个任务；没有留下提示',
    (await (await fetch(`${base}/api/tasks/t-0149`)).json()).runnerAlive === true && (await pending(page).getByRole('alert').count()) === 0,
  )
  // 验收卡片：显示改动和被验收节点的说明；打回要写意见；通过后卡片淡出，任务接着跑
  const gateCard = pending(page).locator('[data-card]').filter({ hasText: '任务列表支持按状态筛选' })
  check('验收卡片：显示改动的文件数和行数、「build」的说明', (await gateCard.innerText()).includes('1 个文件，+1 −0') && (await gateCard.innerText()).includes('筛选条件还没保存到地址里'))
  check('验收卡片：「查看改动」链到任务页', (await gateCard.getByRole('link', { name: '查看改动' }).getAttribute('href')) === '#/tasks/t-0142')
  await gateCard.getByRole('button', { name: '打回', exact: true }).click()
  check('验收卡片：点「打回」先要写意见，没写不能确认', await gateCard.getByRole('button', { name: '打回修改' }).isDisabled())
  await gateCard.getByRole('button', { name: '取消' }).click()
  await page.waitForTimeout(100)
  check('验收卡片：「取消」收起输入框，焦点回到「打回」', await gateCard.getByRole('button', { name: '打回', exact: true }).evaluate((b: Element) => b === document.activeElement))
  await gateCard.getByRole('button', { name: '通过' }).click()
  await page.waitForFunction(() => document.querySelectorAll('[aria-labelledby=wb-pending] [data-card]').length === 1, null, { timeout: 10_000 })
  const g = await (await fetch(`${base}/api/tasks/t-0142`)).json()
  check('验收卡片：通过后卡片淡出；结论记下，卡点是最后一步，任务完成', g.status === 'done' && g.position === '已完成')
  // 提案卡片：摆好的提案基于的版本已经不是最新的（这个约定现在没有版本）：提醒会过期，批准不能点；拒绝要写理由
  const proposal = pending(page).locator('[data-card]').filter({ hasText: '开发阶段增加' })
  check(
    '提案卡片：过期的提案写明会失败、到改进页重新生成，「批准」不能点',
    (await proposal.innerText()).includes('批准会失败') && (await proposal.getByRole('button', { name: '批准' }).isDisabled()) && !(await proposal.innerText()).includes('批准后成为'),
  )
  check('提案卡片：「看全文和证据」链到改进页', (await proposal.getByRole('link', { name: '看全文和证据' }).getAttribute('href')) === '#/improve/1')
  await proposal.getByRole('button', { name: '拒绝', exact: true }).click()
  await proposal.getByRole('textbox', { name: '拒绝的理由' }).fill('内容不是合法的工作流')
  // 模拟别的页面先拒绝了这条提案：卡片上再拒绝会被拒（409），错误留在区块顶上，卡片随刷新消失
  await fetch(`${base}/api/improve/proposals/1/reject`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ reason: '别的页面先拒绝了' }) })
  await proposal.getByRole('button', { name: '拒绝提案' }).click()
  await pending(page).getByRole('alert').filter({ hasText: '没有成功' }).waitFor()
  await page.waitForFunction(() => document.querySelectorAll('[aria-labelledby=wb-pending] [data-card]').length === 0, null, { timeout: 10_000 })
  const props = (await (await fetch(`${base}/api/improve/proposals`)).json()) as { id: number; status: string }[]
  check(
    '提案卡片：别处已经处理过时，错误留在区块顶上，卡片随刷新消失；提案是别处的结论（拒绝），没有等你处理的事时显示空状态',
    props[0]?.status === 'rejected' && (await pending(page).getByRole('alert').filter({ hasText: '没有成功' }).isVisible()) && (await pending(page).getByText('现在没有等你处理的事。').isVisible()),
  )
  await page.waitForTimeout(400) // 当前那张的不透明度有 250ms 的过渡
  await page.screenshot({ path: join(out, 'after-answers-light-1440.png') })
  shots.push('after-answers-light-1440.png')
  await page.context().close()
}
await browser.close()

const atEnd = codeState()
const ok = Object.values(checks).every(Boolean) && errors.length === 0
writeFileSync(join(out, 'report.json'), JSON.stringify({ ok, ...atStart, ...(atEnd.commit !== atStart.commit ? { commitAtEnd: atEnd.commit } : {}), checks, errors, shots }, null, 1))
console.log(JSON.stringify({ ok, failed: Object.keys(checks).filter(k => !checks[k]), errors }, null, 1))
process.exit(ok ? 0 : 1)
