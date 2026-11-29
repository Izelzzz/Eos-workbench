// 对话页上「已有新的一版」的提议截图：用 scripts/chat-revise-e2e.ts 跑完留下的数据目录，开 eos web，截对话页。
// 1440 宽和 390 宽、亮色和暗色各一张，另外核对 390 宽不横向滚动。
// 用法：node --import tsx scripts/chat-revise-shots.ts <数据目录> <输出目录>（先 npm run build:web）
import { spawn, type ChildProcess } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Playwright 用环境里预装的那份（NODE_PATH 指向它），不装进项目依赖，所以这里不做类型检查（和 scripts/web-pixels.ts 一样）。
const require = createRequire(import.meta.url)
const { chromium } = require('playwright') as { chromium: { launch: (o?: unknown) => Promise<any> } }
const ROOT = join(import.meta.dirname, '..')
const [source, out] = process.argv.slice(2)
if (source === undefined || out === undefined) throw new Error('用法：chat-revise-shots.ts <数据目录> <输出目录>')
mkdirSync(out, { recursive: true })
const data = mkdtempSync(join(tmpdir(), 'eos-revise-shots-'))
cpSync(source, data, { recursive: true })

let server: ChildProcess | undefined
process.on('exit', () => {
  server?.kill('SIGKILL')
  rmSync(data, { recursive: true, force: true })
})
const base = await new Promise<string>((resolve, reject) => {
  let output = ''
  const env: NodeJS.ProcessEnv = { ...process.env, DEEPSEEK_API_KEY: 'unused-in-this-script' }
  delete env.EOS_MASTER_KEY
  const p = spawn(process.execPath, ['--import', 'tsx', join(ROOT, 'src', 'cli.ts'), 'web', '--port', '43918', '--data', data], { cwd: ROOT, env })
  server = p
  const on = (chunk: Buffer) => {
    output += chunk.toString()
    const m = /http:\/\/127\.0\.0\.1:\d+/.exec(output)
    if (m) resolve(m[0])
  }
  p.stdout.on('data', on)
  p.stderr.on('data', on)
  p.on('exit', c => reject(new Error(`eos web 退出了（${c}）：${output}`)))
})

const chats = (await (await fetch(`${base}/api/chats`)).json()) as { id: string }[]
const chatId = chats[0]?.id
if (chatId === undefined) throw new Error('数据目录里没有对话')

const browser = await chromium.launch()
const results: { name: string; replacedShown: boolean; horizontalScroll: boolean }[] = []
for (const width of [1440, 390])
  for (const scheme of ['light', 'dark'] as const) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2, colorScheme: scheme })
    const page = await context.newPage()
    await page.goto(`${base}/#/chat/${chatId}`)
    await page.getByText('已有新的一版').first().waitFor()
    await page.waitForTimeout(300)
    const name = `chat-replaced-${width}-${scheme}`
    await page.screenshot({ path: join(out, `${name}.png`), fullPage: true, animations: 'disabled', caret: 'hide' })
    const horizontalScroll = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    results.push({ name, replacedShown: true, horizontalScroll })
    await context.close()
  }
await browser.close()
writeFileSync(join(out, 'shots.json'), JSON.stringify({ chat: chatId, results }, null, 2))
console.log(JSON.stringify(results, null, 1))
process.exit(results.every(r => !r.horizontalScroll) ? 0 : 1)
