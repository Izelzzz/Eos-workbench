import type { ReactNode } from 'react'
import { Alert, Badge, Card, cn } from '../../ui/index.ts'

/**
 * 对话里的卡片。等你确认时和工作台的卡片一样浮起来（白底、阴影、没有边框），右上角是强调色的「待确认」；
 * 处理过之后内容原样留着，变成透明底、一圈细线、没有阴影，标签淡出，按钮那一行收起（Collapse）。
 * 处理的结果不写在页面上，只给读屏（result）。两种样子之间是渐变的
 */
/** cardId：这张卡片是哪条提议（data-card-id，例如 proposal-3、task-2），浏览器核对按它找卡片 */
export function ChatCard({ title, cardId, open, result, error, children }: { title: string; cardId: string; open: boolean; result: string | undefined; error?: string; children: ReactNode }) {
  return (
    <Card
      aria-label={title}
      data-card-id={cardId}
      className={cn(
        'relative gap-0 border border-transparent p-5 pb-4 transition duration-300 ease-out-soft motion-reduce:transition-none sm:p-6 sm:pb-5',
        !open && 'border-line bg-transparent shadow-none',
      )}
    >
      <header className="flex min-w-0 items-baseline justify-between gap-3">
        <h3 className={cn('m-0 min-w-0 truncate text-md font-semibold', !open && 'font-medium')}>{title}</h3>
        <Badge variant="accent" aria-hidden={!open} className={cn('transition-opacity duration-300 motion-reduce:transition-none', !open && 'opacity-0')}>
          待确认
        </Badge>
      </header>
      <div className="flex min-w-0 flex-col gap-4 pt-4">
        {children}
        {error !== undefined && (
          <Alert variant="destructive" role="alert">
            {error}
          </Alert>
        )}
      </div>
      <span className="sr-only" role="status">
        {open ? '' : (result ?? '')}
      </span>
    </Card>
  )
}

/** 收起时高度平滑地变成 0（按钮那一行用）；收起后里面的按钮不能点、不能聚焦 */
export const Collapse = ({ open, children }: { open: boolean; children: ReactNode }) => (
  <div className="collapsible" data-closed={open ? undefined : ''} inert={!open}>
    <div>{children}</div>
  </div>
)

/** 一行标签加内容，不带分隔线 */
export const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex gap-4">
    <dt className="w-12 flex-none text-ink-3">{label}</dt>
    <dd className="m-0 min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere">{children}</dd>
  </div>
)
