// 待回答的问题：选项按钮一键回答，也可以输入自己的回答。agent 一次问了几个问题时，每个问题选一个或写一句，再一起提交。
import { useState } from 'react'
import type { TaskDetail } from './api.ts'
import { answerQuestion, answerQuestions } from './api.ts'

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

/** 一组提问：每个问题一块（标签、问题、选项按钮、自己写），都有回答了才能提交 */
function GroupAnswer(props: Props) {
  const q = props.task.question!
  const items = q.items!
  const [answers, setAnswers] = useState<string[]>(items.map(() => ''))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const set = (i: number, v: string) => setAnswers(prev => prev.map((a, j) => (j === i ? v : a)))
  const ready = answers.every(a => a.trim() !== '')
  const send = async () => {
    if (!ready) return setError('每个问题都要回答')
    setBusy(true)
    setError(undefined)
    try {
      const r = await answerQuestions(props.task.id, q.id, answers)
      if (r.ok) props.onAnswered(r.resumeNeeded)
      else setError(r.error)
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
        void send()
      }}
    >
      <div className="question-head">
        <b>agent 在等你回答 {items.length} 个问题</b>
        <span className="muted">（{q.id}）</span>
      </div>
      {items.map((it, i) => (
        <fieldset key={i} className="question-item">
          <legend className="question-text">
            {i + 1}. {it.header !== undefined && <b>{it.header}：</b>}
            {it.text}
          </legend>
          {it.options && it.options.length > 0 && (
            <div className="options">
              {it.options.map(o => (
                <button
                  key={o.label}
                  type="button"
                  disabled={busy}
                  aria-pressed={answers[i] === o.label}
                  className={answers[i] === o.label ? 'active' : ''}
                  title={o.description}
                  onClick={() => set(i, o.label)}
                >
                  {o.label}
                </button>
              ))}
            </div>
          )}
          <textarea
            aria-label={`第 ${i + 1} 个问题的回答`}
            value={it.options?.some(o => o.label === answers[i]) ? '' : answers[i]}
            disabled={busy}
            rows={1}
            placeholder={it.options ? '或者输入你自己的回答…' : '输入你的回答…'}
            onChange={e => set(i, e.target.value)}
          />
        </fieldset>
      ))}
      <div className="free">
        <button type="submit" className="primary" disabled={busy || !ready}>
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
