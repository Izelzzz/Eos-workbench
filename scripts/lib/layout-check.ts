// 浏览器核对共用的布局断言：不靠人看截图，排得不对就报出来。各页面的 *-web-e2e.ts 在每个宽度、每种主题下调用。
// 查四项：
// 1. 没有横向滚动（页面不比窗口宽）；
// 2. 固定外壳的页面（工作台、对话页：一屏高，里面自己滚）文档不比窗口高；
// 3. 内容不超出容器：在文档流里的子元素不超出父元素的边，直接装的文字不比元素宽。可以滚动的容器、故意截断的（单行省略、
//    多行截断、overflow 隐藏）、绝对定位的（提示、弹出层）、负外边距那一边（故意贴边）不算；
// 4. 没有被挤成一字一行：有文字的元素，一行放不下 4 个字，文字却排了 3 行以上。
// 用法：const problems = await layoutProblems(page, { fixedShell: true })；problems 为空就是过了。
//      页面上故意超出的元素用 ignore 传选择器，跳过它和它里面的元素（在调用处写明原因）。

/** 截图和核对的四种宽度：宽屏、常见笔记本、布局切换附近（1024；工作台在 900 切换两栏、对话页在 768）、手机 */
export const WIDTHS = [1920, 1440, 1024, 390] as const

export type LayoutOptions = {
  /** 页面是一屏高的固定外壳（里面的区域自己滚）：文档的高度不能超过窗口 */
  fixedShell?: boolean
  /** 跳过这些选择器匹配的元素和它们里面的元素（故意超出的设计） */
  ignore?: string[]
}

// 在页面里运行的代码写成纯 JavaScript 字符串：脚本经 tsx 编译时会给函数加上 __name 之类的帮助函数，页面里没有它们
const IN_PAGE = String.raw`(o) => {
  const problems = []
  const vw = window.innerWidth
  const vh = window.innerHeight
  const doc = document.documentElement
  // 这个元素是谁：标签、aria-label 或 data-* 标记、前 30 个字
  function describe(el) {
    const label = el.getAttribute('aria-label') || el.getAttribute('data-slot') || el.getAttribute('data-card') || el.id
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30)
    return '<' + el.tagName.toLowerCase() + (label ? ' ' + label : '') + '>「' + text + '」'
  }
  if (doc.scrollWidth > vw + 1) problems.push('横向滚动：页面宽 ' + doc.scrollWidth + '，窗口 ' + vw)
  if (o.fixedShell && doc.scrollHeight > vh + 1) problems.push('页面比窗口高：' + doc.scrollHeight + ' > ' + vh + '（固定外壳的页面整页不该滚）')
  const ignore = o.ignore || []
  const BOX = /^(block|flex|grid|inline-block|inline-flex|inline-grid|list-item|table-cell|flow-root)$/
  for (const el of document.body.querySelectorAll('*')) {
    if (!(el instanceof HTMLElement)) continue
    if (ignore.some(s => el.closest(s) !== null)) continue
    const cs = getComputedStyle(el)
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.display === 'contents') continue
    const r = el.getBoundingClientRect()
    // 只给读屏的（sr-only：1×1、裁掉）和没有大小的不看
    if (r.width <= 1 || r.height <= 1) continue
    const hidden = v => v === 'hidden' || v === 'clip'
    const scrolls = v => v === 'auto' || v === 'scroll'
    const truncated = cs.textOverflow === 'ellipsis' || cs.getPropertyValue('-webkit-line-clamp') !== 'none'
    // 3. 内容超出：自己不滚、不裁、不截断时
    //   a. 在文档流里的子元素不能超出自己的边（绝对定位的不算：提示、弹出层；负外边距的那一边不算：故意贴边）
    //   b. 自己直接装着的文字不能比自己宽（长英文路径、不换行的字）
    if (BOX.test(cs.display) && !truncated) {
      const clipX = scrolls(cs.overflowX) || hidden(cs.overflowX)
      const clipY = scrolls(cs.overflowY) || hidden(cs.overflowY)
      for (const c of el.children) {
        const ccs = getComputedStyle(c)
        if (ccs.position === 'absolute' || ccs.position === 'fixed' || ccs.display === 'none' || ccs.display === 'contents') continue
        const cr = c.getBoundingClientRect()
        if (cr.width <= 1 || cr.height <= 1) continue
        if (!clipX && cr.right > r.right + 2 && parseFloat(ccs.marginRight) >= 0)
          problems.push('超出右边：' + describe(c) + ' 右边 ' + Math.round(cr.right) + ' > 容器 ' + describe(el) + ' 的 ' + Math.round(r.right))
        if (!clipX && cr.left < r.left - 2 && parseFloat(ccs.marginLeft) >= 0)
          problems.push('超出左边：' + describe(c) + ' 左边 ' + Math.round(cr.left) + ' < 容器 ' + describe(el) + ' 的 ' + Math.round(r.left))
        if (!clipY && cr.bottom > r.bottom + 2 && parseFloat(ccs.marginBottom) >= 0)
          problems.push('超出下边：' + describe(c) + ' 下边 ' + Math.round(cr.bottom) + ' > 容器 ' + describe(el) + ' 的 ' + Math.round(r.bottom))
      }
      let text = false
      for (const n of el.childNodes) if (n.nodeType === Node.TEXT_NODE && (n.textContent || '').trim() !== '') text = true
      if (text && !clipX && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2)
        problems.push('文字比容器宽：' + describe(el) + ' 内容 ' + el.scrollWidth + ' > 容器 ' + el.clientWidth)
    }
    // 4. 一字一行：自己直接有文字（至少两个字），一行放不下 4 个字，文字却排了 3 行以上（按文字自己的行数，不按元素的高度：被拉高的标签不算）
    let own = ''
    const tops = new Set()
    for (const n of el.childNodes) {
      if (n.nodeType !== Node.TEXT_NODE || (n.textContent || '').trim() === '') continue
      own += n.textContent
      const range = document.createRange()
      range.selectNodeContents(n)
      for (const rect of range.getClientRects()) if (rect.width > 0) tops.add(Math.round(rect.top))
    }
    const size = parseFloat(cs.fontSize)
    if (own.trim().length >= 2 && tops.size >= 3 && r.width < size * 4)
      problems.push('挤成一字一行：' + describe(el) + ' 宽 ' + Math.round(r.width) + '，文字排了 ' + tops.size + ' 行')
  }
  return problems
}`

/** 在页面里查一遍，返回发现的问题（每条一句话，带元素的描述）；没有问题时是空数组 */
export const layoutProblems = async (page: { evaluate: (expression: string) => Promise<unknown> }, options: LayoutOptions = {}): Promise<string[]> =>
  (await page.evaluate(`(${IN_PAGE})(${JSON.stringify(options)})`)) as string[]
