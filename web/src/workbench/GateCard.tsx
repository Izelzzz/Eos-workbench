import { useEffect, useState } from 'react'
import type { TaskChanges, TaskDetail, WorkbenchItem } from '../api.ts'

type GateInfo = NonNullable<TaskDetail['gate']>
import { decideGate, getChanges, getTask } from '../api.ts'
import { ago } from '../format.ts'
import { Alert, Card, CardDescription, CardHeader, CardTitle, InfoList, InfoRow, Note } from '../ui/index.ts'
import { CardMeta } from './CardMeta.tsx'
import { Decision } from './Decision.tsx'
import { excerpt } from './pane.ts'

type Gate = Extract<WorkbenchItem, { kind: 'gate' }>

/** 改动的一句话：几个文件，加了几行、删了几行 */
export const changesLine = (c: TaskChanges) => {
  const add = c.files.reduce((n, f) => n + f.add, 0)
  const del = c.files.reduce((n, f) => n + f.del, 0)
  const files = c.files.length + c.omitted
  return files === 0 ? '没有改动' : `${files} 个文件，+${add} −${del}`
}

/** 验收卡片：看被验收节点的产出和改动，通过，或写意见打回（交回修改，改完回到卡点） */
export function GateCard({ item, onDone }: { item: Gate; onDone: (notice?: string) => void }) {
  const [gate, setGate] = useState<GateInfo>()
  const [changes, setChanges] = useState<TaskChanges>()
  const [busy, setBusy] = useState<'primary' | 'secondary'>()
  const [error, setError] = useState<string>()
  useEffect(() => {
    let stopped = false
    getTask(item.taskId).then(t => !stopped && t.gate !== undefined && setGate(t.gate), () => undefined)
    getChanges(item.taskId).then(c => !stopped && setChanges(c), () => undefined)
    return () => {
      stopped = true
    }
  }, [item.taskId])
  const decide = async (pass: boolean, comment: string) => {
    setBusy(pass ? 'primary' : 'secondary')
    setError(undefined)
    const r = await decideGate(item.taskId, { gate: item.node, round: item.round, pass, comment })
    if (!r.ok) {
      setBusy(undefined)
      return setError(r.error)
    }
    // 结论记下后由平台让任务接着跑；起不来时卡片照样淡出，提示留在区块顶上
    onDone(r.resumeNeeded ? `已${pass ? '通过' : '打回'}「${item.title || item.taskId}」，但没有程序接着跑这个任务：到任务页点「继续」。` : undefined)
  }
  return (
    <Card aria-labelledby={`g-${item.taskId}`}>
      <CardHeader>
        <CardMeta kind="验收" parts={[item.repo, `${item.node} 第 ${item.round} 次验收`, ago(item.at)]} />
        <CardTitle level={3} tabIndex={-1} className="outline-hidden" id={`g-${item.taskId}`}>
          {item.title || item.taskId}
        </CardTitle>
        {gate !== undefined && <CardDescription className="whitespace-pre-wrap wrap-anywhere">{gate.task}</CardDescription>}
      </CardHeader>
      <InfoList>
        <InfoRow label="改动">{changes === undefined ? '…' : changesLine(changes)}</InfoRow>
        {gate !== undefined && <InfoRow label="之前">{gate.decisions.length === 0 ? '第一次验收' : `打回过 ${gate.decisions.filter(d => !d.pass).length} 次`}</InfoRow>}
      </InfoList>
      {gate?.output !== undefined && excerpt(gate.output) !== '' && (
        <Note>
          <b>「{gate.with}」的说明：</b>
          <span className="whitespace-pre-wrap wrap-anywhere">{excerpt(gate.output, 400)}</span>
        </Note>
      )}
      {error !== undefined && (
        <Alert variant="destructive" role="alert">
          {error}
        </Alert>
      )}
      <Decision
        id={`g-${item.taskId}`}
        primary={{ label: '通过', busy: '正在提交…' }}
        secondary={{ label: '打回', confirm: '打回修改', busy: '正在打回…' }}
        reasonLabel="要改什么"
        busy={busy}
        onPrimary={() => void decide(true, '')}
        onSecondary={reason => void decide(false, reason)}
        extra={
          <a href={`#/tasks/${item.taskId}`} className="mr-auto rounded-sm text-sm text-ink-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid">
            查看改动
          </a>
        }
      />
    </Card>
  )
}
