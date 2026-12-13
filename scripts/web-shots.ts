// 用 Playwright 打开 Eos Web，截图任务列表和任务详情（展开一次调用、选中一个工具和一次模型请求），并检查页面没有报错。
// 用法：node --import tsx scripts/web-shots.ts <base-url> <任务id> <输出目录> [scale]
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

// Playwright 用环境里预装的那份（NODE_PATH 指向它），不装进项目依赖，所以这里不做类型检查。
const require = createRequire(import.meta.url)
const { chromium } = require('playwright') as { chromium: { launch: () => Promise<any> } }

const [base = 'http://127.0.0.1:4317', id, out = '.eos/shots', scale = '1'] = process.argv.slice(2)
if (id === undefined) throw new Error('需要任务 id')
mkdirSync(out, { recursive: true })

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: Number(scale) })
const errors: string[] = []
page.on('console', (m: any) => {
  if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`)
})
page.on('pageerror', (e: Error) => errors.push(`pageerror: ${e.message}`))

await page.goto(`${base}/#/tasks`)
await page.waitForSelector('table.tasks tbody tr')
await page.screenshot({ path: join(out, '1-list.png') })

await page.goto(`${base}/#/tasks/${id}`)
await page.waitForSelector('[data-stage]')
await page.screenshot({ path: join(out, '2-detail.png') })

// 第一个阶段的第一次调用：展开它，选中一个工具、一次模型请求，右栏显示这一步的详情
await page.locator('[data-stage]').first().click()
const call = page.locator('[data-row-kind=call]').first()
await call.locator('> button').click()
const runner = await call
  .locator('li', { hasText: '运行' })
  .first()
  .innerText()
  .catch(() => '')
const steps = await call.locator('[data-step]').count()
const rail = page.getByRole('complementary', { name: '任务信息' })
const tool = call.locator('[data-step-kind=tool] button').first()
const sections: string[] = []
if ((await tool.count()) > 0) {
  await tool.click()
  await rail.locator('pre').first().waitFor()
  sections.push(...(await rail.locator('h3').allInnerTexts()))
  await page.screenshot({ path: join(out, '3-tool.png') })
}
await call.locator('[data-step-kind=model] button').first().click()
await rail.locator('pre').first().waitFor()
const modelSections = await rail.locator('h3').allInnerTexts()
await page.screenshot({ path: join(out, '4-model.png') })

const question = page.locator('[data-step-kind=question] button').first()
if ((await question.count()) > 0) {
  await question.click()
  await page.screenshot({ path: join(out, '5-question.png') })
}
console.log(JSON.stringify({ runner, steps, sections, modelSections, errors }, null, 1))
await browser.close()
