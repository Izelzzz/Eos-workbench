import { useEffect, useState } from 'react'
import type { ChatView } from '../../api.ts'
import { createChatTask, dropChatTask, listWorkflows } from '../../api.ts'
import { Button, Field, FieldGroup, FieldLabel, Note, Select, Textarea } from '../../ui/index.ts'
import { ChatCard, Collapse, Row } from './ChatCard.tsx'
import { taskResult } from './cards.ts'

type View = ChatView['taskProposals'][number]
type Input = View['proposal']['input']

/**
 * 代理人准备好的新任务：仓库、工作流、需求三行。「修改」是卡片原地变成表单，改好了再「创建任务」；「不创建」放弃。
 * 创建要带视图里的确认码（只在人看到的页面上有，agent 看不到）。repos：任务用过的仓库，改仓库时选
 */
export function TaskCard({ v, repos, onChanged }: { v: View; repos: string[]; onChanged: () => void }) {
  const p = v.proposal
  const [input, setInput] = useState<Input>(p.created?.input ?? p.input)
  const [edit, setEdit] = useState<Input>()
  const [workflows, setWorkflows] = useState<string[]>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  // 建好了、但没能开始运行：任务已经建了，告诉人到任务页续跑（卡片照样变成处理过的样子）
  const [warning, setWarning] = useState<string>()
  const open = v.state === 'pending' || v.state === 'unanswered'
  const id = `task-${p.id}`
  useEffect(() => {
    if (edit === undefined || workflows !== undefined) return
    listWorkflows().then(
      ws => setWorkflows(ws.map(w => w.name)),
      () => setWorkflows([]),
    )
  }, [edit, workflows])

  const act = async (what: () => Promise<{ ok: true; warning?: string } | { ok: false; error: string }>) => {
    setBusy(true)
    setError(undefined)
    const r = await what().catch((e: Error) => ({ ok: false as const, error: `没有发出去：${e.message}` }))
    setBusy(false)
    if (!r.ok) setError(r.error)
    else if (r.warning !== undefined) setWarning(r.warning)
    // 失败时也重新读：可能已经在别处创建或放弃了，卡片按现在的状态显示（错误留着：卡片的 key 不变，不会重新挂载）
    onChanged()
  }
  const create = () =>
    act(() => {
      const changed = Object.fromEntries((['repo', 'workflow', 'request'] as const).filter(k => input[k] !== p.input[k]).map(k => [k, input[k]]))
      return createChatTask(p.id, { confirm: v.code ?? '', ...changed })
    })
  const repoOptions = [...new Set([p.input.repo, ...repos])]

  return (
    <ChatCard title={`新任务：${p.title}`} cardId={`task-${p.id}`} open={open} result={taskResult(v)} {...(error === undefined ? {} : { error })}>
      {edit !== undefined && open ? (
        <>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={`${id}-repo`}>仓库</FieldLabel>
              <Select id={`${id}-repo`} value={edit.repo} onChange={e => setEdit({ ...edit, repo: e.target.value })}>
                {repoOptions.map(r => (
                  <option key={r}>{r}</option>
                ))}
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-wf`}>工作流</FieldLabel>
              <Select id={`${id}-wf`} value={edit.workflow} onChange={e => setEdit({ ...edit, workflow: e.target.value })}>
                {[...new Set([edit.workflow, ...(workflows ?? [])])].map(w => (
                  <option key={w}>{w}</option>
                ))}
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-need`}>需求</FieldLabel>
              <Textarea id={`${id}-need`} rows={4} value={edit.request} onChange={e => setEdit({ ...edit, request: e.target.value })} />
            </Field>
          </FieldGroup>
          <footer className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setEdit(undefined)}>
              放弃修改
            </Button>
            <Button
              disabled={edit.request.trim() === ''}
              onClick={() => {
                setInput(edit)
                setEdit(undefined)
              }}
            >
              改好了
            </Button>
          </footer>
        </>
      ) : (
        <>
          <dl className="m-0 flex flex-col gap-2">
            <Row label="仓库">{input.repo}</Row>
            <Row label="工作流">{input.workflow}</Row>
            <Row label="需求">{input.request}</Row>
          </dl>
          {v.state === 'unanswered' && <Note>这一轮还没结束，结束后才能创建。</Note>}
          {warning !== undefined && <Note>{warning}</Note>}
          <Collapse open={open}>
            <footer className="flex flex-wrap items-center justify-between gap-2">
              <Button variant="ghost" className="-ml-4" disabled={busy || v.state !== 'pending'} onClick={() => void act(() => dropChatTask(p.id))}>
                不创建
              </Button>
              <span className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={busy || v.state !== 'pending'} onClick={() => setEdit(input)}>
                  修改
                </Button>
                <Button disabled={busy || v.state !== 'pending'} onClick={() => void create()}>
                  {busy ? '正在创建…' : '创建任务'}
                </Button>
              </span>
            </footer>
          </Collapse>
        </>
      )}
    </ChatCard>
  )
}
