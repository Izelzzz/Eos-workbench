// 浏览器脚本共用：在任务详情页（或工作台）的提问卡片上回答。每个问题有选项时选第一个，没有时写 fallback；
// 一组提问一步一个问题，最后在汇总上点「回答」。页面上没有提问卡片时返回 undefined。
// 回答后等这张卡片离开（任务接着跑），最多 15 秒。

type Page = { locator: (selector: string) => any }

/** 页面上第一张提问卡片（标题的 id 是 q-<任务>） */
export const questionCard = (page: Page) => page.locator('[aria-labelledby^="q-"]').first()

export const answerCard = async (page: Page, fallback = '按你的判断做'): Promise<{ question: string; answers: string[] } | undefined> => {
  const card = questionCard(page)
  if ((await card.count()) === 0) return undefined
  const question = ((await card.locator('h3').first().innerText()) as string).trim()
  const asked = ((await card.innerText()) as string).replace(/\s+/g, ' ').slice(0, 200)
  const answers: string[] = []
  // 每一步：答这一步的问题，再点主按钮（继续、看汇总、回答）；点到「回答」为止
  for (let i = 0; i < 12; i++) {
    const option = card.locator('[data-slot=option]').first()
    const text = card.locator('textarea').first()
    if ((await option.count()) > 0 && (await option.isVisible())) {
      answers.push(((await option.innerText()) as string).split('\n')[0]!.trim())
      await option.click()
    } else if ((await text.count()) > 0 && (await text.isVisible())) {
      answers.push(fallback)
      await text.fill(fallback)
    }
    const submit = card.getByRole('button', { name: '回答', exact: true })
    if ((await submit.count()) > 0 && (await submit.isEnabled())) {
      await submit.click()
      break
    }
    const next = card.getByRole('button', { name: /^(继续|看汇总)$/ })
    if ((await next.count()) === 0) break
    await next.click()
  }
  await card.waitFor({ state: 'detached', timeout: 15_000 }).catch(() => {})
  return { question: `${question}｜${asked}`, answers }
}
