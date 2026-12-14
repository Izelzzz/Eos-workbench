// 展开、收起一块内容的整行按钮（设置页的执行器一行）：左边是内容，右边是箭头，展开时箭头转向下。
// 里面只放行内元素（span）：按钮里不能有 div。展开的内容用 index.css 的 collapsible 包起来
import type { ComponentProps } from 'react'
import { cn } from './cn.ts'
import { ChevronRightIcon } from './icons.tsx'

export function DisclosureButton({ open, className, children, ...props }: Omit<ComponentProps<'button'>, 'type'> & { open: boolean }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      className={cn(
        'flex w-full cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 border-0 bg-transparent px-0 py-3.5 text-left font-sans text-base leading-body text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid',
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon className={cn('ml-auto flex-none text-ink-3 transition-transform duration-200 motion-reduce:transition-none', open && 'rotate-90')} />
    </button>
  )
}
