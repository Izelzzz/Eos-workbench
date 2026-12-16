// 设置页各页签共用的小块：细线分开的行、行首的名字、最后一行的「添加」、只写不读的密钥对话框、存的时间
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
  PlusIcon,
  SecretInput,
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
          <SecretInput id="secret" value={value} aria-invalid={error !== undefined} onChange={e => setValue(e.target.value)} />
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

/** 年月日和时分（本地时间）：2026-12-16 14:32 */
export const dateTime = (t: number): string => {
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 凭据什么时候存的：没改过写「添加于」，改过写「修改于」最后一次的时间 */
export const stamp = (createdAt: number, updatedAt: number): string => `${updatedAt > createdAt ? '修改于' : '添加于'} ${dateTime(updatedAt)}`
