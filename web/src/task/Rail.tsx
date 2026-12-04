import type { ReactNode } from 'react'
import type { ConventionKind, TaskDetail } from '../api.ts'
import { conventionHref } from '../Conventions.tsx'
import { InfoList, InfoRow } from '../ui/index.ts'
import { decisionsOf } from './model.ts'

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

/** 右栏平时的样子：需求、基本信息、你做过的决定 */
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
          <h2 className="m-0 text-sm font-medium text-ink-2">你做过的决定</h2>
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
