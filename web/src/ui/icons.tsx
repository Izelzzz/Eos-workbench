import type { ComponentProps } from 'react'

// 组件用的几个图标。画法和 Lucide 一致（24 格、颜色跟随文字；设计稿的线宽是 1.8px），不另装图标库
const Icon = ({ children, ...props }: ComponentProps<'svg'>) => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
    {children}
  </svg>
)

export const XIcon = (props: ComponentProps<'svg'>) => (
  <Icon {...props}>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </Icon>
)

export const ChevronDownIcon = (props: ComponentProps<'svg'>) => (
  <Icon {...props}>
    <path d="m6 9 6 6 6-6" />
  </Icon>
)

export const ChevronUpIcon = (props: ComponentProps<'svg'>) => (
  <Icon {...props}>
    <path d="m18 15-6-6-6 6" />
  </Icon>
)

export const ChevronRightIcon = (props: ComponentProps<'svg'>) => (
  <Icon {...props}>
    <path d="m9 18 6-6-6-6" />
  </Icon>
)

export const CheckIcon = (props: ComponentProps<'svg'>) => (
  <Icon {...props}>
    <path d="M20 6 9 17l-5-5" />
  </Icon>
)

export const ArrowLeftIcon = (props: ComponentProps<'svg'>) => (
  <Icon {...props}>
    <path d="m12 19-7-7 7-7" />
    <path d="M19 12H5" />
  </Icon>
)

/** 展开到完整页面 */
export const ExpandIcon = (props: ComponentProps<'svg'>) => (
  <Icon {...props}>
    <path d="M15 3h6v6" />
    <path d="M9 21H3v-6" />
    <path d="M21 3l-7 7" />
    <path d="M3 21l7-7" />
  </Icon>
)

export const ArrowUpIcon = (props: ComponentProps<'svg'>) => (
  <Icon {...props}>
    <path d="M12 19V5" />
    <path d="m5 12 7-7 7 7" />
  </Icon>
)

export const PlusIcon = (props: ComponentProps<'svg'>) => (
  <Icon {...props}>
    <path d="M5 12h14" />
    <path d="M12 5v14" />
  </Icon>
)

export const MoreIcon = (props: ComponentProps<'svg'>) => (
  <Icon {...props}>
    <circle cx="5" cy="12" r="1" />
    <circle cx="12" cy="12" r="1" />
    <circle cx="19" cy="12" r="1" />
  </Icon>
)

export const CopyIcon = (props: ComponentProps<'svg'>) => (
  <Icon {...props}>
    <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
    <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
  </Icon>
)
