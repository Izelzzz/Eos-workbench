// 待回答的问题：选项按钮一键回答，也可以输入自己的回答。agent 一次问了几个问题时一步一个问题，最后在汇总上提交（QuestionSteps）。
import { useState } from 'react'
import type { TaskDetail } from './api.ts'
import { answerQuestion, answerQuestions } from './api.ts'
import { partsOf, replyText, type Reply } from './workbench/QuestionFields.tsx'
import { QuestionSteps } from './workbench/QuestionSteps.tsx'

type Props = { task: TaskDetail; onAnswered: (resumeNeeded: boolean) => void }

/** 换了问题时（key 是问题 id）重新开始，不留上一个问题写了一半的回答 */
export function Answer(props: Props) {
  const q = props.task.question!
  return (q.items?.length ?? 0) > 1 ? <GroupAnswer key={q.id} {...props} /> : <SingleAnswer key={q.id} {...props} />
}

function SingleAnswer(props: Props) {
  const q = props.task.question!
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const send = async (value: string) => {
    if (value.trim() === '') return setError('回答不能为空')
    setBusy(true)
    setError(undefined)
    try {
      const r = await answerQuestion(props.task.id, q.id, value)
      if (r.ok) {
        setText('')
        props.onAnswered(r.resumeNeeded)
      } else setError(r.error)
    } catch (e) {
      setError(`提交失败：${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="question"
      aria-label="回答提问"
      onSubmit={e => {
        e.preventDefault()
        void send(text)
      }}
    >
      <div className="question-head">
        <b>{q.source === 'agent' ? 'agent 在等你回答' : '对话循环需要你的指示'}</b>
        <span className="muted">（{q.id}）</span>
      </div>
      <p className="question-text">{q.text}</p>
      {q.options && q.options.length > 0 && (
        <div className="options">
          {q.options.map(o => (
            <button key={o} type="button" disabled={busy} onClick={() => void send(o)}>
              {o}
            </button>
          ))}
        </div>
      )}
      <div className="free">
        <textarea
          value={text}
          disabled={busy}
          rows={2}
          placeholder={q.options ? '或者输入你自己的回答…' : '输入你的回答…'}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send(text)
          }}
        />
        <button type="submit" className="primary" disabled={busy}>
          {busy ? '提交中…' : '回答'}
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  )
}

/** 一组提问：一步一个问题，最后在汇总上提交。和工作台的提问卡片是同一个组件（QuestionSteps） */
function GroupAnswer(props: Props) {
  const q = props.task.question!
  const parts = partsOf(q)
  const [answers, setAnswers] = useState<Reply[]>(parts.map(() => undefined))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const set = (i: number, a: Reply) => setAnswers(prev => prev.map((x, j) => (j === i ? a : x)))
  const send = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const r = await answerQuestions(props.task.id, q.id, answers.map(replyText))
      if (r.ok) props.onAnswered(r.resumeNeeded)
      else setError(r.error)
    } catch (e) {
      setError(`提交失败：${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="question" aria-label="回答提问">
      <div className="question-head">
        <b>agent 在等你回答 {parts.length} 个问题</b>
        <span className="muted">（{q.id}）</span>
      </div>
      <div className="question-fields">
        <QuestionSteps
          parts={parts}
          answers={answers}
          set={set}
          idPrefix={`answer-${q.id}`}
          sending={busy}
          onSubmit={() => void send()}
          onStep={() => setError(undefined)}
          footer={buttons => (
            <>
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              <div className="question-actions">{buttons}</div>
            </>
          )}
        />
      </div>
    </section>
  )
}
