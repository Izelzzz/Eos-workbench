import { useEffect, useState } from 'react'
import type { WorkbenchItem } from '../api.ts'
import { decideProposal, getProposal } from '../api.ts'
import { ago } from '../format.ts'
import { Alert, Card, CardDescription, CardHeader, CardTitle } from '../ui/index.ts'
import { KIND_NAMES } from '../../../src/improve/labels.ts'
import { CardMeta } from './CardMeta.tsx'
import { Decision } from './Decision.tsx'

type Proposal = Extract<WorkbenchItem, { kind: 'proposal' }>

/** 提案卡片：改进提出的团队约定修改。批准后生成新版本，对新建的任务生效；拒绝要写理由 */
export function ProposalCard({ item, onDone, reload, notify }: { item: Proposal; onDone: () => void; reload: () => void; notify: (message: string) => void }) {
  const [versions, setVersions] = useState<{ base: number; latest: number | undefined } | 'error'>()
  const [busy, setBusy] = useState<'primary' | 'secondary'>()
  useEffect(() => {
    let stopped = false
    getProposal(item.id).then(
      p => !stopped && setVersions({ base: p.baseVersion, latest: p.latestVersion }),
      () => !stopped && setVersions('error'),
    )
    return () => {
      stopped = true
    }
  }, [item.id])
  const decide = async (approve: boolean, text: string) => {
    setBusy(approve ? 'primary' : 'secondary')
    const r = await decideProposal(item.id, approve ? 'approve' : 'reject', text)
    if (!r.ok) {
      setBusy(undefined)
      // 错误放到区块顶上：多半是别处已经处理过（或提案过期了），刷新后这张卡片会消失，错误不能跟着卡片一起没了
      notify(`「${first}」没有成功：${r.error}`)
      // 别处已经批准、拒绝，或者提案过期了：马上刷新，过时的卡片不留着
      return reload()
    }
    onDone()
  }
  const [first, ...rest] = item.rationale.split('\n')
  // 提案基于的版本还是最新的才能批准（和改进页的判断一样）
  const known = versions === undefined || versions === 'error' ? undefined : versions
  const fresh = known !== undefined && known.latest === known.base
  const outdated = known !== undefined && known.latest !== known.base
  return (
    <Card aria-labelledby={`p-${item.id}`}>
      <CardHeader>
        <CardMeta kind="提案" parts={[`${item.target.name} ${KIND_NAMES[item.target.kind]}`, ago(item.at)]} />
        <CardTitle level={3} tabIndex={-1} className="outline-hidden" id={`p-${item.id}`}>
          {first}
        </CardTitle>
        {(rest.join('').trim() !== '' || fresh) && (
          <CardDescription className="whitespace-pre-wrap wrap-anywhere">
            {[rest.join('\n').trim(), fresh ? `批准后成为 ${item.target.name} 的第 ${known!.base + 1} 版，对新建的任务生效。` : ''].filter(x => x !== '').join('\n')}
          </CardDescription>
        )}
      </CardHeader>
      {versions === 'error' && <Alert variant="warning">读不到这条提案的版本，批准前到改进页看全文。</Alert>}
      {outdated && (
        <Alert variant="warning">
          这条提案基于第 {known!.base} 版，{known!.latest === undefined ? '现在找不到这个约定' : `现在已是第 ${known!.latest} 版`}：批准会失败，提案会记成过期。到改进页重新生成提案。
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
