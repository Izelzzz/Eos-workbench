// 对话里卡片的纯逻辑：工作流的改动一处一行、卡片的状态说法。页面和测试共用。
import type { StageChange, WorkflowChanges } from '../../api.ts'

/** 改到的阶段，一处一行：新增的写在哪个阶段之后，删掉的和改了的写改了什么 */
export type StageLine = { id: string; change: Exclude<StageChange['change'], 'same'>; where?: string; details: string[] }

export const CHANGE_LABEL: Record<StageLine['change'], string> = { added: '新增', removed: '删除', modified: '修改' }

/**
 * 只说「改了」、不说改成什么的话（src/workflow/changes.ts 给的）：卡片和画板上不写，人看全文里的差异。
 * 后端照样给（命令行和代理人读的是同一份），只在网页上去掉
 */
const VAGUE = new Set(['工作说明改了', '说明改了'])
export const telling = (details: string[]) => details.filter(d => !VAGUE.has(d))

export const stageLines = (c: WorkflowChanges): StageLine[] =>
  c.stages.flatMap((s, i): StageLine[] => {
    if (s.change === 'same') return []
    if (s.change !== 'added') return [{ id: s.id, change: s.change, details: telling(s.details) }]
    // 新增的：前面最近的一个还在的阶段（删掉的不算）
    const before = c.stages.slice(0, i).findLast(x => x.change !== 'removed')?.id
    return [{ id: s.id, change: s.change, where: before === undefined ? '在最前面' : `在 ${before} 之后`, details: telling(s.details) }]
  })

/** 约定提议处理过之后的结果（只给读屏，页面上不写）；还要人处理的是 undefined */
export const proposalResult = (v: { state: string; proposal: { saved?: { version: number }; voided?: string } }): string | undefined =>
  ({
    saved: `已保存为第 ${v.proposal.saved?.version ?? '?'} 版`,
    dropped: '没有保存',
    replaced: '已经有新的一版',
    voided: `已作废${v.proposal.voided === undefined ? '' : `：${v.proposal.voided}`}`,
  })[v.state]

/** 任务提议处理过之后的结果（只给读屏）；还要人处理的是 undefined */
export const taskResult = (v: { state: string; proposal: { created?: { taskId: string }; voided?: string } }): string | undefined =>
  ({
    created: `已创建任务 ${v.proposal.created?.taskId ?? ''}，进度在工作台`,
    dropped: '没有创建',
    voided: `已作废${v.proposal.voided === undefined ? '' : `：${v.proposal.voided}`}`,
  })[v.state]
