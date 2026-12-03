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
const composerBox = async (page: any) => page.getByLabel('对代理人说').locator('xpath=..').boundingBox()

{
  const page = await open(1440, 'light', '#/chat')
  await page.getByRole('heading', { name: '要做什么？' }).waitFor()
  const recent = await page.locator('section[aria-labelledby=chat-home] li a').allInnerTexts()
  check(
    '新对话：「要做什么？」、最近 4 个对话（最近的在前）、「全部对话」；顶栏的名字是「新对话」，右边没有「新对话」按钮',
    recent.length === 4 &&
      recent[0]!.startsWith('给开发阶段加一条检查') &&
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
  check('提议的卡片在提出它的那一轮回复后面', (await page.locator('[data-msg=assistant] ~ * .chat-proposal, [data-msg=assistant] + * .chat-proposal').count()) === 1)
  // 卡片的状态：勾上确认，换到别的对话再回来，勾选清掉
  const allow = page.locator('.chat-allow input[type=checkbox]')
  await allow.check()
  await page.getByRole('button', { name: /给开发阶段加一条检查/ }).click()
  await page.getByRole('menuitem', { name: /发布流程加一步安全扫描/ }).click()
  await page.waitForURL(/#\/chat\/c0b$/)
  await page.getByText('release 一共 12 个阶段').waitFor()
  await page.getByRole('button', { name: /发布流程加一步安全扫描/ }).click()
  await page.getByRole('menuitem', { name: /给开发阶段加一条检查/ }).click()
  await page.locator('.chat-allow input[type=checkbox]').waitFor()
  check('换到别的对话再回来，卡片上的勾选清掉了', !(await page.locator('.chat-allow input[type=checkbox]').isChecked()))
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
  check('「全部对话」列出 5 个对话', (await page.locator('main li').count()) === 5)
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
    midway === 0 && page.url().endsWith('#/chat/c0b') && (await page.getByText('release 一共 12 个阶段').count()) === 1 && (await page.locator('.chat-proposal').count()) === 0,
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
  for (const width of [1440, 390])
    for (const [name, hash, ready] of [
      ['new', '#/chat', 'heading'],
      ['chat', `#/chat/${MAIN}`, 'proposal'],
      ['all', '#/chat/all', 'list'],
    ] as const) {
      const page = await open(width, scheme, hash)
      await (ready === 'heading' ? page.getByRole('heading', { name: '要做什么？' }) : ready === 'proposal' ? page.locator('.chat-proposal') : page.locator('main li').first()).waitFor()
      if (width === 390) widths[`${scheme}-${name}`] = await page.evaluate(() => document.documentElement.scrollWidth)
      await stableShot(page, `chats-${name}-${scheme}-${width}.png`)
      await page.context().close()
    }
check(
  '390 宽不横向滚动（新对话、一个对话、全部对话）',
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
