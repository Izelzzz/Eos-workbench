// 对话里一条约定提议的卡片（旧样式）：状态、理由、权限改动、和当前版本的差异，人看过之后点「保存」。
// 对话页（web/src/chats/）暂时用它显示提议，新的卡片做好后换掉。
import { useState } from 'react'
import type { ProposalView } from './api.ts'
import { saveChatProposal } from './api.ts'
import { Diff } from './Conventions.tsx'
import { ago } from './format.ts'

const KIND = { workflow: '工作流', template: 'Agent 模板' } as const

const STATE: Record<ProposalView['state'], { label: string; cls: string }> = {
  pending: { label: '待确认', cls: 'waiting' },
  unanswered: { label: '还没结束', cls: 'running' },
  stale: { label: '已过期', cls: 'error' },
  voided: { label: '已作废', cls: 'error' },
  saved: { label: '已保存', cls: 'ok' },
  replaced: { label: '已有新的一版', cls: 'pending' },
  dropped: { label: '已放弃', cls: 'pending' },
}

/** error：上一次保存失败的原因，放在对话那一层：确认码变了时卡片会重新挂载，错误不能跟着丢。 */
export function Proposal(props: { v: ProposalView; error?: string; onSaved: (error?: string) => void }) {
  const { v } = props
  const p = v.proposal
  const [allow, setAllow] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(props.error)
  const needsAllow = v.code !== undefined
  const save = async () => {
    setBusy(true)
    setError(undefined)
    const r = await saveChatProposal(p.id, { ...(needsAllow ? { confirm: v.code } : {}), ...(note.trim() === '' ? {} : { note }) })
    setBusy(false)
    if (!r.ok) {
      setError(r.error)
      // 权限改动在看过之后变了：刷新，让人看新的清单再确认（原因带过去，重新挂载后照样显示）。
      if ('code' in r && r.code !== undefined) props.onSaved(r.error)
      return
    }
    props.onSaved()
  }
  return (
    <section className="chat-proposal" aria-label={`提议 #${p.id}`}>
      <div className="chat-proposal-head">
        <strong>
          #{p.id} {KIND[p.kind]}「{p.name}」
        </strong>
        <span className="muted">{p.baseVersion === undefined ? '新建' : `修改第 ${p.baseVersion} 版`}</span>
        <span className={`pill ${STATE[v.state].cls}`}>{STATE[v.state].label}</span>
      </div>
      <p className="chat-rationale">{p.rationale}</p>
      {v.state === 'saved' && (
        <p className="muted">
          已保存为第 {p.saved!.version} 版（{p.saved!.actor}，{ago(p.saved!.at)}）
        </p>
      )}
      {v.state === 'voided' && <p className="error">{p.voided}</p>}
      {v.state === 'unanswered' && <p className="muted">所在的那一轮还没有回复，或者正在重提它，现在不能保存。</p>}
      {v.state === 'stale' && (
        <p className="error">
          「{p.name}」现在是第 {v.current?.version ?? '?'} 版，这条提议基于的版本已经过期，保存会被拒绝：请让 agent 基于现在的版本重新提议。
        </p>
      )}
      {(v.state === 'pending' || v.state === 'stale') && (
        <>
          {v.permissions.length > 0 && (
            <div className="chat-permissions" role="alert">
              <strong>⚠ 涉及权限改动（按现在的平台状态算）</strong>
              <ul>
                {v.permissions.map(x => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="muted">{v.current === undefined ? '全文（新建）' : `和当前第 ${v.current.version} 版的差异`}</p>
          <Diff before={v.current?.content ?? ''} after={p.content} />
        </>
      )}
      {v.state === 'pending' && (
        <div className="chat-save">
          {needsAllow && (
            <label className="chat-allow">
              <input type="checkbox" checked={allow} onChange={e => setAllow(e.target.checked)} />
              <span>
                我看过上面的权限改动，确认要这样改（确认码 <code>{v.code}</code>）
              </span>
            </label>
          )}
          <input className="chat-note" placeholder="备注（可选）" value={note} onChange={e => setNote(e.target.value)} />
          <button type="button" className="primary" disabled={busy || (needsAllow && !allow)} onClick={save}>
            {busy ? '保存中…' : '保存'}
          </button>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
