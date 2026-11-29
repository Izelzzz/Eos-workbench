import type { WorkbenchItem } from '../api.ts'
import { ago } from '../format.ts'
import { buttonVariants, Card, CardDescription, CardFooter, CardHeader, CardTitle } from '../ui/index.ts'
import { CardMeta } from './CardMeta.tsx'
import { KIND_LABEL, titleOf } from './deck.ts'

/** 验收、提案：这一版在卡片上说明是什么，到对应的页面处理（下一步在卡片上直接处理） */
export function LinkCard({ item }: { item: Exclude<WorkbenchItem, { kind: 'question' }> }) {
  const id = item.kind === 'proposal' ? `p-${item.id}` : `g-${item.taskId}`
  return (
    <Card aria-labelledby={id}>
      <CardHeader>
        <CardMeta kind={KIND_LABEL[item.kind]} parts={item.kind === 'proposal' ? [`${item.target.name}`, ago(item.at)] : [item.repo, `${item.node} 第 ${item.round} 次验收`, ago(item.at)]} />
        <CardTitle level={3} tabIndex={-1} className="outline-hidden" id={id}>
          {item.kind === 'proposal' ? item.rationale.split('\n')[0] : titleOf(item)}
        </CardTitle>
        {item.kind === 'proposal' && item.rationale.includes('\n') && <CardDescription className="whitespace-pre-wrap">{item.rationale.slice(item.rationale.indexOf('\n') + 1)}</CardDescription>}
      </CardHeader>
      <CardFooter>
        <a href={item.kind === 'proposal' ? `#/improve/${item.id}` : `#/tasks/${item.taskId}`} className={buttonVariants({ className: 'no-underline' })}>
          {item.kind === 'proposal' ? '去看提案' : '去验收'}
        </a>
      </CardFooter>
    </Card>
  )
}
