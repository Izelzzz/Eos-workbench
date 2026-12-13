import type { ReactNode } from 'react'
import type { ConventionKind, Span, TaskDetail } from '../api.ts'
import { conventionHref } from '../Conventions.tsx'
import { Badge, Button, InfoList, InfoRow, XIcon } from '../ui/index.ts'
import { decisionsOf, span as spanText } from './model.ts'

const link = 'rounded-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid'

const versions = (kind: ConventionKind, items: { name: string; version: number }[] | undefined): ReactNode =>
  items === undefined || items.length === 0
    ? undefined
    : items.map((x, i) => (
        <span key={x.name}>
          {i > 0 && '、'}
          <a className={link} href={conventionHref(kind, x.name)}>
            {x.name} 第 {x.version} 版
          </a>
        </span>
      ))

const clock = (t: number) => new Date(t).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

/** 右栏平时的样子：需求、基本信息、决策记录 */
export function Facts({ task }: { task: TaskDetail }) {
  const c = task.conventions
  const rows: [string, ReactNode][] = [
    [
      '仓库',
      task.remote === undefined ? (
        <code className="font-mono text-code">{task.repo}</code>
      ) : (
        <a className={link} href={task.remote.webUrl} target="_blank" rel="noreferrer">
          {task.remote.host}/{task.remote.owner}/{task.remote.name}
        </a>
      ),
    ],
    ['分支', <code className="font-mono text-code">{task.branch}</code>],
    ['基线', <code className="font-mono text-code">{task.baseSha.slice(0, 12)}</code>],
    [
      '工作流',
      c?.workflow.version === undefined ? (
        task.workflow
      ) : (
        <a className={link} href={conventionHref('workflow', task.workflow)}>
          {task.workflow} 第 {c.workflow.version} 版
        </a>
      ),
    ],
    ['约定', versions('doc', c?.docs)],
    ['模板', versions('template', c?.templates)],
    ['技能', versions('skill', c?.skills)],
    [
      '链接',
      task.links.length === 0
        ? undefined
        : task.links.map((l, i) => (
            <span key={l.url}>
              {i > 0 && '、'}
              <a className={link} href={l.url} target="_blank" rel="noreferrer">
                {l.label}
              </a>
            </span>
          )),
    ],
  ]
  const decisions = decisionsOf(task)
  return (
    <>
      <section className="flex flex-col gap-2">
        <h2 className="m-0 text-sm font-medium text-ink-2">需求</h2>
        <p className="m-0 whitespace-pre-wrap wrap-anywhere">{task.request}</p>
      </section>
      <InfoList>
        {rows
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => (
            <InfoRow key={k} label={k}>
              {v}
            </InfoRow>
          ))}
      </InfoList>
      {decisions.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="m-0 text-sm font-medium text-ink-2">决策记录</h2>
          {decisions.map((d, i) => (
            <div key={i} className="flex min-w-0 flex-col">
              <span className="text-xs text-ink-3">
                {d.node} · {clock(d.at)}
              </span>
              {d.ask !== '' && <span className="whitespace-pre-wrap text-ink-2 wrap-anywhere">{d.ask}</span>}
              <span className="font-medium whitespace-pre-wrap wrap-anywhere">{d.answer}</span>
              {d.note !== undefined && <span className="text-sm text-ink-3 wrap-anywhere">{d.note}</span>}
            </div>
          ))}
        </section>
      )}
    </>
  )
}

const STEP_KIND: Partial<Record<Span['kind'], string>> = { model: '模型', tool: '工具', check: '检查', question: '提问', answer: '回答', call: '调用' }

/** 右栏：选中过程里的一步时，是这一步的输入、思考、输出，以及它的说明（模型、耗时、请求了哪些工具……） */
export function StepDetail({ step, onClose }: { step: Span; onClose: () => void }) {
  const part = (label: string, text: string | undefined) =>
    text !== undefined &&
    text.trim() !== '' && (
      <section className="flex min-w-0 flex-col gap-1.5">
        <h3 className="m-0 text-sm font-medium text-ink-2">{label}</h3>
        <pre className="m-0 max-h-120 overflow-auto rounded-box bg-fill p-3 font-mono text-code whitespace-pre-wrap text-ink wrap-anywhere">{text}</pre>
      </section>
    )
  const facts = Object.entries({ ...(step.model === undefined ? {} : { 模型: step.model }), ...step.meta })
  const tokens = step.usage === undefined ? 0 : step.usage.input + step.usage.output
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <header className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <Badge variant="neutral" className="self-start">
            {STEP_KIND[step.kind] ?? step.kind}
          </Badge>
          <h2 className="m-0 text-md font-semibold wrap-anywhere">{step.name}</h2>
          <span className="text-sm text-ink-3 tabular-nums">
            {step.end !== undefined && step.end > step.start ? spanText(step.end - step.start) : ''}
            {tokens > 0 && ` · ${tokens.toLocaleString('en-US')} token`}
          </span>
        </div>
        <Button variant="ghost" size="icon" aria-label="关闭这一步的详情" onClick={onClose}>
          <XIcon />
        </Button>
      </header>
      {facts.length > 0 && (
        <InfoList>
          {facts.map(([k, v]) => (
            <InfoRow key={k} label={k} labelClassName="w-20">
              {v}
            </InfoRow>
          ))}
        </InfoList>
      )}
      {part('输入', step.input)}
      {part('思考', step.reasoning)}
      {part('输出', step.output)}
    </div>
  )
}
