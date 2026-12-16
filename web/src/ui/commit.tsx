import { useEffect, useState } from 'react'
import { cn } from './cn.ts'
import { CheckIcon, CopyIcon } from './icons.tsx'

/**
 * 一个提交：浅底的等宽标签里写「commit」和前 7 位 SHA（和 GitHub 一样），旁边的按钮复制完整的 SHA。
 * 复制成功后图标换成勾，1.5 秒后换回；浏览器不让写剪贴板时按钮提示复制不了
 */
export function Commit({ sha, className }: { sha: string; className?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  useEffect(() => {
    if (state === 'idle') return
    const t = setTimeout(() => setState('idle'), 1500)
    return () => clearTimeout(t)
  }, [state])
  const copy = () =>
    navigator.clipboard.writeText(sha).then(
      () => setState('copied'),
      () => setState('failed'),
    )
  const label = state === 'copied' ? '已复制完整的提交 SHA' : state === 'failed' ? '复制不了：浏览器不允许写剪贴板' : '复制完整的提交 SHA'
  return (
    <span data-slot="commit" className={cn('inline-flex items-center gap-1 align-middle', className)}>
      <span title={sha} className="inline-flex items-baseline gap-1.5 rounded-control bg-fill px-2 py-0.5 font-mono text-code">
        <span className="text-ink-3">commit</span>
        <span className="text-ink">{sha.slice(0, 7)}</span>
      </span>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={label}
        title={label}
        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-control border-0 bg-transparent p-0 text-ink-3 transition-colors duration-150 hover:bg-fill hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid motion-reduce:transition-none"
      >
        {state === 'copied' ? <CheckIcon width={14} height={14} /> : <CopyIcon width={14} height={14} />}
      </button>
    </span>
  )
}
