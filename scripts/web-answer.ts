// 打开一个任务页，每出现一个待回答的问题，就在页面上回答：有选项点第一个，没有选项输入文字。直到任务结束。
// 每个问题截图两张（回答前、回答后），并记录问题与回答。
// 用法：node --import tsx scripts/web-answer.ts <base-url> <任务id> <输出目录> [最长分钟]
import { appendFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { answerCard, questionCard } from './lib/answer-card.ts'

// Playwright 用环境里预装的那份（NODE_PATH 指向它），不装进项目依赖。
const require = createRequire(import.meta.url)
const { chromium } = require('playwright') as { chromium: { launch: () => Promise<any> } }

const [base = 'http://127.0.0.1:4317', id, out = '.eos/shots/answer', maxMin = '25'] = process.argv.slice(2)
if (id === undefined) throw new Error('需要任务 id')
mkdirSync(out, { recursive: true })
const log = join(out, 'answers.jsonl')

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
const errors: string[] = []
page.on('pageerror', (e: Error) => errors.push(e.message))
page.on('console', (m: any) => {
  if (m.type() === 'error') errors.push(m.text())
})
await page.goto(`${base}/#/tasks/${id}`)
await page.waitForSelector('[data-task-status]')

const status = () => page.locator('[data-task-status]').getAttribute('data-task-status') as Promise<string>
const until = Date.now() + Number(maxMin) * 60_000
let n = 0
while (Date.now() < until) {
  if (['done', 'failed', 'aborted'].includes(await status())) break
  if ((await questionCard(page).count()) === 0) {
    await page.waitForTimeout(1000)
    continue
  }
  n++
  await page.screenshot({ path: join(out, `q${n}-before.png`) })
  // 有选项点第一个，没有选项输入文字；一组提问一步一步答，最后在汇总上回答
  const r = (await answerCard(page, '按你推荐的做'))!
  const notice = await page
    .locator('[data-slot=alert]')
    .first()
    .innerText()
    .catch(() => '')
  await page.screenshot({ path: join(out, `q${n}-after.png`) })
  appendFileSync(log, `${JSON.stringify({ n, ...r, notice })}\n`)
  console.log(JSON.stringify({ n, ...r, notice }))
}
await page.screenshot({ path: join(out, 'final.png') })
console.log(JSON.stringify({ questions: n, final: await status(), errors }))
await browser.close()
