import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatListItem } from '../api.ts'
import { archiveChat, listChats, restoreChat } from '../api.ts'
import { ago } from '../format.ts'
import { Alert, AlertDescription, ArrowLeftIcon, Button, buttonVariants, Input, Menu, MenuContent, MenuItem, MenuTrigger, MoreIcon, PlusIcon } from '../ui/index.ts'
import { focusRing } from './ChatHome.tsx'
import { grouped, matches } from './list.ts'

/**
 * 全部对话：搜索；按时间分组（今天、昨天、最近 7 天、更早）；每个对话下面写它办成了什么。
 * 每行的菜单里可以归档（从列表里收起来，记录、提议、建过的任务都不动），归档后可以撤销；
 * 最下面「已归档的对话」，那里每行可以恢复。archived：现在看的是已归档的对话。onChanged：列表变了（顶栏的最近对话跟着刷新）
 */
export function AllChats({ archived, onChanged }: { archived: boolean; onChanged: () => void }) {
  const [chats, setChats] = useState<ChatListItem[]>()
  // loadError：读不到列表；moveError：归档、恢复没成功
  const [loadError, setLoadError] = useState<string>()
  const [moveError, setMoveError] = useState<string>()
  const [q, setQ] = useState('')
  const undo = useRef<HTMLButtonElement>(null)
  // 只用最后一次读列表的结果：先发出、后回来的旧结果不覆盖新的
  const latest = useRef(0)
  // 刚归档或恢复的那一个：顶上写一句，带「撤销」
  const [done, setDone] = useState<{ chat: ChatListItem; archived: boolean }>()
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    const n = ++latest.current
    try {
      const c = await listChats(archived)
      if (n !== latest.current) return
      setChats(c)
      setLoadError(undefined)
    } catch (e) {
      if (n === latest.current) setLoadError(String((e as Error).message))
    }
  }, [archived])
  useEffect(() => {
    setChats(undefined)
    setDone(undefined)
    void load()
  }, [load])

  /** 归档（to 为 true）或恢复一个对话 */
  const move = async (chat: ChatListItem, to: boolean) => {
    setBusy(true)
    const r = await (to ? archiveChat(chat.id) : restoreChat(chat.id))
    setBusy(false)
    if (!r.ok) {
      // 撤销没成功：按钮又能点了，焦点放回去
      requestAnimationFrame(() => undo.current?.focus())
      return setMoveError(`${to ? '没有归档' : '没有恢复'}「${chat.title}」：${r.error}`)
    }
    setMoveError(undefined)
    setDone({ chat, archived: to })
    await load()
    onChanged()
    // 那一行（和它的菜单按钮）没了：焦点交给「撤销」，不掉到页面开头
    undo.current?.focus()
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
          // 跳到别处用链接，外观借按钮的样式
          <a href="#/chat" className={buttonVariants({ size: 'sm', className: 'no-underline' })}>
            <PlusIcon />
            新对话
          </a>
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
            <Button ref={undo} variant="ghost" size="sm" disabled={busy} onClick={() => void move(done.chat, !done.archived)}>
              {busy ? '正在撤销…' : '撤销'}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {moveError !== undefined && (
        <Alert variant="destructive" role="alert">
          {moveError}
        </Alert>
      )}
      {loadError !== undefined && (
        <Alert variant="destructive" role="alert">
          读不到对话列表：{loadError}
        </Alert>
      )}
      {chats === undefined ? (
        loadError === undefined && <p className="m-0 text-ink-3">加载中…</p>
      ) : chats.length === 0 ? (
        <p className="m-0 rounded-card border border-dashed border-line px-5 py-9 text-center text-ink-3">
          {archived ? '没有归档的对话。在全部对话里，每行的「…」菜单可以归档。' : '还没有对话。点「新对话」，说一句要做什么。'}
        </p>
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
