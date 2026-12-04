// 凭据页的 E2E：启动真实的 eos web（不设 EOS_MASTER_KEY，平台自己生成密钥），用 Playwright 在页面上保存、替换、删除凭据，截图。
// 核对：页面、接口响应、服务的输出、数据目录里的所有文件（数据库、WAL、日志）都找不到凭据的值；页面上没有「主密钥」这个词。
// 再设上另一把 EOS_MASTER_KEY 启动一次：页面列出读不出来的凭据、说怎么读回来；重新录入后提示消失。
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
  await page.goto(`${base}/#/credentials`)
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

// 1. 不设 EOS_MASTER_KEY：平台自己生成密钥，直接保存、替换、删除。
const a = await start(4391, false)
const base = 'http://127.0.0.1:4391'
let page = await withPage(base)
await page.waitForSelector('text=还没有凭据。')
await page.getByLabel('名字').fill('github.com')
await page.getByLabel('值').fill(VALUE)
await page.screenshot({ path: join(out, '1-filling.png') })
checks['值输入框是密码框，截图里看不到明文'] = (await page.getByLabel('值').getAttribute('type')) === 'password'
await page.getByRole('button', { name: '保存' }).click()
await page.waitForSelector('text=已保存凭据 github.com')
checks['保存后输入框清空'] = (await page.getByLabel('值').inputValue()) === ''
await page.getByLabel('名字').fill('deepseek')
await page.getByRole('combobox').selectOption('api-key')
await page.getByLabel('值').fill(VALUE2)
await page.getByRole('button', { name: '保存' }).click()
await page.waitForSelector('text=已保存凭据 deepseek')
await page.screenshot({ path: join(out, '2-saved.png') })
const rows = await page.locator('table.tasks tbody tr').allInnerTexts()
checks['列表显示两条凭据和类型'] = rows.length === 2 && rows[0]!.includes('deepseek') && rows[0]!.includes('模型 API key') && rows[1]!.includes('github.com') && rows[1]!.includes('Git 令牌')
await page.getByLabel('名字').fill('github.com')
await page.getByLabel('值').fill(`${VALUE}-replaced`)
await page.getByRole('button', { name: '保存' }).click()
await page.waitForSelector('text=已替换凭据 github.com')
checks['同名保存是替换，类型沿用原来的'] =
  (await page.locator('table.tasks tbody tr').count()) === 2 && (await page.locator('table.tasks tbody tr', { hasText: 'github.com' }).innerText()).includes('Git 令牌')
await page.reload()
await page.waitForSelector('table.tasks tbody tr')
const html = await page.content()
checks['页面 HTML 里没有值（刷新后）'] = !html.includes(VALUE) && !html.includes(VALUE2)
page.once('dialog', (d: any) => d.accept())
await page.locator('table.tasks tbody tr', { hasText: 'deepseek' }).getByRole('button', { name: '删除' }).click()
await page.waitForSelector('text=已删除凭据 deepseek')
checks['删除后列表只剩一条'] = (await page.locator('table.tasks tbody tr').count()) === 1
checks['页面上没有「主密钥」这个词'] = !(await page.locator('body').innerText()).includes('主密钥')
checks['可用的凭据状态写「可用」'] = (await page.locator('table.tasks tbody tr', { hasText: 'github.com' }).innerText()).includes('可用')
await page.screenshot({ path: join(out, '3-deleted.png') })
await shots(base, '4-auto-key', 'table.tasks tbody tr')
a.p.kill('SIGTERM')
await new Promise(r => a.p.once('exit', r))
const serverOutput = a.output()

// 2. 后来设了 EOS_MASTER_KEY（和自动生成的不同）：github.com 读不出来，页面说怎么读回来；重新录入后提示消失。
const b = await start(4392, true)
const base2 = 'http://127.0.0.1:4392'
page = await withPage(base2)
await page.waitForSelector('text=github.com 读不出来')
const staleText = await page.locator('.error').innerText()
checks['换了密钥后页面列出读不出来的凭据，说去掉 EOS_MASTER_KEY 就能读回来'] = /github\.com 读不出来，用到的任务会失败：保存它时平台用的是自己生成的密钥.*去掉 EOS_MASTER_KEY 后重启平台就能读回来/.test(staleText)
checks['读不出来的凭据状态写「读不出来」'] = (await page.locator('table.tasks tbody tr', { hasText: 'github.com' }).innerText()).includes('读不出来')
checks['换了密钥后仍能保存（保存按钮可用）'] = !(await page.getByRole('button', { name: '保存' }).isDisabled())
checks['换了密钥后页面上没有「主密钥」这个词'] = !(await page.locator('body').innerText()).includes('主密钥')
await page.screenshot({ path: join(out, '5-stale.png') })
await shots(base2, '5-stale', 'text=github.com 读不出来')
await page.getByLabel('名字').fill('github.com')
await page.getByLabel('值').fill(VALUE)
await page.getByRole('button', { name: '保存' }).click()
await page.waitForSelector('text=已替换凭据 github.com')
await page.waitForSelector('text=github.com 读不出来', { state: 'detached' })
checks['重新录入后提示消失，状态是「可用」'] =
  (await page.locator('.error').count()) === 0 && (await page.locator('table.tasks tbody tr', { hasText: 'github.com' }).innerText()).includes('可用')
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
