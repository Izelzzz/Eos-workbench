// trace 的类型：执行器把 agent 运行时的事件归一化成 TraceEvent，trace/build.ts 把它们整理成 Span 树给 Web 展示。
import type { Purpose, Usage } from '../engine/types.ts'

export type ToolCall = { id: string; name: string; args: string }

/** 一次 agent 调用期间发生的事，时间 t 是毫秒时间戳。step 是 agent 内部的第几次模型请求。 */
export type TraceEvent =
  /**
   * call 记下这次调用属于哪个节点、角色和用途：调用被中止后不在任务状态里了，trace 仍能把它放回原处。
   * session 是在谁的会话里说话；executor、model 是这次调用实际交给的执行器和模型（发出之前定下）：
   * 回复之前平台崩溃、续跑时按它找回，不按续跑时的设置。之前的任务没有这几项。
   */
  | { kind: 'call_start'; t: number; call?: { node: string; role: string; purpose: Purpose; prompt: string; session?: string }; executor?: string; model?: string }
  | { kind: 'step_start'; t: number; step: number }
  | { kind: 'model'; t: number; step: number; model?: string; usage: Usage; reasoning: string; text: string; toolCalls: ToolCall[] }
  | { kind: 'tool_start'; t: number; step: number; id: string; name: string; args: string }
  | { kind: 'tool_end'; t: number; id: string; output: string; isError: boolean }
  | { kind: 'step_end'; t: number; step: number }

export type SpanKind = 'task' | 'node' | 'call' | 'check' | 'model' | 'tool' | 'question' | 'answer' | 'note'
export type SpanStatus = 'ok' | 'error' | 'running' | 'waiting' | 'pending'

export type Span = {
  id: string
  kind: SpanKind
  name: string
  start: number
  /** 没有结束时间表示还在进行。 */
  end?: number
  status: SpanStatus
  model?: string
  /** 调用的 span 才有：跑这次调用的执行器（注册表里的名字）。还没结束、角色又没写执行器的调用没有 */
  executor?: string
  usage?: Usage
  input?: string
  output?: string
  reasoning?: string
  /** 右侧详情里展示的键值对。 */
  meta: Record<string, string>
  children: Span[]
}
