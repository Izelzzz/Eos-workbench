import { useState } from 'react'
import type { WorkbenchItem } from '../api.ts'
import { answerQuestion, answerQuestions } from '../api.ts'
import { ago } from '../format.ts'
import { Alert, Button, Card, CardDescription, CardFooter, CardHeader, CardTitle } from '../ui/index.ts'
import { CardMeta } from './CardMeta.tsx'
import { partsOf, QuestionFields, replyText, type Reply } from './QuestionFields.tsx'

type Question = Extract<WorkbenchItem, { kind: 'question' }>

/**
 * 提问卡片：agent 或流程在等你回答。每个问题有选项时选一个或写「其他」，没有时直接写；
 * agent 一次问了几个问题时都回答了才能提交（分步的界面在下一步）。回答后由平台让任务接着跑
 */
export function QuestionCard({ item, onDone }: { item: Question; onDone: (notice?: string) => void }) {
  const q = item.question
  const parts = partsOf(q)
  const [answers, setAnswers] = useState<Reply[]>(parts.map(() => undefined))
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string>()
  const replies = answers.map(replyText)
  const ready = replies.every(r => r !== '')
  const set = (i: number, a: Reply) => setAnswers(prev => prev.map((x, j) => (j === i ? a : x)))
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
  return (
    <Card aria-labelledby={`q-${item.taskId}`}>
      <CardHeader>
        <CardMeta kind="提问" parts={[item.repo, item.node, ago(item.at)]} />
        <CardTitle level={3} tabIndex={-1} className="outline-hidden" id={`q-${item.taskId}`}>
          {item.title || item.taskId}
        </CardTitle>
        {parts.length > 1 && <CardDescription>一共 {parts.length} 个问题，都回答了再提交。</CardDescription>}
      </CardHeader>
      <QuestionFields parts={parts} answers={answers} set={set} idPrefix={`q-${item.taskId}`} />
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
