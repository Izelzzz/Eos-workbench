import type { ChatListItem } from '../api.ts'
import { ago } from '../format.ts'
import { ArrowLeftIcon } from '../ui/index.ts'

/** 全部对话：每个对话一行，标题和最后一次说话的时间（搜索、分组、办成了什么、归档在下一步加） */
export function AllChats({ chats }: { chats: ChatListItem[] | undefined }) {
  return (
    <div className="mx-auto flex w-full max-w-180 flex-col gap-4 px-4 py-5 md:py-9">
      <a href="#/chat" className="flex items-center gap-1 self-start rounded-sm text-sm text-ink-2 no-underline hover:text-ink">
        <ArrowLeftIcon />
        回到对话
      </a>
      <h1 className="m-0 text-title font-semibold tracking-title">全部对话</h1>
      {chats === undefined ? (
        <p className="m-0 text-ink-3">加载中…</p>
      ) : chats.length === 0 ? (
        <p className="m-0 text-ink-3">还没有对话。</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {chats.map(c => (
            <li key={c.id} className="border-t border-line last:border-b">
              <a href={`#/chat/${c.id}`} className="flex h-11 items-center justify-between gap-4 rounded-sm text-ink no-underline">
                <span className="min-w-0 truncate font-medium">{c.title}</span>
                <span className="flex-none text-sm text-ink-3">{ago(c.updatedAt)}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
