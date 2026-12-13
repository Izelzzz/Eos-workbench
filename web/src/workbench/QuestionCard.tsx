import { useState, type ReactNode } from 'react'
import type { WorkbenchItem } from '../api.ts'
import { answerQuestion, answerQuestions } from '../api.ts'
import { ago } from '../format.ts'
import { Alert, Button, Card, CardFooter, CardHeader, CardTitle } from '../ui/index.ts'
import { CardMeta } from './CardMeta.tsx'
import { partsOf, QuestionFields, replyText, type Reply } from './QuestionFields.tsx'
import { QuestionSteps } from './QuestionSteps.tsx'

type Question = Extract<WorkbenchItem, { kind: 'question' }>

/**
 * 提问卡片：agent 或流程在等你回答。每个问题有选项时选一个或写「其他」，没有时直接写；
 * agent 一次问了几个问题时一步一个问题，最后在汇总上提交（QuestionSteps）。回答后由平台让任务接着跑。
 * place：卡片放在哪。放在任务详情页上（task）时没有「看任务」（就在这个任务里），处理完的提示也按那一页写
 */
export function QuestionCard({ item, onDone, place = 'workbench' }: { item: Question; onDone: (notice?: string) => void; place?: 'workbench' | 'task' }) {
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
    let r: Awaited<ReturnType<typeof answerQuestion>>
    try {
      r = parts.length > 1 ? await answerQuestions(item.taskId, q.id, replies) : await answerQuestion(item.taskId, q.id, replies[0]!)
    } catch (e) {
      // 请求没发出去（网络断了、服务停了）：按钮恢复，可以再点
      setSending(false)
      return setError(`提交失败：${(e as Error).message}`)
    }
    if (!r.ok) {
      setSending(false)
      return setError(r.error)
    }
    // 回答后平台自己让任务接着跑（和卡点的结论一样）。它起不来时（resumeNeeded）回答已经记下了：
    // 卡片照样淡出，提示留在区块顶上（卡片下一次刷新就没了，提示不能放在卡片里）
    if (place === 'task') return onDone(r.resumeNeeded ? '已回答，但平台没能让任务接着跑：重启 Web 服务后会自动接着跑。' : '已回答，任务继续。')
    if (r.resumeNeeded) return onDone(`已回答「${item.title || item.taskId}」，但平台没能让任务接着跑：重启 Web 服务后会自动接着跑。`)
    onDone()
  }
  // 错误提示放在按钮上面；底部左边是「看任务」，右边是这一步的按钮
  const footer = (buttons: ReactNode) => (
    <>
      {error !== undefined && (
        <Alert variant="destructive" role="alert">
          {error}
        </Alert>
      )}
      <CardFooter>
        {place === 'workbench' ? (
          <a
            href={`#/tasks/${item.taskId}`}
            className="mr-auto rounded-sm text-sm text-ink-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid"
          >
            看任务
          </a>
        ) : (
          <span className="mr-auto" />
        )}
        {buttons}
      </CardFooter>
    </>
  )
  return (
    <Card aria-labelledby={`q-${item.taskId}`}>
      <CardHeader>
        <CardMeta kind="提问" parts={[item.repo, item.node, ago(item.at)]} />
        <CardTitle level={3} tabIndex={-1} className="outline-hidden" id={`q-${item.taskId}`}>
          {item.title || item.taskId}
        </CardTitle>
      </CardHeader>
      {parts.length > 1 ? (
        <QuestionSteps
          parts={parts}
          answers={answers}
          set={set}
          idPrefix={`q-${item.taskId}`}
          sending={sending}
          onSubmit={() => void send()}
          onStep={() => setError(undefined)}
          footer={buttons => footer(buttons)}
        />
      ) : (
        <>
          <QuestionFields parts={parts} answers={answers} set={set} idPrefix={`q-${item.taskId}`} />
          {footer(
            <Button disabled={!ready || sending} onClick={() => void send()}>
              {sending ? '正在回答…' : '回答'}
            </Button>,
          )}
        </>
      )}
    </Card>
  )
}
