import { cn } from '../ui/index.ts'
import type { Member } from './mock.ts'

/** 头像：名字的第一个字，浅底圆形 */
export function Avatar({ member, className }: { member: Member; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('inline-flex size-6 flex-none items-center justify-center rounded-full bg-fill-2 text-xs font-medium text-ink-2', className)}>
      {member.name.slice(0, 1)}
    </span>
  )
}

/** 头像加名字，一行 */
export function Person({ member, className }: { member: Member; className?: string }) {
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1.5', className)}>
      <Avatar member={member} />
      <span className="truncate text-ink">{member.name}</span>
    </span>
  )
}
