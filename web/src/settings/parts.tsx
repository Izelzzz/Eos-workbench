// 设置页各页签共用的小块：细线分开的行、行首的名字、最后一行的「添加」、只写不读的密钥对话框
import { useState, type ComponentProps, type ReactNode } from 'react'
import {
  Button,
  cn,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  Input,
  PlusIcon,
} from '../ui/index.ts'

/** 一个页签里的内容：细线分开的行；最后一行可以放「添加」 */
export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col border-b border-line">
      {children}
      {action !== undefined && <div className="border-t border-line py-2">{action}</div>}
    </section>
  )
}

export function Row({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line py-3.5', className)} {...props} />
}

/** 一行的左边：名字和一行灰色的补充 */
export function Lead({ name, sub, badge }: { name: string; sub?: ReactNode; badge?: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-1 basis-48 flex-col">
      <span className="flex min-w-0 items-center gap-2 font-medium text-ink">
        <span className="truncate">{name}</span>
        {badge}
      </span>
      {sub !== undefined && <span className="truncate text-sm text-ink-3">{sub}</span>}
    </span>
  )
}

export function AddButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" className="-ml-2.5" onClick={onClick}>
      <PlusIcon />
      {children}
    </Button>
  )
}

/** 填写或更换一个密钥的对话框：值只写不读。onSave 返回错误时留在对话框里显示 */
export function SecretDialog({
  title,
  label,
  note,
  open,
  onClose,
  onSave,
}: {
  title: string
  label: string
  note?: string
  open: boolean
  onClose: () => void
  onSave: (value: string) => Promise<string | undefined>
}) {
  const [value, setValue] = useState('')
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  const close = () => {
    setValue('')
    setError(undefined)
    onClose()
  }
  return (
    <Dialog open={open} onOpenChange={o => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>保存后不再显示，只能更换或删除。</DialogDescription>
        </DialogHeader>
        <Field {...(error === undefined ? {} : { 'data-invalid': true })}>
          <FieldLabel htmlFor="secret">{label}</FieldLabel>
          <Input id="secret" type="password" autoComplete="off" spellCheck={false} value={value} aria-invalid={error !== undefined} onChange={e => setValue(e.target.value)} />
          {note !== undefined && <FieldDescription>{note}</FieldDescription>}
          {error !== undefined && <FieldError>{error}</FieldError>}
        </Field>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
          <Button
            disabled={value.trim() === '' || saving}
            onClick={() => {
              setSaving(true)
              void onSave(value).then(err => {
                setSaving(false)
                if (err === undefined) close()
                else setError(err)
              })
            }}
          >
            {saving ? '正在保存…' : '保存'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** 相对时间：几分钟前、几小时前、几天前 */
export const ago = (t: number, now: number = Date.now()): string => {
  const m = Math.max(0, Math.round((now - t) / 60_000))
  if (m < 1) return '刚刚'
  if (m < 60) return `${m} 分钟前`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} 小时前`
  const d = Math.round(h / 24)
  return d < 30 ? `${d} 天前` : new Date(t).toLocaleDateString('zh-CN')
}
