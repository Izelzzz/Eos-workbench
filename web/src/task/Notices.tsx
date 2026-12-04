import { useState } from 'react'
import type { TaskDetail } from '../api.ts'
import { taskAction } from '../api.ts'
import { Alert, AlertDescription, AlertTitle, Button } from '../ui/index.ts'
import { isLive } from './model.ts'

/**
 * 页头下面的提示：连接不上服务、刚做完的操作的结果；任务卡住时说明原因，并给出接着做的按钮
 * （没有程序在运行时「继续」，失败时「重试」）。没有要说的就不占位置
 */
export function Notices({ task, notice, error, onChanged }: { task: TaskDetail; notice: string | undefined; error: string | undefined; onChanged: (notice: string) => void }) {
  const [busy, setBusy] = useState(false)
  const act = async (action: 'resume' | 'retry') => {
    setBusy(true)
    try {
      const r = await taskAction(task.id, action)
      onChanged(r.ok ? (action === 'resume' ? '已继续运行。' : '已重新开始失败的那一步。') : r.error)
    } catch (e) {
      onChanged(`没有成功：${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }
  const stalled = isLive(task) && !task.runnerAlive
  if (error === undefined && notice === undefined && !stalled && task.failure === undefined) return null
  return (
    <div className="flex flex-col gap-3">
      {error !== undefined && <Alert variant="warning">连接不上服务：{error}（每 2 秒自动重试）</Alert>}
      {notice !== undefined && <Alert>{notice}</Alert>}
      {stalled && (
        <Alert variant="warning" className="flex flex-wrap items-center justify-between gap-3">
          <span>
            没有程序在运行这个任务
            {task.question?.source === 'agent' ? '。这个提问来自上一次运行，回答后点「继续」' : ''}。
          </span>
          <Button size="sm" disabled={busy} onClick={() => void act('resume')}>
            {busy ? '正在继续…' : '继续'}
          </Button>
        </Alert>
      )}
      {task.failure !== undefined && (
        <Alert variant="destructive">
          <AlertTitle>失败原因</AlertTitle>
          <AlertDescription className="whitespace-pre-wrap wrap-anywhere">{task.failure}</AlertDescription>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <a
              href={`/api/tasks/${encodeURIComponent(task.id)}/log`}
              target="_blank"
              rel="noreferrer"
              className="rounded-sm text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid"
            >
              查看日志
            </a>
            {task.status === 'failed' && (
              <Button size="sm" disabled={busy} onClick={() => void act('retry')}>
                {busy ? '正在重试…' : '重试'}
              </Button>
            )}
          </div>
        </Alert>
      )}
    </div>
  )
}
