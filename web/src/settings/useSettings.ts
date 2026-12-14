// 设置页的数据：模型服务、执行器、默认执行器。改了之后调 reload 重新取。
import { useCallback, useEffect, useState } from 'react'
import { getSettings, type SettingsResponse } from '../api.ts'

export function useSettings(): { data?: SettingsResponse; error?: string; reload: () => void } {
  const [data, setData] = useState<SettingsResponse>()
  const [error, setError] = useState<string>()
  const reload = useCallback(() => {
    getSettings().then(
      d => {
        setData(d)
        setError(d.error)
      },
      (e: Error) => setError(e.message),
    )
  }, [])
  useEffect(reload, [reload])
  return { ...(data === undefined ? {} : { data }), ...(error === undefined ? {} : { error }), reload }
}
