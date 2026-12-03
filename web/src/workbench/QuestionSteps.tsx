import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, InfoList, InfoRow, Steps } from '../ui/index.ts'
import { QuestionFields, replyText, type Part, type Reply } from './QuestionFields.tsx'
import { primaryLabel, stepIndex, stepLabel, stepsOf } from './steps.ts'

/**
 * agent 一次问了几个问题：一步一个问题，最后一步汇总，在汇总上提交。不预选任何选项。
 * 当前这个问题回答了才能「继续」；步骤条上可以跳到任何一步（包括汇总，没回答的在汇总里写明）。
 * 按钮交给调用方摆（卡片的底部、任务页的表单底部）：footer 收到「上一步」和主按钮
 */
export function QuestionSteps({
  parts,
  answers,
  set,
  idPrefix,
  sending,
  onSubmit,
  footer,
  onStep,
}: {
  parts: Part[]
  answers: Reply[]
  set: (i: number, a: Reply) => void
  idPrefix: string
  sending: boolean
  onSubmit: () => void
  footer: (buttons: ReactNode) => ReactNode
  /** 换了一步：调用方借此清掉上一次提交留下的错误 */
  onStep?: () => void
}) {
  const [at, setAt] = useState(0)
  const body = useRef<HTMLDivElement>(null)
  // 换了一步之后把焦点放到这一步的内容上，读屏软件从问题开始读；第一次显示时不抢焦点
  const moved = useRef(false)
  useEffect(() => {
    if (moved.current) body.current?.focus()
  }, [at])
  const go = (i: number) => {
    // 正在提交时不换步：提交的是汇总上看到的回答，错误也要显示在汇总上
    if (sending) return
    moved.current = true
    setAt(i)
    onStep?.()
  }
  const n = parts.length
  const replies = answers.map(replyText)
  const ready = replies.every(r => r !== '')
  const current = at < n ? replies[at] !== '' : ready
  const primary = () => (at < n ? go(at + 1) : onSubmit())
  // 用 form：在「其他」里按回车等于点这一步的主按钮（继续、看汇总、回答）；主按钮不能点时回车不起作用
  return (
    <form
      className="contents"
      aria-label="回答"
      onSubmit={e => {
        e.preventDefault()
        if (current && !sending) primary()
      }}
    >
      <Steps aria-label="回答的步骤" steps={stepsOf(parts, replies, at)} onSelect={k => go(stepIndex(k, n))} />
      <div
        ref={body}
        tabIndex={-1}
        className="flex flex-col gap-4 rounded-sm outline-hidden focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink focus-visible:outline-solid"
      >
        {at < n ? (
          <QuestionFields key={at} parts={[parts[at]!]} answers={[answers[at]]} set={(_, a) => set(at, a)} idPrefix={`${idPrefix}-${at}`} disabled={sending} />
        ) : (
          <InfoList aria-label="汇总">
            {parts.map((p, i) => (
              <InfoRow key={i} label={stepLabel(p, i)} labelClassName="w-24 max-sm:w-16">
                {replies[i] !== '' ? <span className="whitespace-pre-wrap">{replies[i]}</span> : <span className="text-ink-3">还没回答</span>}
              </InfoRow>
            ))}
          </InfoList>
        )}
      </div>
      {footer(
        <>
          {at > 0 && (
            <Button type="button" variant="ghost" disabled={sending} onClick={() => go(at - 1)}>
              上一步
            </Button>
          )}
          <Button type="submit" disabled={!current || sending}>
            {at === n && sending ? '正在回答…' : primaryLabel(at, n)}
          </Button>
        </>,
      )}
    </form>
  )
}
