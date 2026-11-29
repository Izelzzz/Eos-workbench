import { useState } from 'react'
import type { WorkbenchItem } from '../api.ts'
import { answerQuestion, answerQuestions } from '../api.ts'
import { ago } from '../format.ts'
import { Alert, Button, Card, CardDescription, CardFooter, CardHeader, CardTitle, Field, FieldLabel, Option, OptionGroup, OptionOther, Textarea, type OptionAnswer } from '../ui/index.ts'
import { CardMeta } from './CardMeta.tsx'

type Question = Extract<WorkbenchItem, { kind: 'question' }>

type Part = { header?: string; text: string; options: { label: string; description?: string }[] }

/** 卡片上要回答的几个问题：agent 一次问的一组（items），或者只有一个问题（旧记录、对话循环的提问） */
export const partsOf = (q: Question['question']): Part[] =>
  q.items !== undefined && q.items.length > 0
    ? q.items.map(it => ({ ...(it.header === undefined ? {} : { header: it.header }), text: it.text, options: it.options ?? [] }))
    : [{ text: q.text, options: (q.options ?? []).map(label => ({ label })) }]

/** 一个问题的回答：选了选项时是选项的 label，写了「其他」或直接写的是那段文字 */
const valueOf = (a: OptionAnswer | string | undefined) => (typeof a === 'string' ? a : a?.kind === 'option' ? a.value : a?.kind === 'other' ? a.text : '').trim()

/**
 * 提问卡片：agent 或流程在等你回答。每个问题有选项时选一个或写「其他」，没有时直接写；
 * agent 一次问了几个问题时都回答了才能提交（分步的界面在下一步）。回答后由平台让任务接着跑
 */
export function QuestionCard({ item, onDone }: { item: Question; onDone: (notice?: string) => void }) {
  const q = item.question
  const parts = partsOf(q)
  const [answers, setAnswers] = useState<(OptionAnswer | string | undefined)[]>(parts.map(() => undefined))
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string>()
  const replies = answers.map(valueOf)
  const ready = replies.every(r => r !== '')
  const set = (i: number, a: OptionAnswer | string | undefined) => setAnswers(prev => prev.map((x, j) => (j === i ? a : x)))
  const send = async () => {
    setSending(true)
    setError(undefined)
    const r = parts.length > 1 ? await answerQuestions(item.taskId, q.id, replies) : await answerQuestion(item.taskId, q.id, replies[0]!)
    if (!r.ok) {
      setSending(false)
      return setError(r.error)
    }
    // 回答后平台自己让任务接着跑（和卡点的结论一样）。它起不来时（resumeNeeded）回答已经记下了：
    // 卡片照样淡出，提示留在区块顶上（卡片下一次刷新就没了，提示不能放在卡片里）
    if (r.resumeNeeded) return onDone(`已回答「${item.title || item.taskId}」，但没有程序接着跑这个任务：到任务页点「继续」。`)
    onDone()
  }
  const id = (i: number) => `q-${item.taskId}-${i}`
  return (
    <Card aria-labelledby={`q-${item.taskId}`}>
      <CardHeader>
        <CardMeta kind="提问" parts={[item.repo, item.node, ago(item.at)]} />
        <CardTitle level={3} tabIndex={-1} className="outline-hidden" id={`q-${item.taskId}`}>
          {item.title || item.taskId}
        </CardTitle>
        {parts.length > 1 && <CardDescription>一共 {parts.length} 个问题，都回答了再提交。</CardDescription>}
      </CardHeader>
      {parts.map((p, i) =>
        p.options.length > 0 ? (
          <OptionGroup
            key={i}
            legend={`${p.header === undefined ? '' : `${p.header}：`}${p.text}`}
            className="whitespace-pre-wrap wrap-anywhere"
            value={typeof answers[i] === 'string' ? undefined : (answers[i] as OptionAnswer | undefined)}
            onValueChange={a => set(i, a)}
          >
            {p.options.map(o => (
              <Option key={o.label} value={o.label} title={o.label} {...(o.description === undefined ? {} : { description: o.description })} />
            ))}
            <OptionOther placeholder="其他…" />
          </OptionGroup>
        ) : (
          <Field key={i}>
            <FieldLabel htmlFor={id(i)} className="whitespace-pre-wrap wrap-anywhere">
              {p.header === undefined ? '' : `${p.header}：`}
              {p.text}
            </FieldLabel>
            <Textarea id={id(i)} value={typeof answers[i] === 'string' ? (answers[i] as string) : ''} onChange={e => set(i, e.target.value)} rows={3} />
          </Field>
        ),
      )}
      {error !== undefined && (
        <Alert variant="destructive" role="alert">
          {error}
        </Alert>
      )}
      <CardFooter>
        <a
          href={`#/tasks/${item.taskId}`}
          className="mr-auto rounded-sm text-sm text-ink-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid"
        >
          看任务
        </a>
        <Button disabled={!ready || sending} onClick={() => void send()}>
          {sending ? '正在回答…' : '回答'}
        </Button>
      </CardFooter>
    </Card>
  )
}
