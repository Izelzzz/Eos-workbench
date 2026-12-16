// 设置页「Git 令牌」的 E2E：启动真实的 eos web（不设 EOS_MASTER_KEY，平台自己生成密钥），用 Playwright 在页面上添加、更换、删除令牌，截图。
// 核对：页面、接口响应、服务的输出、数据目录里的所有文件（数据库、WAL、日志）都找不到凭据的值；页面上没有「主密钥」这个词。
// 再设上另一把 EOS_MASTER_KEY 启动一次：那一行写读不出来、说怎么读回来；重新录入后恢复。
// 截图：1440 宽和 390 宽，亮色和暗色。结果写到 <输出目录>/report.json。
// 用法：node --import tsx scripts/credentials-web-e2e.ts <输出目录>
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright') as { chromium: { launch: () => Promise<any> } }

const ROOT = join(import.meta.dirname, '..')
const out = process.argv[2] ?? join(ROOT, '.eos', 'credentials-web')
const data = join(ROOT, '.eos', 'credentials-web-data')
rmSync(data, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const VALUE = `ghp_e2e_${randomBytes(12).toString('hex')}`
const VALUE2 = `ghp_e2e_${randomBytes(12).toString('hex')}`
const key = randomBytes(32).toString('base64')

const servers: ChildProcess[] = []
process.on('exit', () => {
  for (const p of servers) p.kill('SIGKILL')
})

const start = (port: number, withKey: boolean) =>
  new Promise<{ p: ChildProcess; output: () => string }>((resolve, reject) => {
    let output = ''
    const env: NodeJS.ProcessEnv = { ...process.env, DEEPSEEK_API_KEY: 'unused-in-this-e2e', ...(withKey ? { EOS_MASTER_KEY: key } : {}) }
    if (!withKey) delete env.EOS_MASTER_KEY
    const p = spawn(process.execPath, ['--import', 'tsx', join(ROOT, 'src', 'cli.ts'), 'web', '--port', String(port), '--data', data], { cwd: ROOT, env })
    servers.push(p)
    const on = (b: Buffer) => {
      output += b.toString()
      if (/http:\/\/127\.0\.0\.1:\d+/.test(output)) resolve({ p, output: () => output })
    }
    p.stdout.on('data', on)
    p.stderr.on('data', on)
    p.on('exit', c => reject(new Error(`eos web 退出了（${c}）：${output}`)))
  })

const filesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap(n => {
    const f = join(dir, n)
    return statSync(f).isDirectory() ? filesUnder(f) : [f]
  })

const checks: Record<string, boolean> = {}
const responses: string[] = []
const browser = await chromium.launch()
const errors: string[] = []

const withPage = async (base: string, width = 1440, colorScheme: 'light' | 'dark' = 'light') => {
  const page = await browser.newPage({ viewport: { width, height: 860 }, deviceScaleFactor: 2, colorScheme })
  page.on('pageerror', (e: Error) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (m: any) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`)
  })
  page.on('response', async (r: any) => {
    if (r.url().includes('/api/')) responses.push(await r.text().catch(() => ''))
  })
  await page.goto(`${base}/#/settings/git`)
  return page
}

/** 当前页面的 1440/390 × 亮/暗 四张截图。 */
const shots = async (base: string, name: string, ready: string) => {
  for (const width of [1440, 390])
    for (const scheme of ['light', 'dark'] as const) {
      const p = await withPage(base, width, scheme)
      await p.waitForSelector(ready)
      await p.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: true })
      if (width === 390) checks[`${name}：390 宽没有横向滚动（${scheme}）`] = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 0)
      await p.close()
    }
}

// 1. 不设 EOS_MASTER_KEY：平台自己生成密钥，在设置的「Git 令牌」页签里添加、更换、删除。
const a = await start(4391, false)
const base = 'http://127.0.0.1:4391'
let page = await withPage(base)
const rowOf = (p: any, name: string) => p.locator('section[aria-label="Git 令牌"] > div', { hasText: name }).first()
const rows = (p: any) => p.locator('section[aria-label="Git 令牌"] > div:has(button[aria-label$="的操作"])')
const add = async (host: string, value: string) => {
  await page.getByRole('button', { name: '添加' }).click()
  await page.fill('#git-host', host)
  await page.fill('#git-token', value)
  checks['令牌输入框是密码框，截图里看不到明文'] = (await page.locator('#git-token').getAttribute('type')) === 'password'
  const guide = await page.getByRole('dialog').innerText()
  checks['添加对话框按主机给出去哪里创建令牌、要哪些权限'] =
    host === 'github.com'
      ? guide.includes('Fine-grained tokens') && guide.includes('Pull requests') && !guide.includes('write_repository')
      : guide.includes('write_repository') && !guide.includes('Fine-grained tokens')
  await page.getByRole('dialog').getByRole('button', { name: '显示' }).click()
  const shown = await page.locator('#git-token').getAttribute('type')
  await page.getByRole('dialog').getByRole('button', { name: '隐藏' }).click()
  checks['令牌输入框可以切换成明文再切回密文'] = shown === 'text' && (await page.locator('#git-token').getAttribute('type')) === 'password'
  await page.screenshot({ path: join(out, '1-filling.png') })
  await page.getByRole('button', { name: '添加', exact: true }).last().click()
  await rowOf(page, host).waitFor()
}
await page.waitForSelector('text=还没有 Git 令牌')
await add('github.com', VALUE)
await add('gitlab.example.com', VALUE2)
await page.screenshot({ path: join(out, '2-saved.png') })
const ADDED = /添加于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/
checks['列表显示两个主机，都写「添加于」和具体时间'] =
  (await rows(page).count()) === 2 && ADDED.test(await rowOf(page, 'github.com').innerText()) && ADDED.test(await rowOf(page, 'gitlab.example.com').innerText())
await rowOf(page, 'github.com').getByRole('button', { name: 'github.com 的操作' }).click()
await page.getByRole('menuitem', { name: '更换令牌' }).click()
await page.fill('#secret', `${VALUE}-replaced`)
await page.getByRole('button', { name: '保存', exact: true }).click()
await page.locator('#secret').waitFor({ state: 'detached' })
checks['更换令牌后还是两个主机'] = (await rows(page).count()) === 2
await page.waitForFunction(() => document.querySelector('section[aria-label="Git 令牌"]')?.textContent?.includes('修改于'))
checks['更换后这一行写「修改于」和具体时间'] = /修改于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(await rowOf(page, 'github.com').innerText())
await page.reload()
await rowOf(page, 'github.com').waitFor()
const html = await page.content()
checks['页面 HTML 里没有值（刷新后）'] = !html.includes(VALUE) && !html.includes(VALUE2)
await rowOf(page, 'gitlab.example.com').getByRole('button', { name: 'gitlab.example.com 的操作' }).click()
await page.getByRole('menuitem', { name: '删除令牌' }).click()
await page.getByRole('button', { name: '删除', exact: true }).click()
await rowOf(page, 'gitlab.example.com').waitFor({ state: 'detached' })
checks['删除（先确认）后列表只剩一个主机'] = (await rows(page).count()) === 1
checks['页面上没有「主密钥」这个词'] = !(await page.locator('body').innerText()).includes('主密钥')
await page.screenshot({ path: join(out, '3-deleted.png') })
await shots(base, '4-auto-key', 'section[aria-label="Git 令牌"]')
a.p.kill('SIGTERM')
await new Promise(r => a.p.once('exit', r))
const serverOutput = a.output()

// 2. 后来设了 EOS_MASTER_KEY（和自动生成的不同）：github.com 读不出来，这一行说怎么读回来；重新录入后恢复。
const b = await start(4392, true)
const base2 = 'http://127.0.0.1:4392'
page = await withPage(base2)
await rowOf(page, 'github.com').waitFor()
await page.waitForSelector('section[aria-label="Git 令牌"] >> text=读不出来')
const staleText = await rowOf(page, 'github.com').innerText()
checks['换了密钥后这一行写「读不出来」，上面说去掉 EOS_MASTER_KEY 就能读回来'] =
  staleText.includes('读不出来') && /github\.com 读不出来，用到的任务会失败：.*去掉 EOS_MASTER_KEY 后重启平台就能读回来/.test(await page.locator('[role=alert]').first().innerText())
checks['换了密钥后页面上没有「主密钥」这个词'] = !(await page.locator('body').innerText()).includes('主密钥')
await shots(base2, '5-stale', 'section[aria-label="Git 令牌"] >> text=读不出来')
await rowOf(page, 'github.com').getByRole('button', { name: 'github.com 的操作' }).click()
await page.getByRole('menuitem', { name: '更换令牌' }).click()
await page.fill('#secret', VALUE)
await page.getByRole('button', { name: '保存', exact: true }).click()
await page.waitForSelector('section[aria-label="Git 令牌"] >> text=读不出来', { state: 'detached' })
checks['重新录入后恢复，写「修改于」和具体时间'] = /修改于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(await rowOf(page, 'github.com').innerText())
await page.screenshot({ path: join(out, '6-re-entered.png') })
b.p.kill('SIGTERM')
await new Promise(r => b.p.once('exit', r))
await browser.close()

const all = [VALUE, VALUE2, `${VALUE}-replaced`]
const leakIn = (s: string | Buffer) => all.some(v => s.includes(v))
const dataFiles = filesUnder(data)
checks['接口响应里没有值'] = responses.length > 0 && !responses.some(leakIn)
checks['服务的输出里没有值'] = !leakIn(serverOutput) && !leakIn(b.output())
checks['数据目录（数据库、WAL、日志）里没有值'] = dataFiles.length > 0 && !dataFiles.some(f => leakIn(readFileSync(f)))
checks['页面没有报错'] = errors.length === 0

const report = {
  checks,
  passed: Object.values(checks).filter(Boolean).length,
  total: Object.keys(checks).length,
  responses: responses.length,
  dataFiles: dataFiles.map(f => f.slice(data.length + 1)),
  errors,
}
writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
process.exit(report.passed === report.total ? 0 : 1)
