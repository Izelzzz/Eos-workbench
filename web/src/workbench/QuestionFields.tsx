import { Field, FieldLabel, Option, OptionGroup, OptionOther, Textarea, type OptionAnswer } from '../ui/index.ts'

/** 要回答的一个问题 */
export type Part = { header?: string; text: string; options: { label: string; description?: string }[] }

/** 一个问题的回答：有选项时是选项或「其他」（OptionAnswer），没有选项时是写的字；还没回答是 undefined */
export type Reply = OptionAnswer | string | undefined

/** 要回答的几个问题：agent 一次问的一组（items），或者只有一个问题（旧记录、对话循环的提问） */
export const partsOf = (q: { text: string; options?: string[]; items?: { header?: string; text: string; options?: Part['options'] }[] }): Part[] =>
  q.items !== undefined && q.items.length > 0
    ? q.items.map(it => ({ ...(it.header === undefined ? {} : { header: it.header }), text: it.text, options: it.options ?? [] }))
    : [{ text: q.text, options: (q.options ?? []).map(label => ({ label })) }]

/** 交给平台的回答文字：选了选项时是选项的 label，写了「其他」或直接写的是那段文字（去掉首尾空白） */
export const replyText = (a: Reply) => (typeof a === 'string' ? a : a?.kind === 'option' ? a.value : a?.kind === 'other' ? a.text : '').trim()

/**
 * 几个问题的输入：有选项的选一个或写「其他」，没有选项的直接写。工作台的提问卡片和任务页共用。
 * 几个问题时标题前加序号
 */
export function QuestionFields({ parts, answers, set, idPrefix, disabled }: { parts: Part[]; answers: Reply[]; set: (i: number, a: Reply) => void; idPrefix: string; disabled?: boolean }) {
  return parts.map((p, i) => {
    const label = `${parts.length > 1 ? `${i + 1}. ` : ''}${p.header === undefined ? '' : `${p.header}：`}${p.text}`
    return p.options.length > 0 ? (
      <OptionGroup
        key={i}
        legend={label}
        className="whitespace-pre-wrap wrap-anywhere"
        disabled={disabled}
        value={typeof answers[i] === 'string' ? undefined : (answers[i] as OptionAnswer | undefined)}
        onValueChange={a => set(i, a)}
      >
        {p.options.map((o, j) => (
          <Option key={j} value={o.label} title={o.label} {...(o.description === undefined ? {} : { description: o.description })} />
        ))}
        <OptionOther placeholder="其他…" />
      </OptionGroup>
    ) : (
      <Field key={i}>
        <FieldLabel htmlFor={`${idPrefix}-${i}`} className="whitespace-pre-wrap wrap-anywhere">
          {label}
        </FieldLabel>
        <Textarea id={`${idPrefix}-${i}`} disabled={disabled} value={typeof answers[i] === 'string' ? (answers[i] as string) : ''} onChange={e => set(i, e.target.value)} rows={3} />
      </Field>
    )
  })
}
