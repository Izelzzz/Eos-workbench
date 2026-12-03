import { useCallback, useEffect, useState } from 'react'
import type { ChatListItem } from '../api.ts'
import { archiveChat, listChats, restoreChat } from '../api.ts'
import { ago } from '../format.ts'
import { Alert, AlertDescription, ArrowLeftIcon, Button, Input, Menu, MenuContent, MenuItem, MenuTrigger, MoreIcon, PlusIcon } from '../ui/index.ts'
import { focusRing } from './ChatHome.tsx'
import { grouped, matches } from './list.ts'

/**
 * 全部对话：搜索；按时间分组（今天、昨天、最近 7 天、更早）；每个对话下面写它办成了什么。
 * 每行的菜单里可以归档（从列表里收起来，记录、提议、建过的任务都不动），归档后可以撤销；
 * 最下面「已归档的对话」，那里每行可以恢复。archived：现在看的是已归档的对话。onChanged：列表变了（顶栏的最近对话跟着刷新）
 */
export function AllChats({ archived, onChanged }: { archived: boolean; onChanged: () => void }) {
  const [chats, setChats] = useState<ChatListItem[]>()
  const [error, setError] = useState<string>()
  const [q, setQ] = useState('')
  // 刚归档或恢复的那一个：顶上写一句，带「撤销」
  const [done, setDone] = useState<{ chat: ChatListItem; archived: boolean }>()
  const [busy, setBusy] = useState(false)
  const load = useCallback(
    () =>
      listChats(archived).then(
        c => (setChats(c), setError(undefined)),
        e => setError(String((e as Error).message)),
      ),
    [archived],
  )
  useEffect(() => {
    setChats(undefined)
    setDone(undefined)
    void load()
  }, [load])

  /** 归档（to 为 true）或恢复一个对话 */
  const move = async (chat: ChatListItem, to: boolean) => {
    setBusy(true)
    const r = await (to ? archiveChat(chat.id) : restoreChat(chat.id)).catch((e: Error) => ({ ok: false as const, error: `没有发出去：${e.message}` }))
    setBusy(false)
    if (!r.ok) return setError(r.error)
    setDone({ chat, archived: to })
    await load()
    onChanged()
  }

  const shown = (chats ?? []).filter(c => matches(c, q))
  const now = Date.now()
  return (
    <div className="mx-auto flex w-full max-w-180 flex-col gap-5 px-4 py-5 md:py-9">
      <header className="flex items-center justify-between gap-2">
        <a href={archived ? '#/chat/all' : '#/chat'} className={`flex items-center gap-1 text-sm text-ink-2 hover:text-ink ${focusRing}`}>
          <ArrowLeftIcon />
          {archived ? '回到全部对话' : '回到对话'}
        </a>
        {!archived && (
          <Button size="sm" className="no-underline" nativeButton={false} render={<a href="#/chat" />}>
            <PlusIcon />
            新对话
          </Button>
        )}
      </header>
      <h1 className="m-0 text-title leading-snug font-semibold tracking-title">{archived ? '已归档的对话' : '全部对话'}</h1>
      <div>
        <label htmlFor="chat-q" className="sr-only">
          搜索对话
        </label>
        <Input id="chat-q" type="search" placeholder="搜索对话" value={q} onChange={e => setQ(e.target.value)} />
      </div>
      {done !== undefined && (
        <Alert role="status">
          <AlertDescription className="flex items-center justify-between gap-3">
            <span className="min-w-0 wrap-anywhere">
              {done.archived ? '已归档' : '已恢复'}「{done.chat.title}」
            </span>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void move(done.chat, !done.archived)}>
              撤销
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {error !== undefined && (
        <p role="alert" className="m-0 text-sm text-destructive wrap-anywhere">
          {chats === undefined ? `读不到对话列表：${error}` : error}
        </p>
      )}
      {chats === undefined ? (
        error === undefined && <p className="m-0 text-ink-3">加载中…</p>
      ) : chats.length === 0 ? (
        <p className="m-0 rounded-card border border-dashed border-line px-5 py-9 text-center text-ink-3">{archived ? '没有归档的对话。' : '还没有对话。'}</p>
      ) : shown.length === 0 ? (
        <p className="m-0 rounded-card border border-dashed border-line px-5 py-9 text-center text-ink-3">没有找到「{q.trim()}」。换一个词试试。</p>
      ) : (
        grouped(shown, now).map(g => (
          <section key={g.group} aria-label={g.group} className="flex flex-col">
            <h2 className="m-0 mb-1 text-sm font-medium text-ink-2">{g.group}</h2>
            <ul className="m-0 flex list-none flex-col p-0">
              {g.chats.map(c => (
                <li key={c.id} className="flex items-center gap-1 border-t border-line last:border-b">
                  <a href={`#/chat/${c.id}`} className={`flex min-w-0 flex-1 items-center justify-between gap-4 py-2.5 text-ink ${focusRing}`}>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{c.title}</span>
                      {c.outcome.length > 0 && <span className="truncate text-sm text-ink-3">{c.outcome.join('；')}</span>}
                    </span>
                    <span className="flex-none text-sm text-ink-3">{ago(c.updatedAt)}</span>
                  </a>
                  <Menu>
                    <MenuTrigger render={<Button variant="ghost" size="icon" aria-label={`「${c.title}」的更多操作`} disabled={busy} />}>
                      <MoreIcon />
                    </MenuTrigger>
                    <MenuContent>
                      <MenuItem onClick={() => void move(c, !archived)}>{archived ? '恢复' : '归档'}</MenuItem>
                    </MenuContent>
                  </Menu>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      {!archived && (
        <a href="#/chat/archived" className={`self-start text-sm text-ink-2 hover:text-ink ${focusRing}`}>
          已归档的对话
        </a>
      )}
    </div>
  )
}
