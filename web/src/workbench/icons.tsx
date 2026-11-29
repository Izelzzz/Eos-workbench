import type { ComponentProps, ReactNode } from 'react'

// 工作台用的图标。画法和 ui/icons.tsx 一致（Lucide：24 格、颜色跟随文字、线宽 1.8）
const make = (children: ReactNode) =>
  function Icon(props: ComponentProps<'svg'>) {
    return (
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
        {children}
      </svg>
    )
  }

export const ArrowLeftIcon = make(
  <>
    <path d="m12 19-7-7 7-7" />
    <path d="M19 12H5" />
  </>,
)
/** 展开到完整页面 */
export const ExpandIcon = make(
  <>
    <path d="M15 3h6v6" />
    <path d="M9 21H3v-6" />
    <path d="M21 3l-7 7" />
    <path d="M3 21l7-7" />
  </>,
)
