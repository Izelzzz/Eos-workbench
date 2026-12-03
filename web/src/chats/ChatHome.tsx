import type { ChatListItem } from '../api.ts'
import { ago } from '../format.ts'

const row = 'flex h-11 items-center justify-between gap-4 rounded-sm text-ink no-underline outline-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid'

/** 新对话的开头：「要做什么？」和最近 4 个对话，下面是「全部对话」 */
export function ChatHome({ recent }: { recent: ChatListItem[] }) {
  return (
    <section aria-labelledby="chat-home" className="flex flex-col gap-1 pb-4">
      <h1 id="chat-home" className="m-0 mb-4 text-title leading-snug font-semibold tracking-title">
        要做什么？
      </h1>
      {recent.length > 0 && (
        <>
          <h2 className="m-0 mb-1 text-sm font-medium text-ink-2">最近的对话</h2>
          <ul className="m-0 flex list-none flex-col p-0">
            {recent.slice(0, 4).map(c => (
              <li key={c.id} className="border-t border-line last:border-b">
                <a href={`#/chat/${c.id}`} className={row}>
                  <span className="min-w-0 truncate font-medium">{c.title}</span>
                  <span className="flex-none text-sm text-ink-3">{ago(c.updatedAt)}</span>
                </a>
              </li>
            ))}
          </ul>
          <a href="#/chat/all" className="mt-2 self-start rounded-sm text-sm text-ink-2 underline decoration-ink-3 underline-offset-4 hover:decoration-ink">
            全部对话
          </a>
        </>
      )}
    </section>
  )
}
