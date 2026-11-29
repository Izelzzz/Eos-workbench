/** 卡片顶上的一行小字：类型（强调色，表示等你处理）和几项说明，用「·」隔开 */
export function CardMeta({ kind, parts }: { kind: string; parts: (string | undefined)[] }) {
  return (
    <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-ink-3">
      <span className="font-medium text-accent">{kind}</span>
      {parts
        .filter((p): p is string => p !== undefined && p !== '')
        .map((p, i) => (
          <span key={i} className="flex items-center gap-2">
            <span aria-hidden="true">·</span>
            {p}
          </span>
        ))}
    </p>
  )
}
