// 对话 agent 的提议：agent 能提议新建或修改一个工作流或 Agent 模板，平台检查后记成「待确认」的提议。
// 提议不改任何约定：这里只写 chat_proposals 表。保存成约定的新版本只能由人确认（命令行或网页），不经过 agent 的任何工具。
// 检查和保存约定时一样（Conventions.validate：格式、名字、引用的模板、技能和文档）；不通过就把错误退给 agent，让它改了再提。
import { z } from 'zod'
import type { WorkflowError } from '../workflow/parse.ts'
import type { TemplateLookup } from '../workflow/types.ts'
import { permissionChanges } from '../improve/guard.ts'
import { parseTemplate } from '../workflow/agent.ts'
import type { ToolOutcome } from './tools.ts'
import { ASSISTANT_TEMPLATE, type ChatProposal, type ProposalKind } from './types.ts'

export const PROPOSE_TOOL = 'propose_convention'
/** 一次调用（用户说一句话）里最多记几条提议：防止 agent 在一轮里刷出一堆。 */
export const MAX_PROPOSALS_PER_CALL = 5
/** 内容上限：执行器把中文转成 \uXXXX 时每字 6 字节，4 万字也装得进端点 256 KiB 的请求体。 */
export const MAX_CONTENT_CHARS = 40_000

const KIND_NAMES: Record<ProposalKind, string> = { workflow: '工作流', template: 'Agent 模板' }

const input = z.object({
  kind: z.enum(['workflow', 'template']),
  name: z.string().min(1).max(64),
  content: z.string().min(1).max(MAX_CONTENT_CHARS),
  rationale: z.string().min(1).max(4000),
})

export const proposeToolSpec = () => ({
  name: PROPOSE_TOOL,
  description:
    '提议新建或修改一个工作流（kind: workflow）或 Agent 模板（kind: template）。content 是完整的 YAML（不是片段），name 必须和 YAML 里的 name 一致；rationale 写为什么这样改。' +
    '平台会按保存约定时的规则检查，不通过会返回错误，改了再提。通过的提议只是记下来，不会生效：要等用户确认后才保存成新版本。' +
    '工作流引用的 Agent 模板必须已经在平台上（新模板要先由用户确认保存）。',
  inputSchema: z.toJSONSchema(input),
})

/**
 * 提议工具能用的约定操作：只有读当前版本、按保存规则检查、模板查找。没有任何保存的方法：由类型保证 agent 这一侧碰不到保存。
 */
export type ConventionReader = {
  current: (kind: ProposalKind, name: string) => { version: number; content: string } | undefined
  validate: (kind: ProposalKind, name: string, content: string) => WorkflowError[]
  lookup: () => TemplateLookup
}

/**
 * 一次调用里的提议工具。chatId、call 是这次调用的对话和调用 id（记进提议，网页和命令行按它找到提议来自哪句话）。
 * record 只写提议表。返回的处理函数不抛错：参数不对、检查不通过、超过上限都作为错误结果交给 agent。
 */
export const proposer = (o: {
  conventions: ConventionReader
  record: (p: Omit<ChatProposal, 'id' | 'at' | 'voided' | 'saved' | 'replacedBy'>, at: number) => ChatProposal
  redact: (s: string) => string
  chatId: string
  call: string
  now: () => number
  /** 这一轮是用户要求按一句话重提这条提议：同一个约定（kind 和 name 相同）的新提议记下它代替的是哪条。 */
  revises?: Pick<ChatProposal, 'id' | 'kind' | 'name'>
}) => {
  let count = 0
  return (args: unknown): ToolOutcome => {
    const fail = (text: string): ToolOutcome => ({ text: o.redact(text), isError: true })
    const parsed = input.safeParse(args ?? {})
    if (!parsed.success) return fail(`参数不对：${parsed.error.issues.map(i => `${i.path.join('.') || '(参数)'}：${i.message}`).join('；')}`)
    const p = parsed.data
    if (count >= MAX_PROPOSALS_PER_CALL) return fail(`这一轮已经记了 ${MAX_PROPOSALS_PER_CALL} 条提议，不能再提：请先请用户确认已有的提议`)
    // 约定以明文保存、人人可见：内容里有已知凭据值就不收。
    if (o.redact(p.content) !== p.content || o.redact(p.rationale) !== p.rationale) return fail('提议里有凭据值：约定以明文保存，不能放凭据')
    const errors = o.conventions.validate(p.kind, p.name, p.content)
    if (errors.length > 0) return fail(`${KIND_NAMES[p.kind]}「${p.name}」没有通过检查，改了再提：\n${errors.map(e => `- ${e.path}：${e.message}`).join('\n')}`)
    const current = o.conventions.current(p.kind, p.name)
    if (current?.content === p.content) return fail(`和${KIND_NAMES[p.kind]}「${p.name}」当前的第 ${current.version} 版完全一样，不需要提议`)
    count++
    const permissions = permissionsOf(p.kind, p.name, current?.content, p.content, o.conventions.lookup())
    const revises = o.revises !== undefined && o.revises.kind === p.kind && o.revises.name === p.name ? o.revises.id : undefined
    const row = o.record(
      {
        chatId: o.chatId,
        call: o.call,
        kind: p.kind,
        name: p.name,
        ...(current === undefined ? {} : { baseVersion: current.version }),
        content: p.content,
        rationale: p.rationale,
        permissions,
        ...(revises === undefined ? {} : { revises }),
      },
      o.now(),
    )
    const note = permissions.length === 0 ? '' : `\n这条提议涉及权限，用户确认时会单独看到：\n${permissions.map(x => `- ${x}`).join('\n')}`
    return {
      text: `提议 #${row.id} 已记下：${current === undefined ? '新建' : `修改（基于第 ${current.version} 版）`}${KIND_NAMES[p.kind]}「${p.name}」${revises === undefined ? '' : `，代替提议 #${revises}（这一轮做完后旧的那条不能再保存）`}。它还没有生效，要等用户确认后才会保存。${note}`,
      isError: false,
    }
  }
}

/**
 * 提议涉及的权限改动（中文说明），入库时算好，用户确认时醒目列出。
 * 修改已有约定：用改进提案的核对（src/improve/guard.ts 的 permissionChanges），同一套规则；它对模板不看技能，这里补上技能的增删。
 * 新建的约定没有可比的旧版本：整份权限都要人看，列出它的权限面（模板）或一句总的说明（工作流）。
 */
export const permissionsOf = (kind: ProposalKind, name: string, before: string | undefined, after: string, lookup: TemplateLookup): string[] => {
  // 对话 agent 自己的模板：它的权限不从模板读（平台定死），但执行器、模型和指令从这里来，改了会改变对话 agent 本身。
  const self = kind === 'template' && name === ASSISTANT_TEMPLATE ? ['改的是对话 agent 自己的模板：会改变它用的执行器、模型和它的指令'] : []
  return [...self, ...changesOf(kind, before, after, lookup)]
}

/**
 * 改进提案的核对写的是禁止的口气（「不能改…」）：这里提议不会被拦，只是列出来给人看，改成陈述的口气。
 */
export const describe = (s: string): string =>
  s
    .replace(/^不能改/, '改了')
    .replace(/^不能让/, '让')
    .replace(/^不能删掉(.*?)，也不能改/, '删掉或改了$1：')
    .replace(/^不能在/, '在')
    .replace(/必须和已有的某个角色完全相同$/, '和已有的角色都不同')
    .replace(/只能用已有权限的角色$/, '用了已有角色没有的权限')
    .replace(/；只能加人验收的卡点$/, '')
    .replace(/^当前版本无法解析，不能自动核对权限；请在团队约定页手动修改$/, '当前版本无法解析，平台没能逐项比较权限：保存前请逐项核对')

const changesOf = (kind: ProposalKind, before: string | undefined, after: string, lookup: TemplateLookup): string[] => {
  if (before === undefined) {
    if (kind === 'workflow') return ['新建的工作流：其中角色的执行器、模型、写入范围、工具和 MCP，检查命令、评审和交付的顺序、卡点，都要确认']
    const t = parseTemplate(after)
    if (!t.ok) return []
    const a = t.template
    return [
      `新建的 Agent 模板：${a.executor === undefined ? '' : `执行器 ${a.executor}，`}模型 ${a.model ?? '执行器默认'}，写入 ${a.write}${a.writePaths === undefined ? '' : `（${a.writePaths.join('、')}）`}，去掉的工具组 ${a.denyTools.join('、') || '无'}，技能 ${a.skills.join('、') || '无'}，MCP ${a.mcp.map(m => m.name).join('、') || '无'}`,
    ]
  }
  const out = permissionChanges(kind, before, after, lookup).map(describe)
  if (kind === 'template') {
    const a = parseTemplate(before)
    const b = parseTemplate(after)
    if (a.ok && b.ok && JSON.stringify([...a.template.skills].sort()) !== JSON.stringify([...b.template.skills].sort()))
      out.push(`模板的技能从 ${a.template.skills.join('、') || '无'} 改成 ${b.template.skills.join('、') || '无'}`)
  }
  return out
}
