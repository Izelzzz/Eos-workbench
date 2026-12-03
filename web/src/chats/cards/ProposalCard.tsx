import { useState } from 'react'
import type { ChatView } from '../../api.ts'
import { dropChatProposal, saveChatProposal } from '../../api.ts'
import { Badge, Button, cn, Input, Note } from '../../ui/index.ts'
import { ChatCard, Collapse } from './ChatCard.tsx'
import { CHANGE_LABEL, proposalResult, stageLines } from './cards.ts'

type View = ChatView['proposals'][number]

/**
 * 代理人提议的修改（工作流、Agent 模板）。卡片里只列改到的地方，一处一行：工作流按阶段（新增 / 删除 / 修改的小标签、阶段名、改了什么），
 * 模板按字段。上面一句「N 个阶段，改了 M 个」和「在画板里看整个流程」（onCanvas，有画板时才有）。
 * 「修改」是输入一句话，请代理人按它重提一版（onRevise），旧的这张变成处理过的；「保存」才生效。
 * 放宽权限时多一块说明，要先勾选才能保存（保存时带上视图里的确认码）
 */
export function ProposalCard({
  v,
  busy: turnBusy,
  onChanged,
  onRevise,
  onCanvas,
}: {
  v: View
  /** 这个对话正在回复：不能重提 */
  busy: boolean
  onChanged: () => void
  onRevise: (text: string) => Promise<boolean>
  onCanvas?: () => void
}) {
  const p = v.proposal
  const [agreed, setAgreed] = useState(false)
  const [asking, setAsking] = useState(false)
  const [ask, setAsk] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const open = v.state === 'pending' || v.state === 'stale' || v.state === 'unanswered'
  const canAct = v.state === 'pending' && !busy
  const widens = v.permissions.length > 0
  const what = p.kind === 'workflow' ? '' : 'Agent 模板 '
  const title = `${p.baseVersion === undefined ? '新建' : '修改'}：${what}${p.name}`
  const lines = v.stages === undefined ? [] : stageLines(v.stages)

  const act = async (fn: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(true)
    setError(undefined)
    const r = await fn().catch((e: Error) => ({ ok: false, error: `没有发出去：${e.message}` }))
    setBusy(false)
    if (!r.ok) setError(r.error)
    // 保存被拒（例如权限清单变了、确认码对不上）也要重新读：卡片按新的状态和确认码显示
    onChanged()
  }
  const revise = async () => {
    const text = ask.trim()
    if (text === '' || turnBusy) return
    setError(undefined)
    if (await onRevise(text)) {
      setAsk('')
      setAsking(false)
    }
  }

  return (
    <ChatCard title={title} cardId={`proposal-${p.id}`} open={open} result={proposalResult(v)} {...(error === undefined ? {} : { error })}>
      {v.stages !== undefined && (
        <p className="m-0 flex flex-wrap items-center justify-between gap-2 text-sm text-ink-3">
          <span>
            {v.stages.total} 个阶段，{p.baseVersion === undefined ? '都是新的' : `改了 ${v.stages.changed} 个`}
          </span>
          {onCanvas !== undefined && (
            <Button variant="link" className="h-auto px-0 text-sm text-ink-2" onClick={onCanvas}>
              在画板里看整个流程
            </Button>
          )}
        </p>
      )}
      {lines.length > 0 && p.baseVersion !== undefined && (
        <ul className="m-0 flex list-none flex-col gap-3.5 p-0">
          {lines.map(s => (
            <li key={s.id} className="flex min-w-0 gap-3">
              <Badge className="mt-0.5 flex-none">{CHANGE_LABEL[s.change]}</Badge>
              <div className="flex min-w-0 flex-col">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className={cn('font-medium', s.change === 'removed' && 'text-ink-3 line-through')}>{s.id}</span>
                  {s.where !== undefined && <span className="text-sm text-ink-3">{s.where}</span>}
                </span>
                {s.details.length > 0 && <span className="text-ink-2 wrap-anywhere">{s.details.join('；')}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {v.stages?.other !== undefined && v.stages.other.length > 0 && <p className="m-0 text-ink-2">另外：{v.stages.other.join('；')}</p>}
      {v.fields !== undefined && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {v.fields.map(f => (
            <li key={f} className="flex min-w-0 gap-3">
              <Badge className="mt-0.5 flex-none">{p.baseVersion === undefined ? '新建' : '修改'}</Badge>
              <span className="text-ink-2 wrap-anywhere">{f}</span>
            </li>
          ))}
        </ul>
      )}
      {v.stages === undefined && v.fields === undefined && <p className="m-0 whitespace-pre-wrap text-ink-2 wrap-anywhere">{p.rationale}</p>}
      {v.state === 'stale' && (
        <Note>
          {p.name} 已经有了第 {v.current?.version ?? '?'} 版，这一版存不了：点「修改」请代理人基于新的版本重提。
        </Note>
      )}
      {v.state === 'unanswered' && <Note>这一轮还没结束，结束后才能保存。</Note>}
      {widens && open && (
        <Note className="flex flex-col gap-2">
          <span>
            <b>这次修改会放宽权限。</b>
            {v.permissions.join('；')}。
          </span>
          {v.code !== undefined && (
            <label className="flex cursor-pointer items-center gap-2 text-ink">
              <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} className="size-4 accent-ink" />
              我看过上面的权限改动，确认要这样改
            </label>
          )}
        </Note>
      )}
      {asking && open && (
        <div className="flex flex-col gap-2">
          <label htmlFor={`ask-${p.id}`} className="text-sm text-ink-2">
            哪里要改？代理人会按你说的重新提一版。
          </label>
          <div className="flex gap-2">
            <Input
              id={`ask-${p.id}`}
              autoFocus
              placeholder="例如：评审保留 5 轮"
              value={ask}
              onChange={e => setAsk(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') void revise()
              }}
            />
            <Button disabled={ask.trim() === '' || turnBusy} onClick={() => void revise()}>
              让它重提
            </Button>
          </div>
        </div>
      )}
      <Collapse open={open}>
        <footer className="flex flex-wrap items-center justify-between gap-2">
          <Button variant="ghost" className="-ml-4" disabled={busy || (v.state !== 'pending' && v.state !== 'stale')} onClick={() => void act(() => dropChatProposal(p.id))}>
            不保存
          </Button>
          <span className="flex flex-wrap gap-2">
            <Button variant="outline" aria-expanded={asking} disabled={busy || v.state === 'unanswered'} onClick={() => setAsking(a => !a)}>
              修改
            </Button>
            <Button disabled={!canAct || (widens && !agreed)} onClick={() => void act(() => saveChatProposal(p.id, widens && v.code !== undefined ? { confirm: v.code } : {}))}>
              {busy ? '正在保存…' : '保存'}
            </Button>
          </span>
        </footer>
      </Collapse>
    </ChatCard>
  )
}
