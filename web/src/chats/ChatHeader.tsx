import type { ChatListItem } from '../api.ts'
import { ago } from '../format.ts'
import { Button, ChevronDownIcon, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, PlusIcon } from '../ui/index.ts'

/** 对话的顶栏：左边是这个对话的名字，点开可以换到最近的对话或去「全部对话」；右边是「新对话」（已经在新对话里时不显示） */
export function ChatHeader({ title, current, recent }: { title: string | undefined; current: string | undefined; recent: ChatListItem[] }) {
  return (
    <header className="flex min-w-0 flex-none items-center justify-between gap-2 px-4 py-3">
      <Menu>
        <MenuTrigger render={<Button variant="ghost" size="sm" className="min-w-0 shrink text-base font-semibold text-ink" />}>
          <span className="min-w-0 truncate">{title ?? '新对话'}</span>
          <ChevronDownIcon />
        </MenuTrigger>
        <MenuContent align="start">
          {recent.slice(0, 5).map(c => (
            <MenuItem key={c.id} current={c.id === current} trail={ago(c.updatedAt)} onClick={() => (location.hash = `#/chat/${c.id}`)}>
              {c.title}
            </MenuItem>
          ))}
          {recent.length > 0 && <MenuSeparator />}
          <MenuItem onClick={() => (location.hash = '#/chat/all')}>全部对话</MenuItem>
        </MenuContent>
      </Menu>
      {current !== undefined && (
        <Button variant="ghost" size="sm" onClick={() => (location.hash = '#/chat')}>
          <PlusIcon />
          新对话
        </Button>
      )}
    </header>
  )
}
