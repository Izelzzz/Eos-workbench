import type { ChatListItem } from '../api.ts'
import { ago } from '../format.ts'
import { Alert } from '../ui/index.ts'

/** 键盘聚焦时的框（链接用） */
export const focusRing = 'rounded-sm no-underline outline-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid'
/** 对话列表的一行：标题在左，时间在右（新对话的开头和全部对话共用） */
export const chatRow = `flex h-11 items-center justify-between gap-4 text-ink ${focusRing}`

/** 新对话的开头：「要做什么？」和最近 4 个对话，下面是「全部对话」。error：读不到对话列表时的原因（写在最近的对话那里） */
export function ChatHome({ recent, error }: { recent: ChatListItem[]; error?: string | undefined }) {
  return (
    <section aria-labelledby="chat-home" className="flex flex-col gap-1 pb-4">
      <h1 id="chat-home" className="m-0 mb-4 text-title leading-snug font-semibold tracking-title">
        要做什么？
      </h1>
      {error !== undefined && (
        <Alert variant="destructive" role="alert">
          读不到最近的对话：{error}
        </Alert>
      )}
      {recent.length > 0 && (
        <>
          <h2 className="m-0 mb-1 text-sm font-medium text-ink-2">最近的对话</h2>
          <ul className="m-0 flex list-none flex-col p-0">
            {recent.slice(0, 4).map(c => (
              <li key={c.id} className="border-t border-line last:border-b">
                <a href={`#/chat/${c.id}`} className={chatRow}>
                  <span className="min-w-0 truncate font-medium">{c.title}</span>
                  <span className="flex-none text-sm text-ink-3">{ago(c.updatedAt)}</span>
                </a>
              </li>
            ))}
          </ul>
          <a href="#/chat/all" className={`mt-2 self-start text-sm text-ink-2 underline decoration-ink-3 underline-offset-4 hover:decoration-ink ${focusRing.replace('no-underline ', '')}`}>
            全部对话
          </a>
        </>
      )}
    </section>
  )
}
