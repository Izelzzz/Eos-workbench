import { useState } from 'react'
import type { WorkbenchItem } from '../api.ts'
import { answerQuestion, taskAction } from '../api.ts'
import { ago } from '../format.ts'
import { Alert, Button, Card, CardDescription, CardFooter, CardHeader, CardTitle, Field, FieldLabel, Option, OptionGroup, OptionOther, Textarea, type OptionAnswer } from '../ui/index.ts'
import { CardMeta } from './CardMeta.tsx'

type Question = Extract<WorkbenchItem, { kind: 'question' }>

/** 提问卡片：agent 或流程在等你回答。有选项时选一个或写「其他」，没有时直接写；回答后任务没有程序在跑就让它接着跑 */
export function QuestionCard({ item, onDone }: { item: Question; onDone: (notice?: string) => void }) {
  const q = item.question
  const options = q.options ?? []
  const [answer, setAnswer] = useState<OptionAnswer>()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string>()
  const reply = (options.length > 0 ? (answer?.kind === 'option' ? answer.value : answer?.kind === 'other' ? answer.text : '') : text).trim()
  const send = async () => {
    setSending(true)
    setError(undefined)
    const r = await answerQuestion(item.taskId, q.id, reply)
    if (!r.ok) {
      setSending(false)
      return setError(r.error)
    }
    // 没有程序在跑这个任务（例如平台重启过）：让它接着跑（用户定的：工作台上处理完就走）
    // 接不上时回答已经记下了：卡片照样淡出，提示留在区块顶上（卡片下一次刷新就没了，提示不能放在卡片里）
    if (r.resumeNeeded) {
      const resumed = await taskAction(item.taskId, 'resume')
      if (!resumed.ok) return onDone(`已回答「${item.title || item.taskId}」，但任务没能接着跑：${resumed.error}。到任务页点「继续」。`)
    }
    onDone()
  }
  return (
    <Card aria-labelledby={`q-${item.taskId}`}>
      <CardHeader>
        <CardMeta kind="提问" parts={[item.repo, item.node, ago(item.at)]} />
        <CardTitle level={3} id={`q-${item.taskId}`}>
          {item.title || item.taskId}
        </CardTitle>
        {options.length > 0 && <CardDescription className="whitespace-pre-wrap wrap-anywhere">{q.text}</CardDescription>}
      </CardHeader>
      {options.length > 0 ? (
        <OptionGroup legend="你的回答" className="[&>legend]:sr-only" value={answer} onValueChange={setAnswer}>
          {options.map(o => (
            <Option key={o} value={o} title={o} />
          ))}
          <OptionOther placeholder="其他…" />
        </OptionGroup>
      ) : (
        <Field>
          <FieldLabel htmlFor={`answer-${item.taskId}`} className="whitespace-pre-wrap wrap-anywhere">
            {q.text}
          </FieldLabel>
          <Textarea id={`answer-${item.taskId}`} value={text} onChange={e => setText(e.target.value)} rows={3} />
        </Field>
      )}
      {error !== undefined && (
        <Alert variant="destructive" role="alert">
          {error}
        </Alert>
      )}
      <CardFooter>
        <a href={`#/tasks/${item.taskId}`} className="mr-auto text-sm text-ink-2">
          看任务
        </a>
        <Button disabled={reply === '' || sending} onClick={() => void send()}>
          {sending ? '正在回答…' : '回答'}
        </Button>
      </CardFooter>
    </Card>
  )
}
