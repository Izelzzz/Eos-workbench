import { useState } from 'react'
import { ArrowUpIcon, Button, Textarea } from '../ui/index.ts'

/**
 * 输入框：固定在对话底部，发送前后位置不变。Ctrl/⌘+回车发送。
 * 发出去之后清空；没发成（onSend 返回 false）时留着原话，可以再发
 */
export function Composer({ busy, onSend }: { busy: boolean; onSend: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState('')
  const send = async () => {
    const said = text.trim()
    if (said === '' || busy) return
    if (await onSend(said)) setText(prev => (prev.trim() === said ? '' : prev))
  }
  return (
    <div className="mx-4 mb-4 flex flex-none flex-col gap-1 rounded-input border border-line bg-surface p-3 focus-within:border-ink-3">
      <label htmlFor="chat-say" className="sr-only">
        对代理人说
      </label>
      <Textarea
        id="chat-say"
        rows={2}
        placeholder="提需求、问进展、改工作流"
        value={text}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send()
        }}
        className="min-h-11 resize-none border-0 bg-transparent px-1 py-0 shadow-none focus-visible:outline-none"
      />
      <div className="flex items-center justify-end gap-2">
        <Button size="icon" aria-label={busy ? '正在回复' : '发送'} disabled={busy || text.trim() === ''} onClick={() => void send()} className="rounded-full">
          <ArrowUpIcon />
        </Button>
      </div>
    </div>
  )
}
