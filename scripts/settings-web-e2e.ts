// 设置页（模型服务、执行器）的浏览器 E2E：启动真实的 eos web（临时数据目录），用 Playwright 在页面上操作：
// 填写 DeepSeek 的 key、测试连接（真实的 DeepSeek 列模型接口，不做推理、不花钱）、添加一家模型服务又删掉、
// 给执行器换默认模型（从真实列出的模型里选）、手填模型名、设默认执行器。每一步核对页面和接口的状态，页面和接口响应里找不到 key。
// key 来自环境变量 DEEPSEEK_API_KEY；没有时用占位值（这个开发环境里代理会替请求注入真实 key，要设 NODE_USE_ENV_PROXY=1）。
// 用法：node --import tsx scripts/settings-web-e2e.ts <输出目录>（先 npm run build:web；Playwright 经 NODE_PATH 找到）
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright') as { chromium: { launch: () => Promise<any> } }

const ROOT = join(import.meta.dirname, '..')
const out = process.argv[2]
if (out === undefined) throw new Error('用法：settings-web-e2e.ts <输出目录>')
mkdirSync(out, { recursive: true })
const KEY = process.env.DEEPSEEK_API_KEY ?? 'proxy-injected'
/** 添加的网关服务的 key：假值，拼出来免得密钥扫描当成密钥 */
const GW_KEY = ['gw', 'fake', 'key', '0001'].join('-')
const data = mkdtempSync(join(tmpdir(), 'eos-settings-web-'))
const port = 43000 + Math.floor(Math.random() * 1000)

let server: ChildProcess | undefined
process.on('exit', () => {
  server?.kill('SIGKILL')
  rmSync(data, { recursive: true, force: true })
})
const env: NodeJS.ProcessEnv = { ...process.env }
// 平台启动要默认执行器的 key：给一个占位值，之后在页面上存真的（存进平台的优先于环境变量）
// 拼出来而不是写成字面量：免得密钥扫描把这个假值当成密钥（早先的提交里是字面量，按值放行见 .gitleaks.toml）
env.DEEPSEEK_API_KEY = ['env', 'placeholder', 'key', '0000'].join('-')
const base = await new Promise<string>((resolve, reject) => {
  let output = ''
  server = spawn(process.execPath, ['--import', 'tsx', join(ROOT, 'src', 'cli.ts'), 'web', '--port', String(port), '--data', data], { cwd: ROOT, env })
  const on = (b: Buffer) => {
    output += b.toString()
    const m = /http:\/\/127\.0\.0\.1:\d+/.exec(output)
    if (m !== null) resolve(m[0])
  }
  server.stdout!.on('data', on)
  server.stderr!.on('data', on)
  server.on('exit', c => reject(new Error(`eos web 退出了（${c}）：${output}`)))
})

const checks: Record<string, boolean> = {}
const errors: string[] = []
const responses: string[] = []
const check = (name: string, ok: boolean) => {
  checks[name] = ok
  console.log(`${ok ? '✓' : '✗'} ${name}`)
}
const api = async () =>
  (await (await fetch(`${base}/api/settings`)).json()) as {
    services: { id: string; name: string; key: { kind: string } }[]
    defaultExecutor: string
    executors: { name: string; api: string; model: string; isDefault: boolean }[]
  }

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (e: Error) => errors.push(`pageerror: ${e.message}`))
// 有意填错的两步（http 地址、不合规的模型名）接口回 400，浏览器会记一条加载失败：不算脚本错误
page.on('console', (m: any) => m.type() === 'error' && !m.text().includes('status of 400') && errors.push(`console: ${m.text()}`))
page.on('response', async (r: any) => {
  if (r.url().includes('/api/')) responses.push(await r.text().catch(() => ''))
})
const row = (name: string) => page.locator('section[aria-label="模型服务"] > div', { hasText: name }).first()
const shot = (name: string) => page.screenshot({ path: join(out, `${name}.png`), fullPage: true })

// ---- 模型服务 ----
await page.goto(`${base}/#/settings/services`)
await page.waitForSelector('section[aria-label="模型服务"]')
check('模型服务：DeepSeek 的 key 来自环境变量', (await row('DeepSeek').innerText()).includes('来自环境变量'))
await row('DeepSeek').getByRole('button', { name: 'DeepSeek 的操作' }).click()
await page.getByRole('menuitem', { name: '在平台保存 key' }).click()
await page.fill('#secret', KEY)
await page.getByRole('button', { name: '保存', exact: true }).click()
await page.waitForFunction(() => document.querySelector('section[aria-label="模型服务"]')?.textContent?.includes('添加于'))
check('模型服务：在页面上保存 key 后显示「添加于」和具体时间', /添加于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(await row('DeepSeek').innerText()))
check('模型服务：接口里 DeepSeek 的 key 是 saved', (await api()).services.find(s => s.id === 'deepseek')?.key.kind === 'saved')
await row('DeepSeek').getByRole('button', { name: 'DeepSeek 的操作' }).click()
await page.getByRole('menuitem', { name: '测试连接' }).click()
await page.waitForSelector('[role=status]:has-text("连接正常")', { timeout: 20_000 }).catch(() => undefined)
const tested = await row('DeepSeek').innerText()
check('模型服务：测试连接用真实的 DeepSeek 列出模型', /连接正常 · \d+ 个模型/.test(tested))
await shot('services-tested')

await page.getByRole('button', { name: '添加' }).click()
await page.fill('#svc-name', '本机网关')
await page.fill('#svc-url', 'http://gw.example.com/anthropic')
const addButton = page.getByRole('dialog').getByRole('button', { name: '添加', exact: true })
check('模型服务：添加时不填 key 不能添加', await addButton.isDisabled())
await page.fill('#svc-key', GW_KEY)
const keyType = () => page.locator('#svc-key').getAttribute('type')
const hidden = await keyType()
await page.getByRole('dialog').getByRole('button', { name: '显示' }).click()
const shown = await keyType()
await page.getByRole('dialog').getByRole('button', { name: '隐藏' }).click()
check('模型服务：key 输入框默认密文，可以切换成明文再切回去', hidden === 'password' && shown === 'text' && (await keyType()) === 'password')
await addButton.click()
await page.waitForSelector('text=只能是 https 地址')
check('模型服务：添加时 http 地址被拒，说清楚原因', true)
await page.fill('#svc-url', 'https://gw.example.com/anthropic')
await page.getByRole('button', { name: '添加', exact: true }).last().click()
await page.waitForSelector('section[aria-label="模型服务"] >> text=本机网关')
check(
  '模型服务：添加 https 的服务后出现在列表里，key 一起存上了',
  (await api()).services.some(s => s.name === '本机网关' && s.key.kind === 'saved'),
)
await row('本机网关').getByRole('button', { name: '本机网关 的操作' }).click()
await page.getByRole('menuitem', { name: '删除这家服务' }).click()
await page.getByRole('button', { name: '删除', exact: true }).click()
await page.waitForFunction(() => !document.querySelector('section[aria-label="模型服务"]')?.textContent?.includes('本机网关'))
check('模型服务：添加的服务能删除', !(await api()).services.some(s => s.name === '本机网关'))

// ---- 执行器 ----
await page.getByRole('tab', { name: '执行器' }).click()
await page.waitForSelector('section[aria-label="执行器"]')
check('执行器：地址变成 #/settings/executors', page.url().endsWith('#/settings/executors'))
const before = await api()
const ds = before.executors.find(e => e.api === 'deepseek')!
const other = before.executors.find(e => e.name !== before.defaultExecutor)!
await page.locator('section[aria-label="执行器"] button[aria-expanded]', { hasText: ds.name }).first().click()
const modelSelect = page.locator(`[id="${ds.name}-model"]`)
await page.waitForFunction((id: string) => ((document.getElementById(id) as HTMLSelectElement | null)?.options.length ?? 0) > 2, `${ds.name}-model`, { timeout: 20_000 }).catch(() => undefined)
const options = await modelSelect.locator('option').allTextContents()
const pick = options.find((o: string) => o !== ds.model && !o.startsWith('手填'))
check('执行器：模型下拉列出真实的模型', pick !== undefined)
if (pick !== undefined) {
  await modelSelect.selectOption(pick)
  await page.waitForFunction(([n, m]: string[]) => document.body.textContent?.includes(`· ${m}`) && n !== '', [ds.name, pick])
  check('执行器：选了别的模型后保存为默认模型', (await api()).executors.find(e => e.name === ds.name)?.model === pick)
}
await modelSelect.selectOption({ label: '手填 …' })
await page.fill(`[id="${ds.name}-model"]`, 'bad model')
await page.getByRole('button', { name: '保存', exact: true }).first().click()
await page.waitForSelector('text=模型名只能由')
check('执行器：手填不合规的模型名时说清楚，不保存', (await api()).executors.find(e => e.name === ds.name)?.model !== 'bad model')
await page.fill(`[id="${ds.name}-model"]`, 'deepseek-flash')
await page.getByRole('button', { name: '保存', exact: true }).first().click()
await page.waitForFunction(() => !document.body.textContent?.includes('模型名只能由'))
check('执行器：手填合规的模型名后保存', (await api()).executors.find(e => e.name === ds.name)?.model === 'deepseek-flash')
await page.locator('section[aria-label="执行器"] button[aria-expanded]', { hasText: other.name }).first().click()
await page.getByRole('button', { name: '设为默认执行器' }).first().click()
await page.waitForFunction((n: string) => document.querySelector('section[aria-label="执行器"]')?.textContent?.includes(`${n}默认`), other.name)
check('执行器：设为默认执行器后接口和页面都换了', (await api()).defaultExecutor === other.name)
await shot('executors')

// 真实 key 由代理注入时平台拿到的是占位值：占位值和启动时给的环境变量的值也都不能出现在响应里
check(
  '页面和接口响应里找不到 key（存进平台的和启动时环境变量里的）',
  [KEY, env.DEEPSEEK_API_KEY!, GW_KEY].every(k => !responses.some(r => r.includes(k))),
)
check('页面没有脚本错误', errors.length === 0)
await browser.close()
server?.kill('SIGTERM')
const ok = Object.values(checks).every(Boolean)
writeFileSync(join(out, 'report.json'), `${JSON.stringify({ ok, at: new Date().toISOString(), checks, errors }, null, 2)}\n`)
console.log(ok ? '全部通过' : '有失败')
process.exit(ok ? 0 : 1)
