// 原型用的导航：和 shell/Nav.tsx 同一个样子，在「设置」上方多一个自己的头像。正式实现时把头像加进 Nav
import { useState } from 'react'
import {
  AccentDot,
  Button,
  cn,
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from '../ui/index.ts'
import { NAV_FOOT, NAV_MAIN, type NavId, type NavItem } from '../shell/Nav.tsx'
import { LEVEL, type Member } from './mock.ts'

type Props = { current: NavId; waiting: number; me: Member; onNavigate: (id: NavId) => void; onConnect: () => void; onLogout: () => void }

export function ProtoNav({ current, waiting, me, onNavigate, onConnect, onLogout }: Props) {
  const [changing, setChanging] = useState(false)
  const link = (item: NavItem) => {
    const Icon = item.icon
    const dot = item.id === 'workbench' && waiting > 0
    return (
      <a
        key={item.id}
        href={item.href}
        onClick={e => {
          e.preventDefault()
          onNavigate(item.id)
        }}
        aria-label={dot ? `${item.label}，${waiting} 件等你处理` : item.label}
        aria-current={item.id === current ? 'page' : undefined}
        className={cn(
          'group relative flex size-10 flex-none max-md:size-9 items-center justify-center rounded-control text-ink-3 no-underline transition-colors duration-150 hover:bg-fill hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid motion-reduce:transition-none',
          item.id === current && 'bg-fill-2 text-ink hover:bg-fill-2',
        )}
      >
        <Icon />
        {dot && <AccentDot className="absolute top-2 right-2" />}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-full z-20 ml-2 rounded-md bg-ink px-2 py-0.5 text-xs whitespace-nowrap text-surface opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 max-md:hidden motion-reduce:transition-none"
        >
          {item.label}
        </span>
      </a>
    )
  }
  return (
    <nav aria-label="主导航" className="flex flex-none items-center gap-0.5 px-4 py-2 md:h-full md:w-14 md:flex-col md:px-0 md:py-3.5">
      <span aria-hidden="true" className="mr-2.5 flex size-7 flex-none items-center justify-center rounded-lg bg-ink text-sm font-semibold text-surface md:mr-0 md:mb-3.5">
        E
      </span>
      {NAV_MAIN.map(link)}
      <span className="flex-1" />
      <Menu>
        <MenuTrigger render={<Button variant="ghost" size="icon" aria-label={`${me.name}，账号菜单`} className="size-10 rounded-control max-md:size-9" />}>
          <span aria-hidden="true" className="relative flex size-7 items-center justify-center rounded-full bg-fill-2 text-xs font-medium text-ink-2">
            {me.name.slice(0, 1)}
          </span>
        </MenuTrigger>
        <MenuContent align="start" className="min-w-56">
          <div className="flex flex-col px-2.5 py-2">
            <span className="font-medium text-ink">{me.name}</span>
            <span className="text-xs text-ink-3">
              {me.username} · {LEVEL[me.level]}
            </span>
          </div>
          <MenuSeparator />
          {me.github === undefined ? <MenuItem onClick={onConnect}>连接 GitHub</MenuItem> : <MenuItem trail={`@${me.github}`}>GitHub</MenuItem>}
          <MenuItem onClick={() => setChanging(true)}>修改密码</MenuItem>
          <MenuSeparator />
          <MenuItem onClick={onLogout}>退出登录</MenuItem>
        </MenuContent>
      </Menu>
      {NAV_FOOT.map(link)}
      <Dialog open={changing} onOpenChange={setChanging}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>修改密码</DialogTitle>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="pw-old">现在的密码</FieldLabel>
              <Input id="pw-old" type="password" autoComplete="current-password" />
            </Field>
            <Field>
              <FieldLabel htmlFor="pw-new">新密码</FieldLabel>
              <Input id="pw-new" type="password" autoComplete="new-password" />
              <FieldDescription>至少 10 位。保存后别的设备上要重新登录。</FieldDescription>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
            <Button onClick={() => setChanging(false)}>保存</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </nav>
  )
}
