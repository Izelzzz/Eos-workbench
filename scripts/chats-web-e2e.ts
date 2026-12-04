// 对话页的浏览器核对和截图（不调用模型）：直接往存储里写几个对话（读了什么、一条带权限改动的提议），起网页服务，在浏览器里核对。
// 核对：新对话的开头（「要做什么？」、最近 4 个对话、「全部对话」）；顶栏的名字换对话、「新对话」；读了什么用中文写、提议不列参数；
// 输入框固定在底部（新对话和一个对话里位置一样）；换对话后卡片的状态重来；「全部对话」；减少动态效果时进场动效关掉；390 宽不横向滚动。
// 截图：新对话、一个对话、全部对话 × 亮暗 × 1440/390。发话、按步推送、保存由 scripts/chat-web-e2e.ts（--fake 用假模型）核对。
// 用法：node --import tsx scripts/chats-web-e2e.ts <输出目录>（先 npm run build:web）
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { join, relative, resolve } from 'node:path'
import { ChatStore } from '../src/chat/store.ts'
import { Credentials } from '../src/credentials/store.ts'
import { Supervisor } from '../src/runner/supervisor.ts'
import { Store } from '../src/store/store.ts'
import { WebChats } from '../src/web/chat.ts'
import { createWebServer } from '../src/web/server.ts'
import { FakeExecutor } from '../tests/fake-executor.ts'
import { layoutProblems, WIDTHS } from './lib/layout-check.ts'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright') as { chromium: { launch: (o?: unknown) => Promise<any> } }
const ROOT = join(import.meta.dirname, '..')
const out = process.argv[2]
if (out === undefined) throw new Error('用法：chats-web-e2e.ts <输出目录>')
mkdirSync(out, { recursive: true })
const git = (...a: string[]) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' })
const codeState = () => ({
  commit: git('rev-parse', 'HEAD').trim(),
  uncommitted: git('status', '--porcelain', '--untracked-files=all')
    .split('\n')
    .filter(l => l !== '' && !l.includes(relative(ROOT, resolve(out)))),
})
const atStart = codeState()

// ---- 数据：5 个对话，第一个里 agent 读了仓库列表和 standard，提了一处修改（改了检查命令的超时，涉及权限）和一个任务 ----
const dir = mkdtempSync(join(ROOT, 'node_modules', '.eos-chats-'))
const store = new Store(join(dir, 'eos.db'))
const supervisor = new Supervisor({ store, executor: new FakeExecutor(() => new Promise<string>(() => {})), dataDir: dir, pollMs: 1000 })
const chats = new ChatStore(store.db)
const NOON = Date.parse('2026-11-28T12:00:00Z')
const min = (m: number) => NOON - m * 60_000
const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
const say = (id: string, user: string, reply: string, at: number, reads: { tool: string; args: string }[] = []) => {
  const seq = chats.append(id, { at, role: 'user', text: user, actor: 'web' })
  chats.append(id, { at: at + 30_000, role: 'assistant', text: reply, call: { usage: zero, ms: 1200, reads: reads.map(r => ({ ...r, isError: false })) } })
  return `chat/${id}/${seq}`
}
const others: [string, string, string, number][] = [
  ['c0b', '发布流程加一步安全扫描', '可以，release 一共 12 个阶段，这次动 4 个。', 60 * 26],
  ['c0c', '评审最多几轮比较合适？', '看最近的任务，3 轮以内通过的占九成。', 60 * 50],
  ['c0d', '凭据页在窄屏下溢出', '我准备了一个任务。', 60 * 72],
  ['c0e', '统计页加按仓库筛选', '好的。', 60 * 24 * 9],
]
for (const [id, title, reply, ago] of others) {
  chats.create({ id, firstMessage: title, actor: 'web' }, min(ago))
  // c0b 是一段很长的对话（复现宽屏下记录很长时输入框被顶上去）：前面多说了 14 轮，时间都在最后一轮之前，列表的顺序不变
  if (id === 'c0b')
    for (let k = 14; k > 0; k--)
      say(id, `第 ${15 - k} 轮：安全扫描放在哪个阶段之后？`, `放在测试之后、评审之前比较合适。扫描失败时交回开发修复，最多 2 轮。（第 ${15 - k} 轮的回复）`, min(ago) - k * 60_000)
  say(id, title, reply, min(ago))
}
const MAIN = 'c0a'
const REQUEST = '在 src/cli.ts 里加一个 --json 选项，doctor 的输出改成 JSON。这段需求不该出现在读了什么里。'
chats.create({ id: MAIN, firstMessage: '给开发阶段加一条检查', actor: 'web' }, min(12))
const standard = store.convention('workflow', 'standard')!
const call = say(MAIN, '给开发阶段加一条检查，测试命令超时改成 60 秒。顺便建个任务让 doctor 输出 JSON。', '可以。下面是对 standard 的修改，另外准备了一个任务。', min(12), [
  { tool: 'list_repos', args: '{}' },
  { tool: 'get_convention', args: JSON.stringify({ kind: 'workflow', name: 'standard' }) },
  { tool: 'propose_convention', args: JSON.stringify({ kind: 'workflow', name: 'standard', content: 'x', rationale: 'y' }) },
  { tool: 'propose_task', args: JSON.stringify({ title: 'doctor 输出 JSON', repo: '/r', workflow: 'standard', request: REQUEST }) },
])
chats.addProposal(
  {
    chatId: MAIN,
    call,
    kind: 'workflow',
    name: 'standard',
    baseVersion: standard.version,
    content: standard.content.replaceAll('timeoutSec: 600', 'timeoutSec: 60'),
    rationale: '测试命令的超时改成 60 秒',
    permissions: [],
  },
  min(12) + 10_000,
)
// 第一个对话里也有一个任务提议（截图里两种卡片都在待确认）
chats.addTaskProposal({ chatId: MAIN, call, title: 'doctor 输出 JSON', input: { repo: '/data/mirrors/eos-workbench', workflow: 'standard', request: REQUEST } }, min(12) + 12_000)
// 操作卡片用的对话：评审改成 3 轮、超时改成 60 秒（放宽权限）；一个任务（仓库是真的 git 仓库，能建）；reviewer 模板改提示词和模型
const repo = join(dir, 'demo')
mkdirSync(repo)
const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...a], { cwd: repo })
g('init', '-q', '-b', 'main')
writeFileSync(join(repo, 'README.md'), '# demo\n')
g('add', '.')
g('commit', '-q', '-m', 'init')
const ACT = 'c0f'
chats.create({ id: ACT, firstMessage: '评审改成 3 轮，建个任务', actor: 'web' }, min(5))
// 卡片前面先聊了几轮：卡片在记录的下面、一屏放不下（复现 1920×1080 下输入框被顶上去）
for (let k = 8; k > 0; k--) say(ACT, `先看看评审这一步：第 ${9 - k} 个问题`, `评审这一步现在最多 5 轮，最近的任务平均 2.4 轮通过。（第 ${9 - k} 轮的回复）`, min(5) - k * 20_000)
const actCall = say(ACT, '评审改成 3 轮，测试超时改成 60 秒；再建个任务；reviewer 模板换个模型。', '好的，下面是三处提议。', min(5))
const reviewer = store.convention('template', 'reviewer')!
chats.addProposal(
  {
    chatId: ACT,
    call: actCall,
    kind: 'workflow',
    name: 'standard',
    baseVersion: standard.version,
    // 另外改了 spec 的工作说明和整个工作流的说明：卡片上不写「工作说明改了」「说明改了」这种不说改成什么的话
    content: standard.content
      .replace('maxRounds: 5\n    inputs: [spec]', 'maxRounds: 3\n    inputs: [spec]')
      .replaceAll('timeoutSec: 600', 'timeoutSec: 60')
      .replace('task: 为下面的需求写规格', 'task: 先读相关代码，再为下面的需求写规格')
      .replace('description: 标准交付：', 'description: 标准交付流程：'),
    rationale: '评审 3 轮',
    permissions: [],
  },
  min(5) + 10_000,
)
chats.addTaskProposal({ chatId: ACT, call: actCall, title: '加安装说明', input: { repo, workflow: 'standard', request: '在 README.md 里加一节安装。' } }, min(5) + 11_000)
chats.addProposal(
  {
    chatId: ACT,
    call: actCall,
    kind: 'template',
    name: 'reviewer',
    baseVersion: reviewer.version,
    content: reviewer.content.replace(/^prompt: \|/m, 'model: deepseek-pro\nprompt: |'),
    rationale: '换模型',
    permissions: [],
  },
  min(5) + 12_000,
)
const credentials = new Credentials(join(dir, 'eos.db'), undefined)
const web = new WebChats({
  store,
  conventions: supervisor.conventions,
  executor: new FakeExecutor(() => new Promise<string>(() => {})),
  dataDir: dir,
  redact: s => s,
  changes: () => ({ base: 'b', head: 'h', files: [], omitted: 0 }),
  now: () => NOON,
  createTask: input => supervisor.create(input),
  startTask: () => ({ ok: false, error: '不运行' }),
})
const server = createWebServer({ store, supervisor, replay: { traceOf: async () => [] }, staticDir: join(ROOT, 'web', 'dist'), credentials, chat: web })
await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

// ---- 核对 ----
const checks: Record<string, boolean> = {}
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks[name] = ok
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`)
}
const errors: string[] = []
const shots: string[] = []
const browser = await chromium.launch()
const open = async (width: number, scheme: 'light' | 'dark', hash: string) => {
  const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, colorScheme: scheme })
  const page = await context.newPage()
  await page.clock.setFixedTime(new Date(NOON))
  page.on('pageerror', (e: Error) => errors.push(`${width} ${scheme} pageerror: ${e.message}`))
  page.on('console', (m: any) => m.type() === 'error' && errors.push(`${width} ${scheme} console: ${m.text()}`))
  await page.goto(`${base}/${hash}`)
  return page
}
/** 等页面稳定再截图：连续两次截图一样才保存 */
const stableShot = async (page: any, name: string) => {
  let last: Buffer | undefined
  for (let i = 0; i < 30; i++) {
    const shot: Buffer = await page.screenshot({ fullPage: true })
    if (last !== undefined && shot.equals(last)) {
      writeFileSync(join(out, name), shot)
      shots.push(name)
      return
    }
    last = shot
    await page.waitForTimeout(100)
  }
  throw new Error(`截图一直在变：${name}`)
}
/** 布局断言：fixed 是一屏高的固定外壳（宽屏，≥ 768 时对话和画板是一屏高，里面自己滚） */
const layout = async (page: any, name: string, width: number, scheme: string, fixed: boolean, ignore: string[] = []) => {
  const problems = await layoutProblems(page, { fixedShell: fixed && width >= 768, ignore })
  check(`布局 ${name} ${width} ${scheme}：没有溢出、一字一行、横向滚动${fixed && width >= 768 ? '，页面不比窗口高' : ''}`, problems.length === 0, problems.slice(0, 6))
}
const composerBox = async (page: any) => page.getByLabel('对代理人说').locator('xpath=..').boundingBox()

{
  const page = await open(1440, 'light', '#/chat')
  await page.getByRole('heading', { name: '要做什么？' }).waitFor()
  const recent = await page.locator('section[aria-labelledby=chat-home] li a').allInnerTexts()
  check(
    '新对话：「要做什么？」、最近 4 个对话（最近的在前）、「全部对话」；顶栏的名字是「新对话」，右边没有「新对话」按钮',
    recent.length === 4 &&
      recent[0]!.startsWith('评审改成 3 轮') &&
      (await page.getByRole('link', { name: '全部对话' }).count()) === 1 &&
      (await page.getByRole('button', { name: '新对话' }).count()) === 1,
    recent,
  )
  const home = await composerBox(page)
  check('输入框贴在底部', home !== null && home.y + home.height > 900 - 40, home)
  await page.getByRole('button', { name: '新对话' }).click()
  await page.getByRole('menuitem').first().waitFor()
  const items = await page.getByRole('menuitem').allInnerTexts()
  check('顶栏的名字点开：最近 5 个对话和「全部对话」', items.length === 6 && items.at(-1) === '全部对话', items)
  await page.getByRole('menuitem', { name: /给开发阶段加一条检查/ }).click()
  await page.waitForURL(/#\/chat\/c0a$/)
  await page.locator('[data-msg=assistant]').waitFor()
  const reads = await page.locator('[aria-label="读了哪些数据"] li').allInnerTexts()
  check('读了什么用中文写；提议不列参数（需求原文不出现）', JSON.stringify(reads) === JSON.stringify(['读了仓库列表', '读了约定 工作流 standard', '提议修改约定', '提议任务']), reads)
  check('页面上没有需求原文以外的工具名', !(await page.content()).includes('propose_task') && !(await page.content()).includes('list_repos'))
  const inChat = await composerBox(page)
  check('输入框的位置和新对话里一样', home !== null && inChat !== null && Math.abs(home.y - inChat.y) < 1 && Math.abs(home.height - inChat.height) < 1, { home, inChat })
  check(
    '卡片在提出它的那一轮回复后面：工作流修改和新任务',
    JSON.stringify(await page.locator('[data-msg=assistant] ~ * section[data-slot=card]').evaluateAll((els: Element[]) => els.map(e => e.getAttribute('aria-label')))) ===
      JSON.stringify(['修改：standard', '新任务：doctor 输出 JSON']),
  )
  // 卡片的状态：勾上确认，换到别的对话再回来，勾选清掉
  const allow = page.getByLabel('我看过上面的权限改动，确认要这样改')
  await allow.check()
  await page.getByRole('button', { name: /给开发阶段加一条检查/ }).click()
  await page.getByRole('menuitem', { name: /发布流程加一步安全扫描/ }).click()
  await page.waitForURL(/#\/chat\/c0b$/)
  await page.getByText('release 一共 12 个阶段').waitFor()
  await page.getByRole('button', { name: /发布流程加一步安全扫描/ }).click()
  await page.getByRole('menuitem', { name: /给开发阶段加一条检查/ }).click()
  await page.getByLabel('我看过上面的权限改动，确认要这样改').waitFor()
  check('换到别的对话再回来，卡片上的勾选清掉了', !(await page.getByLabel('我看过上面的权限改动，确认要这样改').isChecked()))
  await page.getByRole('button', { name: '新对话' }).click()
  await page.waitForURL(/#\/chat$/)
  const back = await page
    .getByRole('heading', { name: '要做什么？' })
    .waitFor({ timeout: 5000 })
    .then(() => true)
    .catch(() => false)
  check('「新对话」回到新对话的开头', back)
  await page.goto(`${base}/#/chat/all`)
  await page.getByRole('heading', { name: '全部对话' }).waitFor()
  check('「全部对话」列出 6 个对话', (await page.locator('main li').count()) === 6)
  // 全部对话：按时间分组、办成了什么、搜索、归档（可以撤销）、已归档的对话里恢复
  check(
    '全部对话按时间分组：今天、昨天、最近 7 天、更早',
    JSON.stringify(await page.locator('main section h2').allInnerTexts()) === JSON.stringify(['今天', '昨天', '最近 7 天', '更早']),
    await page.locator('main section h2').allInnerTexts(),
  )
  const rowOf = (title: string) => page.locator('main li').filter({ hasText: title })
  check(
    '每个对话下面写它办成了什么',
    (await rowOf('给开发阶段加一条检查').innerText()).includes('提议修改工作流 standard，还没保存；准备了 1 个任务，还没创建'),
    await rowOf('给开发阶段加一条检查').innerText(),
  )
  const search = page.getByLabel('搜索对话')
  // 每次输入后等列表变成该有的行数再读
  const rows = (n: number) => page.waitForFunction((k: number) => document.querySelectorAll('main li').length === k, n, { timeout: 5000 }).catch(() => undefined)
  await search.fill('发布')
  await rows(1)
  const afterTitle = await page.locator('main li').allInnerTexts()
  await search.fill('还没创建')
  await rows(2)
  const afterOutcome = await page.locator('main li').count()
  await search.fill('没有这个词')
  const none = await page.getByText('没有找到「没有这个词」。换一个词试试。').count()
  await search.fill('')
  await rows(6)
  check('搜索：按标题、按办成了什么都能找到；找不到时写明', afterTitle.length === 1 && afterTitle[0]!.includes('发布流程') && afterOutcome === 2 && none === 1, { afterTitle, afterOutcome, none })
  await page.getByRole('button', { name: '「统计页加按仓库筛选」的更多操作' }).click()
  await page.getByRole('menuitem', { name: '归档' }).click()
  await page.getByText('已归档「统计页加按仓库筛选」').waitFor()
  const archivedRows = await page.locator('main li').count()
  const undoFocused = await page.evaluate(() => document.activeElement?.textContent === '撤销')
  await page.getByRole('button', { name: '撤销' }).click()
  await page.getByText('已恢复「统计页加按仓库筛选」').waitFor()
  check('归档：从列表里收起来，焦点交给「撤销」，可以撤销', undoFocused && archivedRows === 5 && (await page.locator('main li').count()) === 6 && chats.summary('c0e')?.archivedAt === undefined, {
    archivedRows,
  })
  await page.getByRole('button', { name: '「统计页加按仓库筛选」的更多操作' }).click()
  await page.getByRole('menuitem', { name: '归档' }).click()
  await page.getByText('已归档「统计页加按仓库筛选」').waitFor()
  await page.getByRole('link', { name: '已归档的对话' }).click()
  await page.getByRole('heading', { name: '已归档的对话' }).waitFor()
  await page.locator('main li').first().waitFor()
  const inArchive = await page.locator('main li').allInnerTexts()
  await page.getByRole('button', { name: '「统计页加按仓库筛选」的更多操作' }).click()
  await page.getByRole('menuitem', { name: '恢复' }).click()
  await page.getByText(/^没有归档的对话。/).waitFor()
  await page.getByRole('link', { name: '回到全部对话' }).click()
  await page.getByRole('heading', { name: '全部对话' }).waitFor()
  await page.locator('main li').first().waitFor()
  check(
    '已归档的对话里能看到它、恢复后回到全部对话（操作人 web）',
    inArchive.length === 1 && inArchive[0]!.includes('统计页加按仓库筛选') && (await page.locator('main li').count()) === 6 && chats.summary('c0e')?.archivedAt === undefined,
    inArchive,
  )
  // 发话的这一轮由页面拦下来、手动放行（不调用模型）：核对进行中换对话、新对话第一轮结束时的样子
  let release: (lines: unknown[]) => void = () => {}
  await page.route('**/api/chats', async (route: any) => {
    if (route.request().method() !== 'POST') return route.continue()
    const lines = await new Promise<unknown[]>(r => (release = r))
    await route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: lines.map(l => JSON.stringify(l)).join('\n') + '\n' })
  })
  // 1. 在 c0a 发一句，回复还没来时换到 c0b：c0b 不显示 c0a 正在进行的这一轮；回复来了之后仍停在 c0b，显示的是 c0b
  await page.goto(`${base}/#/chat/c0a`)
  await page.locator('[data-msg=assistant]').waitFor()
  await page.getByLabel('对代理人说').fill('再改一处')
  await page.getByRole('button', { name: '发送' }).click()
  await page.locator('[data-live]').waitFor()
  await page.getByRole('button', { name: /给开发阶段加一条检查/ }).click()
  await page.getByRole('menuitem', { name: /发布流程加一步安全扫描/ }).click()
  await page.getByText('release 一共 12 个阶段').waitFor()
  const midway = await page.locator('[data-live]').count()
  release([{ type: 'done', ok: true, chat: 'c0a' }])
  await page.waitForTimeout(800)
  check(
    '回复进行中换到别的对话：那一轮不显示在别的对话里；回复结束后仍停在换过去的对话',
    midway === 0 && page.url().endsWith('#/chat/c0b') && (await page.getByText('release 一共 12 个阶段').count()) === 1 && (await page.locator('section[data-slot=card]').count()) === 0,
    { midway, url: page.url() },
  )
  // 2. 新对话的第一句：回复结束、跳到这个对话的过程中不再闪回「要做什么？」
  await page.goto(`${base}/#/chat`)
  await page.getByRole('heading', { name: '要做什么？' }).waitFor()
  await page.getByLabel('对代理人说').fill('评审最多几轮？')
  await page.getByRole('button', { name: '发送' }).click()
  await page.locator('[data-live]').waitFor()
  await page.evaluate(() => {
    const w = window as unknown as { flashed: boolean }
    w.flashed = false
    new MutationObserver(() => {
      if ([...document.querySelectorAll('h1')].some(h => h.textContent === '要做什么？')) w.flashed = true
    }).observe(document.body, { subtree: true, childList: true })
  })
  release([
    { type: 'read', id: 'r1', tool: 'list_tasks', args: '{}' },
    { type: 'done', ok: true, chat: 'c0c' },
  ])
  await page.waitForURL(/#\/chat\/c0c$/)
  await page.getByText('3 轮以内通过的占九成').waitFor()
  await page.waitForTimeout(300)
  check('新对话第一轮结束、跳到这个对话时，不闪回「要做什么？」', !(await page.evaluate(() => (window as unknown as { flashed: boolean }).flashed)))
  // 3. 新对话发出去之后、回复结束之前去了「全部对话」：回复结束后不被拉回那个对话
  await page.goto(`${base}/#/chat`)
  await page.getByRole('heading', { name: '要做什么？' }).waitFor()
  await page.getByLabel('对代理人说').fill('凭据页怎么样了？')
  await page.getByRole('button', { name: '发送' }).click()
  await page.locator('[data-live]').waitFor()
  await page.evaluate(() => (location.hash = '#/chat/all'))
  await page.getByRole('heading', { name: '全部对话' }).waitFor()
  release([{ type: 'done', ok: true, chat: 'c0d' }])
  await page.waitForTimeout(800)
  check('新对话回复进行中去了「全部对话」：回复结束后仍停在「全部对话」', page.url().endsWith('#/chat/all'), page.url())
  // 4. 新对话发出去之后、回复结束之前离开了对话页（去了任务列表）：回复结束后不被拉回来
  await page.goto(`${base}/#/chat`)
  await page.getByRole('heading', { name: '要做什么？' }).waitFor()
  await page.getByLabel('对代理人说').fill('最近有哪些任务？')
  await page.getByRole('button', { name: '发送' }).click()
  await page.locator('[data-live]').waitFor()
  await page.evaluate(() => (location.hash = '#/tasks'))
  await page.waitForURL(/#\/tasks$/)
  release([{ type: 'done', ok: true, chat: 'c0e' }])
  await page.waitForTimeout(800)
  check('新对话回复进行中离开了对话页：回复结束后仍停在去的页面', page.url().endsWith('#/tasks'), page.url())
  await page.unroute('**/api/chats')
  // 减少动态效果：进场动效关掉
  const anim = async () =>
    page.evaluate(() => {
      const d = document.createElement('div')
      d.className = 'animate-enter motion-reduce:animate-none'
      document.body.append(d)
      const name = getComputedStyle(d).animationName
      d.remove()
      return name
    })
  const normal = await anim()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const reduced = await anim()
  check('进场动效：平时有，系统设置了减少动态效果时关掉', normal === 'enter' && reduced === 'none', { normal, reduced })
  await page.context().close()
}

// 截图和 390 宽
const widths: Record<string, number> = {}
for (const scheme of ['light', 'dark'] as const)
  for (const width of WIDTHS)
    for (const [name, hash, ready] of [
      ['new', '#/chat', 'heading'],
      ['chat', `#/chat/${MAIN}`, 'proposal'],
      ['all', '#/chat/all', 'list'],
      ['archived', '#/chat/archived', 'empty'],
    ] as const) {
      const page = await open(width, scheme, hash)
      await (
        ready === 'heading'
          ? page.getByRole('heading', { name: '要做什么？' })
          : ready === 'proposal'
            ? page.locator('section[data-slot=card]').first()
            : ready === 'empty'
              ? page.getByText(/^没有归档的对话。/)
              : page.locator('main li').first()
      ).waitFor()
      if (width === 390) widths[`${scheme}-${name}`] = await page.evaluate(() => document.documentElement.scrollWidth)
      // 全部对话、已归档是普通的长页面（整页滚）；新对话和一个对话是一屏高的外壳
      await layout(page, name, width, scheme, name === 'new' || name === 'chat')
      await stableShot(page, `chats-${name}-${scheme}-${width}.png`)
      await page.context().close()
    }
// ---- 输入框一直贴在窗口底部（宽屏）：记录很长、窗口矮、滚过之后、从画板回来之后，页面都不比窗口高，输入框不会被顶上去 ----
for (const [width, height, chat] of [
  [1920, 1080, 'c0b'],
  [1920, 1080, 'c0f'],
  [1920, 600, MAIN],
  [1440, 900, 'c0b'],
] as const) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  await page.clock.setFixedTime(new Date(NOON))
  await page.goto(`${base}/#/chat/${chat}`)
  await page.locator('[data-msg=assistant]').first().waitFor()
  await page.waitForTimeout(500)
  const state = async () => {
    const box = await composerBox(page)
    return { ...(await page.evaluate(() => ({ docH: document.documentElement.scrollHeight, vh: innerHeight, scrollY }))), composerBottom: box === null ? 0 : Math.round(box.y + box.height) }
  }
  const atBottom = (s: { docH: number; vh: number; scrollY: number; composerBottom: number }) => s.docH === s.vh && s.scrollY === 0 && s.composerBottom > s.vh - 40
  const opened = await state()
  await page.mouse.move(width / 2, height / 2)
  await page.mouse.wheel(0, 3000)
  await page.waitForTimeout(400)
  const wheeled = await state()
  let back = wheeled
  if (chat === MAIN) {
    await page.getByRole('button', { name: '在画板里看整个流程' }).click()
    await page.locator('.react-flow__node').first().waitFor()
    await page.getByRole('button', { name: '回到对话' }).click()
    await page.waitForTimeout(500)
    back = await state()
  }
  check(`${width}×${height}（对话 ${chat}）：页面不比窗口高，输入框贴在底部；滚过${chat === MAIN ? '、从画板回来' : ''}之后也是`, atBottom(opened) && atBottom(wheeled) && atBottom(back), {
    opened,
    wheeled,
    back,
  })
  await context.close()
}

// ---- 画板（对话 c0a 的工作流修改）：整页看整个流程，节点、连线、回头的虚线；只读；回到对话 ----
{
  const page = await open(1440, 'light', `#/chat/${MAIN}`)
  const wf = page.locator('section[data-slot=card][aria-label="修改：standard"]')
  await wf.waitFor()
  await wf.getByLabel('我看过上面的权限改动，确认要这样改').check()
  await wf.getByRole('button', { name: '在画板里看整个流程' }).click()
  const canvas = page.getByRole('region', { name: 'standard 的流程图' })
  await canvas.locator('.react-flow__node').first().waitFor()
  await page.waitForTimeout(500)
  check('打开画板后焦点在「回到对话」上', (await page.evaluate(() => document.activeElement?.textContent)) === '回到对话')
  const stages = await canvas.locator('[data-stage]').evaluateAll((els: Element[]) => els.map(e => e.getAttribute('data-stage')))
  const changed = await canvas
    .locator('[data-stage]')
    .filter({ hasText: '修改' })
    .evaluateAll((els: Element[]) => els.map(e => e.getAttribute('data-stage')))
  const dashed = await canvas.locator('.react-flow__edge.back path.react-flow__edge-path').evaluateAll((els: Element[]) => els.map(e => getComputedStyle(e).strokeDasharray))
  const solid = await canvas.locator('.react-flow__edge:not(.back)').count()
  const arrows = await canvas.locator('.react-flow__edge path.react-flow__edge-path').evaluateAll((els: Element[]) => els.map(e => e.getAttribute('marker-end') ?? ''))
  check('每条连线都有箭头（看得出往哪边回）', arrows.length > 0 && arrows.every((m: string) => m.startsWith('url(')), { arrows })
  check(
    '画板：整页显示整个流程（5 个阶段），改了的阶段标「修改」；往下走的 4 条连线和回头的虚线（不通过、轮数用完、打回）',
    JSON.stringify(stages) === JSON.stringify(['spec', 'build', 'test', 'review', 'deliver']) &&
      JSON.stringify(changed) === JSON.stringify(['test', 'review']) &&
      solid === 4 &&
      dashed.length >= 3 &&
      dashed.every((d: string) => d !== 'none' && d !== ''),
    { stages, changed, solid, dashed },
  )
  const ro = {
    connectable: await canvas.locator('.react-flow__handle.connectable').count(),
    selectable: await canvas.locator('.react-flow__node.selectable').count(),
    controls: await canvas.locator('.react-flow__controls button').count(),
    head: await page.locator('header', { hasText: '回到对话' }).innerText(),
  }
  check(
    '画板只读：不能连线、不能选中；有缩放按钮；头上写着「standard · 5 个阶段，改了 2 个」',
    ro.connectable === 0 && ro.selectable === 0 && ro.controls >= 2 && ro.head.includes('standard · 5 个阶段，改了 2 个'),
    ro,
  )
  // 拖动一个节点：位置跟着变（能拖）
  const node = canvas.locator('.react-flow__node').first()
  const before = await node.boundingBox()
  const [cx, cy] = [before!.x + before!.width / 2, before!.y + before!.height / 2]
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  await page.mouse.move(cx + 120, cy + 80, { steps: 5 })
  await page.mouse.up()
  const after = await node.boundingBox()
  check('画板能拖动节点', after !== null && Math.abs(after.x - before!.x) > 50, { before, after })
  await page.getByRole('button', { name: '回到对话' }).click()
  await wf.waitFor()
  await page.waitForTimeout(300)
  check(
    '「回到对话」回到这个对话的这张卡片（在屏幕里，焦点在「在画板里看整个流程」上），卡片上的勾选还在',
    (await wf.getByLabel('我看过上面的权限改动，确认要这样改').isChecked()) &&
      (await page.evaluate(() => document.activeElement?.textContent)) === '在画板里看整个流程' &&
      (await wf.evaluate((e: Element) => {
        const r = e.getBoundingClientRect()
        return r.bottom > 0 && r.top < innerHeight
      })),
  )
  await page.context().close()
}
// 画板的代码没下载下来（例如平台升级后旧文件没了）：显示原因，能回到对话，页面不空白
{
  const page = await open(1440, 'light', `#/chat/${MAIN}`)
  const before = errors.length
  await page.route('**/FlowCanvas-*.js', (r: any) => r.abort())
  await page.getByRole('button', { name: '在画板里看整个流程' }).click()
  const alert = page.getByRole('alert').filter({ hasText: '画板没有加载出来' })
  await alert.waitFor()
  await page.getByRole('button', { name: '回到对话' }).click()
  check('画板加载失败：显示原因和「回到对话」，回去后对话还在', (await page.locator('section[data-slot=card][aria-label="修改：standard"]').isVisible()) && (await alert.count()) === 0)
  // 故意拦下的那次下载会在控制台留一条「Failed to load resource」：这是预期的，不算页面的错误
  errors.splice(before, errors.length - before, ...errors.slice(before).filter(e => !e.includes('Failed to load resource')))
  await page.context().close()
}
for (const scheme of ['light', 'dark'] as const)
  for (const width of WIDTHS) {
    const page = await open(width, scheme, `#/chat/${MAIN}`)
    await page.getByRole('button', { name: '在画板里看整个流程' }).click()
    await page.locator('.react-flow__node').first().waitFor()
    await page.waitForTimeout(600)
    if (width === 390) widths[`${scheme}-canvas`] = await page.evaluate(() => document.documentElement.scrollWidth)
    // 画板里的节点和连线是 React Flow 画的：可以拖到画布外面，所以画布本身不查，只查外壳
    await layout(page, 'canvas', width, scheme, true, ['.react-flow'])
    if (scheme === 'light') {
      // 每条连线上每隔 4 像素取一个点，看有没有落在哪个阶段的方框里（四边各让 3 像素：线的两头贴着方框的边）
      const through = await page.evaluate(() => {
        const boxes = [...document.querySelectorAll('[data-stage]')].map(e => ({ id: e.getAttribute('data-stage'), r: e.getBoundingClientRect() }))
        const hits: string[] = []
        for (const path of document.querySelectorAll<SVGPathElement>('.react-flow__edge path.react-flow__edge-path')) {
          const m = path.getScreenCTM()!
          for (let d = 0; d <= path.getTotalLength(); d += 4) {
            const p = path.getPointAtLength(d).matrixTransform(m)
            const box = boxes.find(b => p.x > b.r.left + 3 && p.x < b.r.right - 3 && p.y > b.r.top + 3 && p.y < b.r.bottom - 3)
            if (box !== undefined) {
              hits.push(`${path.closest('.react-flow__edge')?.getAttribute('data-id')} → ${box.id}`)
              break
            }
          }
        }
        return hits
      })
      check(`画板 ${width} 宽：连线不从别的阶段后面穿过（回头的线走空隙，看得出回到哪个阶段）`, through.length === 0, { through })
    }
    await stableShot(page, `chats-canvas-${scheme}-${width}.png`)
    await page.context().close()
  }

// ---- 卡片的操作（对话 c0f）：新任务原地修改后创建；工作流修改勾选权限后保存；模板按字段列出、请它重提；处理过的卡片 ----
{
  const page = await open(1440, 'light', `#/chat/${ACT}`)
  const card = (name: string) => page.locator(`section[data-slot=card][aria-label="${name}"]`)
  const task = card('新任务：加安装说明')
  await task.waitFor()
  check(
    '新任务卡片：仓库、工作流、需求三行；「不创建」「修改」「创建任务」；右上角「待确认」',
    JSON.stringify(await task.locator('dt').allInnerTexts()) === '["仓库","工作流","需求"]' &&
      (await task.getByRole('button', { name: '不创建' }).count()) === 1 &&
      (await task.getByRole('button', { name: '修改' }).count()) === 1 &&
      (await task.getByRole('button', { name: '创建任务' }).count()) === 1 &&
      (await task.getByText('待确认').isVisible()),
  )
  await task.getByRole('button', { name: '修改' }).click()
  check('「修改」：卡片原地变成表单（仓库、工作流可选，需求可改）', (await task.locator('select').count()) === 2 && (await task.locator('textarea').count()) === 1)
  await task.locator('textarea').fill('在 README.md 里加一节安装，写清楚怎么装依赖。')
  await task.getByRole('button', { name: '改好了' }).click()
  check('「改好了」回到三行，需求是改过的', (await task.locator('dd').nth(2).innerText()) === '在 README.md 里加一节安装，写清楚怎么装依赖。')
  await task.getByRole('button', { name: '创建任务' }).click()
  await task.getByRole('status').filter({ hasText: '已创建任务' }).waitFor({ state: 'attached' })
  await page.waitForTimeout(500)
  const created = chats.taskProposals(ACT)[0]!.created
  check('建好了但没能开始运行：提示留在卡片上（卡片不重新挂载）', (await task.getByText('任务已创建，但没能开始运行').count()) === 1)
  const style = async (el: any) => el.evaluate((e: Element) => ({ shadow: getComputedStyle(e).boxShadow, bg: getComputedStyle(e).backgroundColor }))
  const handled = await style(task)
  check(
    '创建任务：用改过的需求建成（操作人 web）；卡片变成处理过的样子：内容留着、没有阴影、透明底、「待确认」淡出、按钮收起不能点；页面上不写结果，只给读屏',
    created?.actor === 'web' &&
      store.get(created.taskId)?.request === '在 README.md 里加一节安装，写清楚怎么装依赖。' &&
      handled.shadow.split(/,(?![^(]*\))/).every((l: string) => l.trim() === 'none' || l.trim().startsWith('rgba(0, 0, 0, 0)')) &&
      handled.bg === 'rgba(0, 0, 0, 0)' &&
      (await task.locator('dd').nth(2).innerText()).startsWith('在 README.md') &&
      (await task.getByText('待确认').evaluate((e: Element) => getComputedStyle(e).opacity)) === '0' &&
      (await task.locator('[inert]').count()) === 1 &&
      (await task.getByRole('status').evaluate((e: Element) => e.className.includes('sr-only'))),
    { created, handled },
  )

  const wf = card('修改：standard')
  check(
    '工作流修改卡片：「5 个阶段，改了 3 个」；只列改到的阶段，一处一行（修改的小标签、阶段名、改了什么）；只改了工作说明的 spec 只写阶段名',
    (await wf.locator('p > span').first().innerText()) === '5 个阶段，改了 3 个' &&
      JSON.stringify((await wf.locator('li').allInnerTexts()).map((l: string) => l.split('\n').slice(0, 2).join(' '))) === '["修改 spec","修改 test","修改 review"]' &&
      (await wf.locator('li').filter({ hasText: 'spec' }).innerText()) === '修改\nspec' &&
      (await wf.locator('li').filter({ hasText: 'review' }).innerText()).includes('轮数 5 → 3'),
    { lines: await wf.locator('li').allInnerTexts(), head: await wf.locator('p > span').first().innerText() },
  )
  check(
    '工作流修改卡片上没有「工作说明改了」「说明改了」（只说改了、不说改成什么）',
    !(await wf.innerText()).includes('工作说明改了') && !(await wf.innerText()).includes('说明改了') && !(await wf.innerText()).includes('另外：'),
    await wf.innerText(),
  )
  check(
    '工作流修改卡片：理由和与现在版本的差异默认展开（按钮是「收起全文」）',
    (await wf.locator('button[aria-expanded=true]', { hasText: '收起全文' }).count()) === 1 &&
      (await wf.getByText('评审 3 轮').count()) === 1 &&
      (await wf.getByText('和现在的第 1 版比').count()) === 1 &&
      (await wf.locator('pre').count()) === 1,
  )
  const save = wf.getByRole('button', { name: '保存', exact: true })
  check('放宽权限：多一块说明，勾选之前「保存」不能点', (await wf.getByText('这次修改会放宽权限。').count()) === 1 && (await save.isDisabled()))
  await wf.getByLabel('我看过上面的权限改动，确认要这样改').check()
  await save.click()
  await wf.getByRole('status').filter({ hasText: '已保存为第 2 版' }).waitFor({ state: 'attached' })
  check('勾选后保存成新版本（操作人 web），卡片变成处理过的', store.convention('workflow', 'standard')?.version === 2 && store.convention('workflow', 'standard')?.actor === 'web')

  const tpl = card('修改：Agent 模板 reviewer')
  check(
    '模板的提议：全文和理由照旧收起（只有修改工作流的默认展开）',
    (await tpl.locator('button[aria-expanded=false]', { hasText: '看全文和理由' }).count()) === 1 && (await tpl.locator('pre').count()) === 0,
  )
  check(
    '模板的提议：按字段一处一行',
    (await tpl.locator('li').allInnerTexts()).some((t: string) => t.includes('模型 默认 → deepseek-pro')),
    await tpl.locator('li').allInnerTexts(),
  )
  // 「修改」：输入一句话请它重提。发话由页面拦下：记下请求，往存储里放新的一版、把旧的标成被代替，再放行
  let body: Record<string, unknown> | undefined
  await page.route('**/api/chats', async (route: any) => {
    if (route.request().method() !== 'POST') return route.continue()
    body = route.request().postDataJSON()
    const old = chats.proposal(body!.revises as number)!
    const seq = chats.append(ACT, { at: NOON, role: 'user', text: String(body!.text), actor: 'web', revises: old.id }) as number
    chats.append(ACT, { at: NOON + 2, role: 'assistant', text: '改好了，这是新的一版。', call: { usage: zero, ms: 1, reads: [] } })
    const next = chats.addProposal(
      {
        chatId: ACT,
        call: `chat/${ACT}/${seq}`,
        kind: 'template',
        name: 'reviewer',
        baseVersion: old.baseVersion,
        content: old.content.replace('deepseek-pro', 'deepseek-flash'),
        rationale: '按你说的',
        permissions: [],
        revises: old.id,
      },
      NOON + 1,
    )
    chats.markReplaced(old.id, next.id)
    await route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: `${JSON.stringify({ type: 'done', ok: true, chat: ACT })}\n` })
  })
  await tpl.getByRole('button', { name: '修改' }).click()
  await tpl.getByLabel('哪里要改？代理人会按你说的重新提一版。').fill('模型用 flash')
  await tpl.getByRole('button', { name: '让它重提' }).click()
  await page.getByText('改好了，这是新的一版。').waitFor()
  const tpls = page.locator('section[data-slot=card][aria-label="修改：Agent 模板 reviewer"]')
  await page.waitForTimeout(300)
  check(
    '重提：带上提议号和这句话；旧的变成处理过的（已经有新的一版），新的一版待确认',
    body?.revises === chats.proposals(ACT).find(p => p.kind === 'template' && p.replacedBy !== undefined)?.id &&
      body?.text === '模型用 flash' &&
      (await tpls.count()) === 2 &&
      (await tpls.first().getByRole('status').innerText()) === '已经有新的一版' &&
      !(await tpls.nth(1).getByRole('button', { name: '不保存' }).isDisabled()) &&
      (await tpls.nth(1).getByText('待确认').isVisible()),
    {
      body,
      count: await tpls.count(),
      status: await tpls.first().getByRole('status').innerText(),
      views: web.detail(ACT)?.proposals.map(v => [v.proposal.id, v.state, v.permissions]),
      replaced: chats.proposals(ACT).map(p => [p.id, p.kind, p.replacedBy]),
    },
  )
  await page.unroute('**/api/chats')
  await tpls.nth(1).getByRole('button', { name: '不保存' }).click()
  await tpls.nth(1).getByRole('status').filter({ hasText: '没有保存' }).waitFor({ state: 'attached' })
  check('「不保存」：记下放弃（操作人 web），卡片变成处理过的', chats.proposals(ACT).at(-1)?.dropped?.actor === 'web')
  // 换个对话再回来：处理过的卡片还是处理过的样子（状态来自服务端，不在页面里）
  await page.goto(`${base}/#/chat/${MAIN}`)
  await page.goto(`${base}/#/chat/${ACT}`)
  await card('修改：standard').waitFor()
  check('刷新后处理过的卡片仍是处理过的样子', (await page.locator('section[data-slot=card] [inert]').count()) === 4)
  await page.context().close()
}

// 处理过的卡片：截图和 390 宽
for (const scheme of ['light', 'dark'] as const)
  for (const width of WIDTHS) {
    const page = await open(width, scheme, `#/chat/${ACT}`)
    await page.locator('section[data-slot=card]').first().waitFor()
    if (width === 390) widths[`${scheme}-handled`] = await page.evaluate(() => document.documentElement.scrollWidth)
    // 这个对话前面聊了很多轮、带三张卡片：#157 之前页面会被撑得比窗口高
    await layout(page, 'handled', width, scheme, true)
    await stableShot(page, `chats-handled-${scheme}-${width}.png`)
    await page.context().close()
  }
check(
  '390 宽不横向滚动（新对话、一个对话、全部对话、处理过的卡片）',
  Object.values(widths).every(w => w <= 390),
  widths,
)
check('页面没有脚本错误', errors.length === 0, errors)
await browser.close()
server.close()
credentials.close()
store.close()
rmSync(dir, { recursive: true, force: true })

const ok = Object.values(checks).every(Boolean)
const atEnd = codeState()
writeFileSync(join(out, 'report.json'), JSON.stringify({ ok, ...atStart, ...(atEnd.commit !== atStart.commit ? { commitAtEnd: atEnd.commit } : {}), checks, errors, shots }, null, 1))
console.log(JSON.stringify({ ok, failed: Object.keys(checks).filter(k => !checks[k]) }, null, 1))
process.exit(ok ? 0 : 1)
