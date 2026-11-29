import { cn } from './cn.ts'

export type Stage = { key: string; label: string; state: 'done' | 'current' | 'todo' }

/**
 * 阶段条：一段一个阶段，下面是阶段名。走过的是墨色，正在走的是浅墨色；waiting（在等你处理）时正在走的那段用强调色。
 * 正在走的那一项标 aria-current="step"。和 TaskRow 的小段进度是同一套取色。
 */
export function StageBar({ stages, waiting = false, className }: { stages: Stage[]; waiting?: boolean; className?: string }) {
  return (
    <ol aria-label="阶段" data-slot="stage-bar" className={cn('m-0 flex list-none gap-1 p-0', className)}>
      {stages.map(s => (
        <li key={s.key} aria-current={s.state === 'current' ? 'step' : undefined} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
          <span className={cn('h-0.5 w-full rounded-full bg-fill-2', s.state === 'done' && 'bg-ink', s.state === 'current' && (waiting ? 'bg-accent' : 'bg-ink-3'))} />
          <span className={cn('max-w-full truncate text-sm text-ink-3', s.state !== 'todo' && 'text-ink')}>{s.label}</span>
        </li>
      ))}
    </ol>
  )
}
