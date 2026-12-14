// 设置页的数据：模型服务、执行器、默认执行器。不自己取：打开用到它的页签时调 reload，改了之后再调 reload。
import { useCallback, useRef, useState } from 'react'
import { getSettings, type SettingsResponse } from '../api.ts'

export function useSettings(): { data?: SettingsResponse; error?: string; reload: () => void } {
  const [data, setData] = useState<SettingsResponse>()
  const [error, setError] = useState<string>()
  // 只认最后一次请求的结果：连着改了两次时，先发出的请求晚回来也不会盖掉新的
  const latest = useRef(0)
  const reload = useCallback(() => {
    const n = ++latest.current
    getSettings().then(
      d => {
        if (n !== latest.current) return
        setData(d)
        setError(d.error)
      },
      (e: Error) => n === latest.current && setError(e.message),
    )
  }, [])
  return { ...(data === undefined ? {} : { data }), ...(error === undefined ? {} : { error }), reload }
}
