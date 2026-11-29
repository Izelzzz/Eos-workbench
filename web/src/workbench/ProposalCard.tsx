import { useEffect, useState } from 'react'
import type { WorkbenchItem } from '../api.ts'
import { decideProposal, getProposal } from '../api.ts'
import { ago } from '../format.ts'
import { Alert, Card, CardDescription, CardHeader, CardTitle } from '../ui/index.ts'
import { CardMeta } from './CardMeta.tsx'
import { Decision } from './Decision.tsx'

type Proposal = Extract<WorkbenchItem, { kind: 'proposal' }>

const KIND: Record<Proposal['target']['kind'], string> = { workflow: '工作流', doc: '团队约定', template: 'Agent 模板', skill: '技能' }

/** 提案卡片：改进提出的团队约定修改。批准后生成新版本，对新建的任务生效；拒绝要写理由 */
export function ProposalCard({ item, onDone, reload }: { item: Proposal; onDone: () => void; reload: () => void }) {
  const [versions, setVersions] = useState<{ base: number; latest: number | undefined }>()
  const [busy, setBusy] = useState<'primary' | 'secondary'>()
  const [error, setError] = useState<string>()
  useEffect(() => {
    let stopped = false
    getProposal(item.id).then(
      p => !stopped && setVersions({ base: p.baseVersion, latest: p.latestVersion }),
      () => undefined,
    )
    return () => {
      stopped = true
    }
  }, [item.id])
  const decide = async (approve: boolean, text: string) => {
    setBusy(approve ? 'primary' : 'secondary')
    setError(undefined)
    const r = await decideProposal(item.id, approve ? 'approve' : 'reject', text)
    if (!r.ok) {
      setBusy(undefined)
      setError(r.error)
      // 别处已经批准、拒绝，或者提案过期了：马上刷新，过时的卡片不留着
      return reload()
    }
    onDone()
  }
  const [first, ...rest] = item.rationale.split('\n')
  // 提案基于的版本还是最新的才能批准（和改进页的判断一样）
  const fresh = versions !== undefined && versions.latest === versions.base
  const outdated = versions !== undefined && versions.latest !== versions.base
  return (
    <Card aria-labelledby={`p-${item.id}`}>
      <CardHeader>
        <CardMeta kind="提案" parts={[`${item.target.name} ${KIND[item.target.kind]}`, ago(item.at)]} />
        <CardTitle level={3} tabIndex={-1} className="outline-hidden" id={`p-${item.id}`}>
          {first}
        </CardTitle>
        {(rest.join('').trim() !== '' || fresh) && (
          <CardDescription className="whitespace-pre-wrap wrap-anywhere">
            {[rest.join('\n').trim(), fresh ? `批准后成为 ${item.target.name} 的第 ${versions.base + 1} 版，对新建的任务生效。` : ''].filter(x => x !== '').join('\n')}
          </CardDescription>
        )}
      </CardHeader>
      {outdated && (
        <Alert variant="warning">
          这条提案基于第 {versions.base} 版，{versions.latest === undefined ? '现在找不到这个约定' : `现在已是第 ${versions.latest} 版`}：批准会失败，提案会记成过期。到改进页重新生成提案。
        </Alert>
      )}
      {error !== undefined && (
        <Alert variant="destructive" role="alert">
          {error}
        </Alert>
      )}
      <Decision
        id={`p-${item.id}`}
        primary={{ label: '批准', busy: '正在批准…' }}
        secondary={{ label: '拒绝', confirm: '拒绝提案', busy: '正在拒绝…' }}
        reasonLabel="拒绝的理由"
        busy={busy}
        primaryDisabled={outdated}
        onPrimary={() => void decide(true, '')}
        onSecondary={reason => void decide(false, reason)}
        extra={
          <a
            href={`#/improve/${item.id}`}
            className="mr-auto rounded-sm text-sm text-ink-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid"
          >
            看全文和证据
          </a>
        }
      />
    </Card>
  )
}
