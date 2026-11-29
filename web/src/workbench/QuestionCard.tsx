import { useState } from 'react'
import type { WorkbenchItem } from '../api.ts'
import { answerQuestion } from '../api.ts'
import { ago } from '../format.ts'
import { Alert, Button, Card, CardDescription, CardFooter, CardHeader, CardTitle, Field, FieldLabel, Option, OptionGroup, OptionOther, Textarea, type OptionAnswer } from '../ui/index.ts'
import { CardMeta } from './CardMeta.tsx'

type Question = Extract<WorkbenchItem, { kind: 'question' }>

/** 提问卡片：agent 或流程在等你回答。有选项时选一个或写「其他」，没有时直接写。回答后由平台让任务接着跑 */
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
    // 回答后平台自己让任务接着跑（和卡点的结论一样）。它起不来时（resumeNeeded）回答已经记下了：
    // 卡片照样淡出，提示留在区块顶上（卡片下一次刷新就没了，提示不能放在卡片里）
    if (r.resumeNeeded) return onDone(`已回答「${item.title || item.taskId}」，但没有程序接着跑这个任务：到任务页点「继续」。`)
    onDone()
  }
  return (
    <Card aria-labelledby={`q-${item.taskId}`}>
      <CardHeader>
        <CardMeta kind="提问" parts={[item.repo, item.node, ago(item.at)]} />
        <CardTitle level={3} tabIndex={-1} className="outline-hidden" id={`q-${item.taskId}`}>
          {item.title || item.taskId}
        </CardTitle>
        {options.length > 0 && (
          <CardDescription id={`qt-${item.taskId}`} className="whitespace-pre-wrap wrap-anywhere">
            {q.text}
          </CardDescription>
        )}
      </CardHeader>
      {options.length > 0 ? (
        <OptionGroup legend="你的回答" aria-describedby={`qt-${item.taskId}`} className="[&>legend]:sr-only" value={answer} onValueChange={setAnswer}>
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
        <a
          href={`#/tasks/${item.taskId}`}
          className="mr-auto rounded-sm text-sm text-ink-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid"
        >
          看任务
        </a>
        <Button disabled={reply === '' || sending} onClick={() => void send()}>
          {sending ? '正在回答…' : '回答'}
        </Button>
      </CardFooter>
    </Card>
  )
}
