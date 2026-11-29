import { useRef, useState, type ReactNode } from 'react'
import { Button, Field, FieldLabel, Textarea } from '../ui/index.ts'

/**
 * 卡片底部的两个决定：主操作（通过、批准）一下就做；另一个（打回、拒绝）要写理由，点了先展开输入框，再确认。
 * busy 时按钮不能点；onAct 返回后由调用方决定卡片淡出还是留下显示错误。
 */
export function Decision({
  id,
  primary,
  secondary,
  reasonLabel,
  busy,
  primaryDisabled = false,
  onPrimary,
  onSecondary,
  extra,
}: {
  id: string
  primary: { label: string; busy: string }
  secondary: { label: string; confirm: string; busy: string }
  reasonLabel: string
  busy: 'primary' | 'secondary' | undefined
  /** 主操作现在不能做（例如提案已过期）：按钮不能点，另一个还能做 */
  primaryDisabled?: boolean
  onPrimary: () => void
  onSecondary: (reason: string) => void
  extra?: ReactNode
}) {
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')
  // 收起输入框后焦点回到「打回」「拒绝」按钮，不掉到页面开头
  const opener = useRef<HTMLButtonElement>(null)
  const close = () => {
    setAsking(false)
    requestAnimationFrame(() => opener.current?.focus())
  }
  return (
    <div className="flex flex-col gap-3">
      {asking && (
        <Field>
          <FieldLabel htmlFor={`reason-${id}`}>{reasonLabel}</FieldLabel>
          <Textarea id={`reason-${id}`} aria-required="true" value={reason} onChange={e => setReason(e.target.value)} rows={3} autoFocus />
        </Field>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
        {extra}
        {asking ? (
          <>
            <Button variant="ghost" disabled={busy !== undefined} onClick={close}>
              取消
            </Button>
            <Button variant="destructive" disabled={busy !== undefined || reason.trim() === ''} onClick={() => onSecondary(reason.trim())}>
              {busy === 'secondary' ? secondary.busy : secondary.confirm}
            </Button>
          </>
        ) : (
          <>
            <Button ref={opener} variant="outline" disabled={busy !== undefined} onClick={() => setAsking(true)}>
              {secondary.label}
            </Button>
            <Button disabled={busy !== undefined || primaryDisabled} onClick={onPrimary}>
              {busy === 'primary' ? primary.busy : primary.label}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
