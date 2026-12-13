import { useEffect, useState } from 'react'
import type { TaskDetail } from '../api.ts'
import { correctTask, taskAction } from '../api.ts'
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, FieldError, FieldGroup, FieldLabel, Select, Textarea } from '../ui/index.ts'

type Props = { task: TaskDetail; open: boolean; onClose: () => void; onDone: (notice: string) => void }

const RUN_HINT = '平台没能让任务接着跑：重启 Web 服务后会自动接着跑。'

/** 提交一条修正：已完成的任务交给某个 agent 节点，在原来的会话和 worktree 里改，改完只重跑程序检查 */
export function CorrectionDialog({ task, open, onClose, onDone }: Props) {
  // 默认交给最后一个 agent 节点（通常是写代码的那个）。页面可能在任务完成前就打开了（那时还没有可选的节点），
  // 所以每次渲染时按现在的可选节点算：选过的还在就用它，否则用默认的
  const [picked, setPicked] = useState<string>()
  const node = picked !== undefined && task.correctable.includes(picked) ? picked : (task.correctable.at(-1) ?? '')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  // 重新打开时不留上一次的错误
  useEffect(() => {
    if (open) setError(undefined)
  }, [open])
  const submit = async () => {
    if (text.trim() === '') return setError('写下要改正或补充的内容')
    setBusy(true)
    setError(undefined)
    try {
      const r = await correctTask(task.id, { node, text })
      if (!r.ok) return setError(r.error)
      setText('')
      onClose()
      onDone(r.resumeNeeded ? `修正已提交。${RUN_HINT}` : '修正已提交，任务继续。')
    } catch (e) {
      setError(`提交失败：${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={o => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>提交一条修正</DialogTitle>
          <DialogDescription>不经评审，改完只重跑程序检查。</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="correct-node">交给</FieldLabel>
            <Select id="correct-node" value={node} onChange={e => setPicked(e.target.value)}>
              {task.correctable.map(n => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          </Field>
          <Field data-invalid={error !== undefined ? '' : undefined}>
            <FieldLabel htmlFor="correct-text">要改正或补充什么</FieldLabel>
            <Textarea id="correct-text" rows={5} value={text} aria-invalid={error !== undefined} onChange={e => setText(e.target.value)} />
            {error !== undefined && <FieldError>{error}</FieldError>}
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button disabled={busy} onClick={() => void submit()}>
            {busy ? '正在提交…' : '提交修正'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** 中止前确认：正在进行的这一轮会跑完，之后不再继续 */
export function AbortDialog({ task, open, onClose, onDone }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  // 重新打开时不留上一次的错误
  useEffect(() => {
    if (open) setError(undefined)
  }, [open])
  const abort = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const r = await taskAction(task.id, 'abort')
      if (!r.ok) return setError(r.error)
      onClose()
      onDone('已中止。')
    } catch (e) {
      setError(`中止失败：${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={o => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>中止这个任务？</DialogTitle>
          <DialogDescription>正在进行的这一轮会跑完，之后不再继续。</DialogDescription>
        </DialogHeader>
        {error !== undefined && (
          <p role="alert" className="m-0 text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => void abort()}>
            {busy ? '正在中止…' : '中止任务'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
