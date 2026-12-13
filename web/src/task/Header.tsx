import { useState } from 'react'
import type { TaskDetail } from '../api.ts'
import { ArrowLeftIcon, Badge, Button, buttonVariants, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, MoreIcon } from '../ui/index.ts'
import { AbortDialog, CorrectionDialog } from './dialogs.tsx'
import { isLive, span, titleOf } from './model.ts'

/** 任务的状态：标签的样子和文字。等你处理的用强调色（全站只有这个意思用它） */
const STATUS: Record<TaskDetail['status'], { variant: 'running' | 'accent' | 'success' | 'destructive' | 'pending'; label: string }> = {
  running: { variant: 'running', label: '进行中' },
  waiting_user: { variant: 'accent', label: '等你回答' },
  waiting_accept: { variant: 'accent', label: '等你验收' },
  done: { variant: 'success', label: '完成' },
  failed: { variant: 'destructive', label: '失败' },
  aborted: { variant: 'pending', label: '已中止' },
}

const repoName = (t: TaskDetail) => (t.remote === undefined ? (t.repo.split('/').filter(Boolean).at(-1) ?? t.repo) : `${t.remote.owner}/${t.remote.name}`)

const startedAt = (t: number) => {
  const d = new Date(t)
  const today = new Date().toDateString() === d.toDateString()
  const hm = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  return today ? `今天 ${hm}` : `${d.toLocaleDateString('zh-CN')} ${hm}`
}

/** 页头：回到任务列表、任务名、一行基本信息、「更多」菜单（下载日志、提交修正、中止） */
export function Header({ task, onChanged }: { task: TaskDetail; onChanged: (notice: string) => void }) {
  const [dialog, setDialog] = useState<'correct' | 'abort'>()
  const start = task.trace.start
  const facts = [task.id, repoName(task), ...(start > 0 ? [`开始于 ${startedAt(start)}`, `已用 ${span(task.metrics.elapsedMs)}`] : [])]
  return (
    <header className="flex min-w-0 flex-col gap-2">
      <a href="#/tasks" className={buttonVariants({ variant: 'ghost', size: 'sm', className: '-ml-2.5 self-start no-underline' })}>
        <ArrowLeftIcon width={14} height={14} />
        任务
      </a>
      <div className="flex min-w-0 items-start justify-between gap-3">
        <h1 className="m-0 min-w-0 text-title leading-tight font-semibold tracking-title wrap-anywhere">{titleOf(task.request) || task.id}</h1>
        <Menu>
          <MenuTrigger render={<Button variant="outline" size="icon" aria-label="更多操作" />}>
            <MoreIcon />
          </MenuTrigger>
          <MenuContent>
            <MenuItem render={<a href={`/api/tasks/${encodeURIComponent(task.id)}/log`} download={`${task.id}.log`} className="text-ink no-underline" />}>下载完整日志</MenuItem>
            {task.correctable.length > 0 && <MenuItem onClick={() => setDialog('correct')}>提交一条修正</MenuItem>}
            {isLive(task) && (
              <>
                <MenuSeparator />
                <MenuItem className="text-destructive" onClick={() => setDialog('abort')}>
                  中止任务
                </MenuItem>
              </>
            )}
          </MenuContent>
        </Menu>
      </div>
      <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-3 wrap-anywhere">
        <Badge variant={STATUS[task.status].variant} data-task-status={task.status}>
          {STATUS[task.status].label}
        </Badge>
        <span className="min-w-0">{facts.join(' · ')}</span>
      </p>
      <CorrectionDialog task={task} open={dialog === 'correct'} onClose={() => setDialog(undefined)} onDone={onChanged} />
      <AbortDialog task={task} open={dialog === 'abort'} onClose={() => setDialog(undefined)} onDone={onChanged} />
    </header>
  )
}
