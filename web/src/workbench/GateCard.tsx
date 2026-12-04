import { useEffect, useState } from 'react'
import type { TaskChanges, TaskDetail, WorkbenchItem } from '../api.ts'
import { decideGate, getChanges, getTask } from '../api.ts'
import { ago } from '../format.ts'
import { Card, CardDescription, CardHeader, CardTitle, InfoList, InfoRow, Note } from '../ui/index.ts'
import { CardMeta } from './CardMeta.tsx'
import { Decision } from './Decision.tsx'
import { excerpt } from './pane.ts'

type Gate = Extract<WorkbenchItem, { kind: 'gate' }>
type GateInfo = NonNullable<TaskDetail['gate']>

/** 改动的一句话：几个文件，加了几行、删了几行。文件太多、没全列出来时，行数只是列出的那些文件的 */
export const changesLine = (c: TaskChanges) => {
  const add = c.files.reduce((n, f) => n + f.add, 0)
  const del = c.files.reduce((n, f) => n + f.del, 0)
  const files = c.files.length + c.omitted
  if (files === 0) return '没有改动'
  return c.omitted === 0 ? `${files} 个文件，+${add} −${del}` : `${files} 个文件（列出的 ${c.files.length} 个 +${add} −${del}）`
}

/** 这个卡点之前的结论 */
export const historyLine = (decisions: { pass: boolean }[]) => {
  const back = decisions.filter(d => !d.pass).length
  return back > 0 ? `打回过 ${back} 次` : decisions.length > 0 ? `验收过 ${decisions.length} 次` : '第一次验收'
}

/**
 * 验收卡片：看被验收节点的产出和改动，通过，或写意见打回（交回修改，改完回到卡点）。
 * place：卡片放在哪。放在任务详情页上（task）时不链到任务页（改动就在下面），处理完的提示也按那一页写
 */
export function GateCard({
  item,
  onDone,
  reload,
  notify,
  place = 'workbench',
}: {
  item: Gate
  onDone: (notice?: string) => void
  reload: () => void
  notify: (message: string) => void
  place?: 'workbench' | 'task'
}) {
  const [gate, setGate] = useState<GateInfo>()
  const [changes, setChanges] = useState<TaskChanges | 'error'>()
  const [detailError, setDetailError] = useState(false)
  const [busy, setBusy] = useState<'primary' | 'secondary'>()
  useEffect(() => {
    let stopped = false
    getTask(item.taskId).then(
      t => !stopped && t.gate !== undefined && setGate(t.gate),
      () => !stopped && setDetailError(true),
    )
    getChanges(item.taskId).then(
      c => !stopped && setChanges(c),
      () => !stopped && setChanges('error'),
    )
    return () => {
      stopped = true
    }
  }, [item.taskId])
  const decide = async (pass: boolean, comment: string) => {
    setBusy(pass ? 'primary' : 'secondary')
    const r = await decideGate(item.taskId, { gate: item.node, round: item.round, pass, comment })
    if (!r.ok) {
      setBusy(undefined)
      // 错误放到区块顶上：多半是别处已经处理过（或提案过期了），刷新后这张卡片会消失，错误不能跟着卡片一起没了
      notify(`「${item.title || item.taskId}」没有成功：${r.error}`)
      // 多半是别处（任务页、命令行）已经下了结论：马上刷新，过时的卡片不留着
      return reload()
    }
    // 结论记下后由平台让任务接着跑；起不来时卡片照样淡出，提示留在区块顶上
    const what = `已${pass ? '通过' : '打回'}`
    if (place === 'task') return onDone(r.resumeNeeded ? `${what}。没有程序在运行这个任务，点上面的「继续」让它接着跑。` : `${what}。`)
    onDone(r.resumeNeeded ? `${what}「${item.title || item.taskId}」，但没有程序接着跑这个任务：到任务页点「继续」。` : undefined)
  }
  return (
    <Card aria-labelledby={`g-${item.taskId}`}>
      <CardHeader>
        <CardMeta kind="验收" parts={[item.repo, `${item.node} 第 ${item.round} 次验收`, ago(item.at)]} />
        <CardTitle level={3} tabIndex={-1} className="outline-hidden" id={`g-${item.taskId}`}>
          {item.title || item.taskId}
        </CardTitle>
        {gate !== undefined && gate.task.trim() !== '' && <CardDescription className="whitespace-pre-wrap wrap-anywhere">{gate.task}</CardDescription>}
      </CardHeader>
      <InfoList>
        <InfoRow label="改动">{changes === undefined ? '读取中…' : changes === 'error' ? '读不到改动，到任务页看' : changesLine(changes)}</InfoRow>
        {gate !== undefined && <InfoRow label="之前">{historyLine(gate.decisions)}</InfoRow>}
        {detailError && <InfoRow label="说明">读不到验收说明，到任务页看</InfoRow>}
      </InfoList>
      {gate?.output !== undefined && excerpt(gate.output) !== '' && (
        <Note>
          <b>「{gate.with}」的说明：</b>
          <span className="whitespace-pre-wrap wrap-anywhere">{excerpt(gate.output, 400)}</span>
        </Note>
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
          place === 'workbench' && (
            <a
              href={`#/tasks/${item.taskId}`}
              className="mr-auto rounded-sm text-sm text-ink-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid"
            >
              查看改动
            </a>
          )
        }
      />
    </Card>
  )
}
