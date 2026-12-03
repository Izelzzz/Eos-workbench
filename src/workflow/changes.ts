// 约定提议改了什么：工作流按阶段（节点）列出改动，Agent 模板按字段列出改动；以及画板用的流程图（节点和连线）。
// 纯函数：只看解析好的工作流和模板，不读文件、不访问网络。对话页的提议卡片和画板用它。
import { roleOfNode, type AgentConfig, type AgentTemplate, type Check, type Role, type Workflow, type WorkflowNode } from './types.ts'

/** 一个阶段：没改的、新增的、删掉的、改了的（details 是改了什么，一处一条）。 */
export type StageChange = { id: string; kind: WorkflowNode['kind']; change: 'same' | 'added' | 'removed' | 'modified'; details: string[] }

/**
 * 工作流的改动：stages 按新版本的顺序列出每个阶段，删掉的插在它原来的前一个阶段后面；
 * total 是新版本的阶段数，changed 是新增、删掉、改了的阶段数；other 是阶段以外的改动（说明、约定文档）。
 */
export type WorkflowChanges = { stages: StageChange[]; total: number; changed: number; other: string[] }

/** 画板上的流程：节点按顺序，next 是往下走，back 是不通过时回到哪个节点（画成虚线）。 */
export type FlowGraph = {
  nodes: { id: string; kind: WorkflowNode['kind']; role?: string }[]
  edges: { from: string; to: string; kind: 'next' | 'back'; label?: string }[]
}

const list = (xs: readonly string[]) => (xs.length === 0 ? '无' : xs.join('、'))
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** 两个列表的差别：「+a、b −c」；一样时 undefined */
const setDiff = (before: readonly string[], after: readonly string[]): string | undefined => {
  const added = after.filter(x => !before.includes(x))
  const removed = before.filter(x => !after.includes(x))
  if (added.length === 0 && removed.length === 0) return undefined
  return [added.length > 0 ? `+${added.join('、')}` : '', removed.length > 0 ? `−${removed.join('、')}` : ''].filter(s => s !== '').join(' ')
}

/** 检查的改动：按内容比，加了几条、去掉了几条 */
const checksDiff = (before: Check[], after: Check[]): string | undefined => {
  const key = (c: Check) => JSON.stringify(c)
  const added = after.filter(c => !before.some(b => key(b) === key(c))).length
  const removed = before.filter(c => !after.some(a => key(a) === key(c))).length
  if (added === 0 && removed === 0) return undefined
  return `检查：${[added > 0 ? `新增 ${added} 条` : '', removed > 0 ? `去掉 ${removed} 条` : ''].filter(s => s !== '').join('，')}`
}

/** agent 配置（模板和工作流里的角色共用）改了什么，一处一条 */
export const agentConfigChanges = (before: AgentConfig, after: AgentConfig): string[] => {
  const out: string[] = []
  const arrow = (label: string, a: string | undefined, b: string | undefined, fallback: string) => {
    if (a !== b) out.push(`${label} ${a ?? fallback} → ${b ?? fallback}`)
  }
  arrow('执行器', before.executor, after.executor, '默认')
  arrow('模型', before.model, after.model, '默认')
  arrow('思考强度', before.effort, after.effort, '默认')
  if (before.prompt !== after.prompt) out.push('提示词改了')
  arrow('写入', before.write === 'none' ? '只读' : 'worktree', after.write === 'none' ? '只读' : 'worktree', '')
  const paths = setDiff(before.writePaths, after.writePaths)
  if (paths !== undefined) out.push(`可写路径 ${paths}`)
  const deny = setDiff(before.denyTools, after.denyTools)
  if (deny !== undefined) out.push(`去掉的工具组 ${deny}`)
  const skills = setDiff(before.skills, after.skills)
  if (skills !== undefined) out.push(`技能 ${skills}`)
  const mcpNames = setDiff(
    before.mcp.map(m => m.name),
    after.mcp.map(m => m.name),
  )
  if (mcpNames !== undefined) out.push(`MCP 服务 ${mcpNames}`)
  else if (!same(before.mcp, after.mcp)) out.push('MCP 服务的配置改了')
  return out
}

/** Agent 模板改了什么，一处一条；新建的模板（没有旧版本）列出它的主要设置 */
export const templateChanges = (before: AgentTemplate | undefined, after: AgentTemplate): string[] => {
  if (before === undefined) return [`新建，模型 ${after.model ?? '默认'}，写入 ${after.write === 'none' ? '只读' : 'worktree'}${after.skills.length > 0 ? `，技能 ${list(after.skills)}` : ''}`]
  const out = (before.description ?? '') === (after.description ?? '') ? [] : ['说明改了']
  return [...out, ...agentConfigChanges(before, after)]
}

/** 角色改了什么：换了角色写「角色 a → b」，同一个角色时列出它的配置改动（来自模板时比模板的名字和版本） */
const roleChanges = (bId: string | undefined, aId: string | undefined, bRole: Role | undefined, aRole: Role | undefined): string[] => {
  if (bId !== aId) return [`角色 ${bId ?? '无'} → ${aId ?? '无'}`]
  if (bRole === undefined || aRole === undefined) return []
  const out: string[] = []
  const bt = bRole.template === undefined ? undefined : `${bRole.template.name} 第 ${bRole.template.version} 版`
  const at = aRole.template === undefined ? undefined : `${aRole.template.name} 第 ${aRole.template.version} 版`
  if (bt !== at) out.push(`角色 ${aId} 的模板 ${bt ?? '无'} → ${at ?? '无'}`)
  return [...out, ...agentConfigChanges(bRole, aRole).map(d => `角色 ${aId}：${d}`)]
}

const roleIdOf = (n: WorkflowNode): string | undefined => roleOfNode(n)

/** 同一个节点（id 相同）在两个版本之间改了什么 */
const nodeChanges = (b: WorkflowNode, a: WorkflowNode, bw: Workflow, aw: Workflow): string[] => {
  if (b.kind !== a.kind) return [`类型 ${b.kind} → ${a.kind}`]
  const bRole = roleIdOf(b)
  const aRole = roleIdOf(a)
  // 卡点换了验收人（人和 agent 之间）时，下面的「验收人」一条已经说清楚，不再写「角色 无 → x」
  const byChanged = a.kind === 'gate' && b.kind === 'gate' && a.by.kind !== b.by.kind
  const out = byChanged ? [] : roleChanges(bRole, aRole, bRole === undefined ? undefined : bw.roles[bRole], aRole === undefined ? undefined : aw.roles[aRole])
  if (b.task !== a.task) out.push('工作说明改了')
  const inputs = setDiff(b.inputs, a.inputs)
  if (inputs !== undefined) out.push(`读的产出 ${inputs}`)
  if (a.kind === 'agent' && b.kind === 'agent') {
    const checks = checksDiff(b.checks, a.checks)
    if (checks !== undefined) out.push(checks)
    if (b.maxFixes !== a.maxFixes) out.push(`自动补齐 ${b.maxFixes} → ${a.maxFixes} 次`)
  }
  if (a.kind === 'dialog' && b.kind === 'dialog') {
    const checks = checksDiff(b.checks, a.checks)
    if (checks !== undefined) out.push(checks)
    if (b.with !== a.with) out.push(`对话的对象 ${b.with} → ${a.with}`)
    if (b.maxRounds !== a.maxRounds) out.push(`轮数 ${b.maxRounds} → ${a.maxRounds}`)
    if (b.escalate !== a.escalate) out.push(`不通过时重新确认 ${b.escalate ?? '无'} → ${a.escalate ?? '无'}`)
  }
  if (a.kind === 'gate' && b.kind === 'gate') {
    if (b.with !== a.with) out.push(`验收的阶段 ${b.with} → ${a.with}`)
    const by = (g: typeof a) => (g.by.kind === 'human' ? '人' : `agent（最多打回 ${g.by.maxRounds} 次）`)
    if (by(b) !== by(a)) out.push(`验收人 ${by(b)} → ${by(a)}`)
    if (b.maxFixes !== a.maxFixes) out.push(`自动补齐 ${b.maxFixes} → ${a.maxFixes} 次`)
  }
  return out
}

/** 工作流的改动。before 是当前版本（新建的工作流没有，这时每个阶段都是新增） */
export const workflowChanges = (before: Workflow | undefined, after: Workflow): WorkflowChanges => {
  const old = new Map((before?.nodes ?? []).map(n => [n.id as string, n]))
  const stages: StageChange[] = after.nodes.map(n => {
    const b = old.get(n.id)
    if (b === undefined) return { id: n.id, kind: n.kind, change: 'added', details: [] }
    const details = nodeChanges(b, n, before!, after)
    return { id: n.id, kind: n.kind, change: details.length > 0 ? 'modified' : 'same', details }
  })
  // 删掉的阶段插在它原来的前一个阶段（新版本里还在的，或者已经插进去的删掉的）后面
  const kept = new Set(after.nodes.map(n => n.id as string))
  let prev: string | undefined
  for (const n of before?.nodes ?? []) {
    if (!kept.has(n.id)) {
      const at = prev === undefined ? 0 : stages.findIndex(s => s.id === prev) + 1
      stages.splice(at, 0, { id: n.id, kind: n.kind, change: 'removed', details: [] })
    }
    prev = n.id
  }
  const other: string[] = []
  if (before !== undefined) {
    if ((before.description ?? '') !== (after.description ?? '')) other.push('说明改了')
    const docs = setDiff(before.docs, after.docs)
    if (docs !== undefined) other.push(`约定文档 ${docs}`)
  }
  return { stages, total: after.nodes.length, changed: stages.filter(s => s.change !== 'same').length, other }
}

/**
 * 画板上的流程：节点按顺序连成一条线；对话节点不通过时回到对话的对象，轮数用完时回到重新确认的节点；
 * 卡点打回时回到被验收的节点。回头的连线画成虚线
 */
export const flowGraph = (wf: Workflow): FlowGraph => {
  const nodes = wf.nodes.map(n => {
    const role = roleIdOf(n)
    return { id: n.id as string, kind: n.kind, ...(role === undefined ? {} : { role }) }
  })
  const edges: FlowGraph['edges'] = []
  wf.nodes.forEach((n, i) => {
    const next = wf.nodes[i + 1]
    if (next !== undefined) edges.push({ from: n.id, to: next.id, kind: 'next' })
    if (n.kind === 'dialog') {
      edges.push({ from: n.id, to: n.with, kind: 'back', label: '不通过' })
      if (n.escalate !== undefined) edges.push({ from: n.id, to: n.escalate, kind: 'back', label: `${n.maxRounds} 轮不通过` })
    }
    if (n.kind === 'gate') edges.push({ from: n.id, to: n.with, kind: 'back', label: '打回' })
  })
  return { nodes, edges }
}
