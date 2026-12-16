// 卡点的网页验证（路线图 5b）：真实的 Web 服务、Supervisor、git worktree 和浏览器，agent 用不调模型的假执行器。
// 1. 建一个示例仓库，工作流是「规划 → 开发 → 评审 → 人验收的卡点」；假开发每次回复都在 worktree 里改 src/math.js（平台提交）；
// 2. 任务停在卡点上后，浏览器打开任务列表（能看出、能筛出等验收的任务）和任务详情页（等你验收的卡片、画板上的卡点、改动）；
// 3. 在卡片上点「打回」，不写意见时「打回修改」不能点，写意见后打回；改完回到卡点（第 2 次）后在页面上点「通过」，任务完成；
// 4. 390 宽度下打开列表和任务页，核对没有横向滚动；
// 4b. 修正（路线图 5c）：任务完成后从「更多」菜单提交一条补充，交给开发；改完任务回到完成，右栏的决策记录里有这次修正，改动里有改到的文件；
// 5. 从存储里核对结果，写 gate-web-report.json，截图在同一目录。
// 用法：node --import tsx scripts/gate-web-e2e.ts [输出目录]
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { Conventions } from '../src/conventions/conventions.ts'
import { Credentials } from '../src/credentials/store.ts'
import type { Executor, Reply } from '../src/executor/types.ts'
import type { TraceEvent } from '../src/trace/types.ts'
import { Supervisor } from '../src/runner/supervisor.ts'
import { Store } from '../src/store/store.ts'
import { createWebServer } from '../src/web/server.ts'

// Playwright 用环境里预装的那份，不装进项目依赖，所以这里不做类型检查。
const require = createRequire(import.meta.url)
const { chromium } = require('playwright') as { chromium: { launch: () => Promise<any> } }

const ROOT = join(import.meta.dirname, '..')
const [out = join(ROOT, '.eos', 'gate-web')] = process.argv.slice(2)
const WORK = join(ROOT, '.eos', 'gate-web-work')
rmSync(WORK, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const REPO = join(WORK, 'repo')
mkdirSync(join(REPO, 'src'), { recursive: true })
writeFileSync(join(REPO, 'src', 'math.js'), '// 数学工具函数\n')
const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO })
git('init', '-q', '-b', 'main')
git('add', '-A')
git('-c', 'user.name=e2e', '-c', 'user.email=e2e@localhost', 'commit', '-q', '-m', 'init')

const WORKFLOW = `name: gate-web
roles:
  planner: { prompt: 你负责写方案 }
  developer: { prompt: 你负责开发, write: worktree }
  reviewer: { prompt: 你负责评审 }
nodes:
  - { id: plan, kind: agent, role: planner, task: 写方案 }
  - { id: build, kind: agent, role: developer, task: 按方案实现, inputs: [plan] }
  - { id: review, kind: dialog, role: reviewer, with: build, maxRounds: 1, task: 评审, inputs: [plan] }
  - { id: accept, kind: gate, with: build, by: human, task: 人验收：确认 sum 的实现和注释都清楚。 }
`
const SEND_BACK = '请在 sum 上方补一段 JSDoc 注释，写明参数、返回值和会抛出的错误。'
const PASS = '```json\n{"verdict":"pass","summary":"实现正确","issues":[]}\n```'
const V1 = 'export function sum(xs) {\n  return xs.reduce((a, b) => a + b, 0)\n}\n'
const V2 = `/**\n * 求和。\n * @param {number[]} xs 数字数组\n * @returns {number} 总和，空数组返回 0\n */\n${V1}`

const store = new Store(join(WORK, 'eos.db'))
let id = ''
let devTurns = 0
/** 假执行器：开发每次回复都改 worktree 里的 src/math.js（第一次实现，之后按意见补注释），评审给 pass，其余回一句话。 */
const executor: Executor = {
  async send(p): Promise<Reply> {
    let text = '方案：在 src/math.js 实现 sum。'
    if (p.key.endsWith('/build')) {
      devTurns++
      if (devTurns <= 2) writeFileSync(join(store.meta(id).worktree, 'src', 'math.js'), devTurns === 1 ? V1 : V2)
      else writeFileSync(join(store.meta(id).worktree, 'README.md'), '# 示例\n\n`sum([1, 2, 3])` 返回 6。\n')
      text = devTurns === 1 ? '实现了 sum。' : devTurns === 2 ? '按验收意见在 sum 上方补了 JSDoc 注释。' : '按修正在 README.md 里补了用法示例。'
    } else if (p.key.endsWith('/review')) text = PASS
    // 每次调用记下一次模型请求和它调的一个工具：任务详情的「过程」里有步骤可看
    const t = Date.now()
    const usage = { input: 100, output: 10, cacheRead: 0, cacheWrite: 0 }
    for (const e of [
      { kind: 'step_start', t, step: 1 },
      { kind: 'model', t: t + 5, step: 1, model: 'fake', usage, reasoning: '先看一下文件。', text: '', toolCalls: [{ id: 'r1', name: 'read', args: '{"path":"src/math.js"}' }] },
      { kind: 'tool_start', t: t + 6, step: 1, id: 'r1', name: 'read', args: '{"path":"src/math.js"}' },
      { kind: 'tool_end', t: t + 8, id: 'r1', output: '（文件内容）', isError: false },
      { kind: 'step_end', t: t + 9, step: 1 },
    ] satisfies TraceEvent[])
      p.onEvent?.(e)
    return { sessionId: `s:${p.key}`, text, usage, ms: 20, model: 'fake', executor: 'fake' }
  },
  async findReply() {
    return undefined
  },
  async traceOf() {
    return []
  },
  async release() {},
  async close() {},
}
const supervisor = new Supervisor({ store, executor, dataDir: WORK, actor: 'web', pollMs: 50 })
const saved = new Conventions(store).save({ kind: 'workflow', name: 'gate-web', content: WORKFLOW, actor: 'e2e' }, Date.now())
if (!saved.ok) throw new Error(JSON.stringify(saved))
const created = await supervisor.create({ repo: REPO, workflow: 'gate-web', request: '在 src/math.js 实现 sum：求一个数字数组的总和。' })
if (!created.ok) throw new Error(created.error)
id = created.id
// 另一个任务（没有卡点，只建不跑，列表里显示运行中），列表里应能和等验收的任务区分开。
const other = await supervisor.create({ repo: REPO, workflow: 'feature', request: '一个不用验收的任务（示意）' })
if (!other.ok) throw new Error(other.error)
// 凭据存储不带主密钥（这里用不到凭据）。
const credentials = new Credentials(join(WORK, 'eos.db'), undefined)
const server = createWebServer({ store, supervisor, replay: executor, staticDir: join(ROOT, 'web', 'dist'), credentials })
await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
supervisor.start(id)

const until = async (what: string, ok: () => boolean, ms = 20_000) => {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error(`等不到：${what}（任务 ${store.get(id)?.status}）`)
    await new Promise(r => setTimeout(r, 50))
  }
}
await until('停在卡点上', () => store.get(id)?.status === 'waiting_accept')

const browser = await chromium.launch()
const errors: string[] = []
const open = async (width: number) => {
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 })
  page.on('console', (m: any) => m.type() === 'error' && errors.push(`console: ${m.text()}`))
  page.on('pageerror', (e: Error) => errors.push(`pageerror: ${e.message}`))
  return page
}
const overflow = (page: any): Promise<{ scrollWidth: number; innerWidth: number }> => page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }))
const shot = (page: any, name: string) => page.screenshot({ path: join(out, name), fullPage: true })

const page = await open(1280)
await page.goto(`${base}/#/tasks`)
await page.waitForSelector('table.tasks tbody tr')
const listBanner = await page.locator('.gate-filter span').innerText()
const awaitingRows = await page.locator('tr.awaiting').count()
await shot(page, '1-list.png')
await page.getByRole('button', { name: '只看等验收的' }).click()
const filteredRows = await page.locator('table.tasks tbody tr').count()
await shot(page, '2-list-filtered.png')

await page.goto(`${base}/#/tasks/${id}`)
// 新的任务详情页：等你验收是一张卡片（和工作台上的是同一张），改动在「改动」分段里
const card = page.locator(`[aria-labelledby="g-${id}"]`)
await card.waitFor()
const gateText = await card.innerText()
await page.locator('[data-stage="accept"]').waitFor()
const acceptStage = await page.locator('[data-stage="accept"]').innerText()
await shot(page, '3-gate-round1.png')
await page.getByRole('tab', { name: '改动' }).click()
const changed = await page
  .locator('section.changes')
  .getByText('src/math.js')
  .first()
  .waitFor({ timeout: 10_000 })
  .then(
    () => true,
    () => false,
  )
await page.getByRole('tab', { name: '过程' }).click()
// 打回要写意见：点「打回」展开输入框，不写时「打回修改」不能点
await card.getByRole('button', { name: '打回', exact: true }).click()
const emptyDisabled = await card.getByRole('button', { name: '打回修改' }).isDisabled()
await card.getByLabel('要改什么').fill(SEND_BACK)
await card.getByRole('button', { name: '打回修改' }).click()
await until('打回、改完回到卡点（第 2 次）', () => store.get(id)?.status === 'waiting_accept' && store.get(id)?.gate?.round === 2)
// 页面每 2 秒刷新：等卡片换成第 2 次验收
await page.locator(`[aria-labelledby="g-${id}"]`, { hasText: '第 2 次验收' }).waitFor({ timeout: 15_000 })
const round2Text = await card.innerText()
const railText = await page.getByRole('complementary', { name: '任务信息' }).innerText()
await shot(page, '4-gate-round2.png')

const narrow = await open(390)
await narrow.goto(`${base}/#/tasks`)
await narrow.waitForSelector('table.tasks tbody tr')
const narrowList = await overflow(narrow)
await shot(narrow, '5-list-390.png')
await narrow.goto(`${base}/#/tasks/${id}`)
await narrow.locator(`[aria-labelledby="g-${id}"]`).waitFor()
await narrow.locator('[data-stage="accept"]').waitFor()
const narrowTask = await overflow(narrow)
await narrow.locator(`[aria-labelledby="g-${id}"]`).screenshot({ path: join(out, '6-gate-390.png') })
await shot(narrow, '7-task-390.png')

// 另一个标签页开着「只看等验收的」：任务被通过之后（没有等验收的了），还要能切回显示全部。
const filtered = await open(1280)
await filtered.goto(`${base}/#/tasks`)
await filtered.getByRole('button', { name: '只看等验收的' }).click()
await card.getByRole('button', { name: '通过', exact: true }).click()
await until('通过后任务完成', () => store.get(id)?.status === 'done')
// 通过后卡片消失，画板上的 accept 不再是等你验收
await card.waitFor({ state: 'detached', timeout: 15_000 })
await page.locator('[data-stage="accept"]', { hasNotText: '等你验收' }).waitFor({ timeout: 15_000 })
await shot(page, '8-done.png')
// 列表每 5 秒刷新一次：等到刷新后没有等验收的任务，再看切换按钮还在不在。
await filtered.waitForSelector('tr.awaiting', { state: 'detached', timeout: 15_000 })
const toggleLeft = await filtered.getByRole('button', { name: '显示全部' }).isVisible()
await filtered.getByRole('button', { name: '显示全部' }).click()
const allBack = await filtered.locator('table.tasks tbody tr').count()
await shot(filtered, '9-list-filter-after-accept.png')

// 修正：任务完成后从「更多」菜单提交一条补充（默认交给最后一个 agent 节点 build），改完任务回到完成。
const CORRECTION = '补充：在 README.md 里写一段 sum 的用法示例。'
const sessionBefore = store.get(id)!.sessions.build
await page.getByRole('button', { name: '更多操作' }).click()
await page.getByRole('menuitem', { name: '提交一条修正' }).click()
const dialog = page.getByRole('dialog')
const correctTo = await dialog.getByLabel('交给').inputValue()
await dialog.getByLabel('要改正或补充什么').fill(CORRECTION)
await shot(page, '10-correction-dialog.png')
await dialog.getByRole('button', { name: '提交修正' }).click()
await until('修正完成', () => store.get(id)?.status === 'done' && store.get(id)!.log.some(e => e.type === 'note' && e.text === '第 1 次修正完成'))
await page.getByRole('complementary', { name: '任务信息' }).filter({ hasText: '第 1 次修正' }).waitFor({ timeout: 15_000 })
const correctionText = await page.getByRole('complementary', { name: '任务信息' }).innerText()
await page.getByRole('tab', { name: '改动' }).click()
const correctedFile = await page
  .locator('section.changes')
  .getByText('README.md')
  .first()
  .waitFor({ timeout: 10_000 })
  .then(
    () => true,
    () => false,
  )
await shot(page, '11-correction.png')
const narrowDone = await open(390)
await narrowDone.goto(`${base}/#/tasks/${id}`)
await narrowDone.getByRole('complementary', { name: '任务信息' }).filter({ hasText: '第 1 次修正' }).waitFor()
const narrowCorrection = await overflow(narrowDone)
await shot(narrowDone, '12-correction-390.png')
// 过程：画板用鼠标和键盘都能选阶段；瀑布图里展开一次调用，看由谁运行，点一步右栏换成它的详情，地址带上调用和步骤；用这个地址直达
await page.goto(`${base}/#/tasks/${id}`)
await page.locator('[data-stage="plan"]').waitFor()
// 前面看过「改动」：同一个地址不会重新加载，分段还停在「改动」
await page.getByRole('tab', { name: '过程' }).click()
await page.locator('[data-stage="plan"]').click()
await page.locator('[data-call]').first().waitFor()
const stageByMouse = page.url().includes('node=plan') && (await page.locator('[data-stage="plan"]').getAttribute('aria-pressed')) === 'true'
await page.locator('[data-stage="build"]').focus()
await page.keyboard.press('Enter')
await page.locator('[data-stage="build"][aria-pressed=true]').waitFor()
const stageByKeyboard = page.url().includes('node=build')
const buildCall = page.locator('[data-row-kind=call]').first()
await buildCall.locator('> button').click()
const runnerLine = await buildCall.locator('li', { hasText: '运行' }).first().innerText()
await buildCall.locator('[data-step-kind=tool] button').first().click()
const stepRail = page.getByRole('complementary', { name: '任务信息' })
await stepRail.locator('pre').first().waitFor()
const stepText = await stepRail.innerText()
const stepUrl = page.url()
await shot(page, '13-process-step.png')
// 右栏的基线：前 7 位，点旁边的按钮复制完整的 SHA
const copyContext = await browser.newContext({ viewport: { width: 1280, height: 900 } })
await copyContext.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base })
const copyPage = await copyContext.newPage()
await copyPage.goto(`${base}/#/tasks/${id}`)
const commitChip = copyPage.getByRole('complementary', { name: '任务信息' }).locator('[data-slot=commit]')
await commitChip.waitFor()
const commitText = await commitChip.innerText()
await commitChip.getByRole('button').click()
await commitChip.getByRole('button', { name: '已复制完整的提交 SHA' }).waitFor()
const copiedSha = await copyPage.evaluate(() => navigator.clipboard.readText())
await commitChip.screenshot({ path: join(out, '15-commit-copied.png') })
await copyContext.close()
const deep = await open(1280)
await deep.goto(stepUrl)
await deep.locator('[data-step] button[aria-pressed=true]').waitFor()
const deepText = await deep.getByRole('complementary', { name: '任务信息' }).innerText()
const narrowStep = await open(390)
await narrowStep.goto(stepUrl)
await narrowStep.locator('[data-step] button[aria-pressed=true]').waitFor()
const narrowStepOverflow = await overflow(narrowStep)
await shot(narrowStep, '14-process-step-390.png')
await browser.close()
await supervisor.idle()

const task = store.get(id)!
const decisions = task.log.flatMap(e => (e.type === 'decision' ? [[e.round, e.by, e.pass, e.comment]] : []))
const actors = store
  .events(id)
  .filter(e => e.event.kind === 'decided')
  .map(e => [e.actor, e.accepted])
const committed = execFileSync('git', ['show', `${store.meta(id).branch}:src/math.js`], { cwd: REPO, encoding: 'utf8' })
const checks = {
  '列表能看出等验收的任务（提示条、行标记），能筛出只看等验收的': /1 个任务在等验收/.test(listBanner) && awaitingRows === 1 && filteredRows === 1,
  '任务页显示等你验收的卡片：第几次、被验收节点的说明；画板上卡点是等你验收':
    /第 1 次验收/.test(gateText) && /「build」的说明/.test(gateText) && gateText.includes('实现了 sum。') && acceptStage.includes('等你验收'),
  任务页的改动里有被验收的文件: changed,
  '不写意见打回：「打回修改」不能点': emptyDisabled,
  '页面上打回后交回开发修改，改完回到卡点（第 2 次），右栏的决策记录里有这次打回和意见':
    /第 2 次验收/.test(round2Text) && railText.includes('决策记录') && railText.includes('第 1 次验收打回') && railText.includes(SEND_BACK),
  页面上通过后任务完成: task.status === 'done',
  '结论来自网页（actor 是 web），先打回后通过':
    JSON.stringify(actors) ===
      JSON.stringify([
        ['web', true],
        ['web', true],
      ]) &&
    JSON.stringify(decisions) ===
      JSON.stringify([
        [1, 'human', false, SEND_BACK],
        [2, 'human', true, ''],
      ]),
  修改提交到了任务分支: committed.includes('@param'),
  '390 宽度：任务列表没有横向滚动': narrowList.scrollWidth <= narrowList.innerWidth,
  '390 宽度：任务页没有横向滚动': narrowTask.scrollWidth <= narrowTask.innerWidth,
  '筛选打开时任务被通过（没有等验收的了）：还能切回显示全部': toggleLeft && allBack === 2,
  '从「更多」提交修正：默认交给 build，交给它原来的会话，改完回到完成；右栏的决策记录里有这次修正，改动里有改到的文件':
    correctTo === 'build' &&
    correctionText.includes('第 1 次修正') &&
    correctionText.includes(CORRECTION) &&
    correctedFile &&
    task.sessions.build === sessionBefore &&
    JSON.stringify(
      store
        .events(id)
        .filter(e => e.event.kind === 'corrected')
        .map(e => [e.actor, e.accepted]),
    ) === JSON.stringify([['web', true]]),
  '390 宽度：有修正记录的任务页没有横向滚动': narrowCorrection.scrollWidth <= narrowCorrection.innerWidth,
  '画板：用鼠标点阶段选中它，地址带上 ?node=；用键盘（回车）也能选': stageByMouse && stageByKeyboard,
  '过程：展开一次调用显示「由 fake · fake 运行」，点一步右栏换成它的输入和输出，地址带上调用和步骤':
    runnerLine === '由 fake · fake 运行' &&
    stepText.includes('输入') &&
    stepText.includes('src/math.js') &&
    stepText.includes('（文件内容）') &&
    /call=c\d+/.test(stepUrl) &&
    stepUrl.includes('step='),
  '用带步骤的地址直达：选中那一步，右栏是它的详情': deepText.includes('（文件内容）'),
  '右栏的基线写成「commit」加前 7 位，点旁边的按钮复制完整的 SHA': commitText.replace(/\s+/g, ' ').trim() === `commit ${store.meta(id).baseSha.slice(0, 7)}` && copiedSha === store.meta(id).baseSha,
  '390 宽度：选中一步时没有横向滚动': narrowStepOverflow.scrollWidth <= narrowStepOverflow.innerWidth,
  页面没有报错: errors.length === 0,
}
const commit = (() => {
  try {
    const g = (...a: string[]) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim()
    return { commit: g('rev-parse', 'HEAD'), uncommitted: g('status', '--porcelain', '--untracked-files=all').split('\n').filter(Boolean) }
  } catch {
    return {}
  }
})()
const report = {
  ...commit,
  task: id,
  checks,
  round2Text,
  correctionText,
  narrowCorrection,
  narrowList,
  narrowTask,
  errors,
  calls: task.log.flatMap(e => (e.type === 'call' ? [`${e.call} ${e.purpose}@${e.node}`] : [])),
}
writeFileSync(join(out, 'gate-web-report.json'), JSON.stringify(report, null, 2))
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
server.close()
store.close()
process.exit(Object.values(checks).every(Boolean) ? 0 : 1)
