import { useEffect } from 'react'
import { Executors } from '../settings/Executors.tsx'
import { Forge } from '../settings/Forge.tsx'
import { GitTokens } from '../settings/GitTokens.tsx'
import { Services } from '../settings/Services.tsx'
import { useSettings } from '../settings/useSettings.ts'
import { Alert, AlertDescription, Segmented, SegmentedItem, SegmentedList, SegmentedPanel } from '../ui/index.ts'

export type SettingsTab = 'services' | 'executors' | 'git' | 'forge'
const TABS: readonly string[] = ['services', 'executors', 'git', 'forge']

/**
 * 设置页的地址：#/settings/<页签>（可带 ?查询），只写 #/settings 是「模型服务」。
 * 旧的地址有去处：#/credentials 是「模型服务」，#/forges 是「代码托管」（GitHub 跳回来时带的查询串原样交给页面）。别的地址不是设置页。
 */
export const parseSettingsRoute = (hash: string): { tab: SettingsTab; query: string } | undefined => {
  const m = /^#\/(settings(?:\/([a-z]+))?|credentials|forges)(?:\?(.*))?$/.exec(hash)
  if (m === null) return undefined
  const query = m[3] ?? ''
  if (m[1] === 'credentials') return { tab: 'services', query }
  if (m[1] === 'forges') return { tab: 'forge', query }
  const tab = m[2] ?? 'services'
  return TABS.includes(tab) ? { tab: tab as SettingsTab, query } : undefined
}

export const settingsHash = (tab: SettingsTab): string => `#/settings/${tab}`

/** 设置：四个页签用分段切换，切换时地址跟着变，旧链接直接打开对应的页签 */
export function Settings({ tab, query }: { tab: SettingsTab; query: string }) {
  const s = useSettings()
  // 别的页签（例如 Git 令牌页签里的凭据列表）也能改 key：切回来时重新取
  const { reload } = s
  useEffect(() => {
    if (tab === 'services' || tab === 'executors') reload()
  }, [tab, reload])
  return (
    <div className="mx-auto flex w-full max-w-180 flex-col gap-6 pb-16">
      <h1 className="m-0 text-sm font-medium text-ink-2">设置</h1>
      <Segmented value={tab} onValueChange={v => (location.hash = settingsHash(v as SettingsTab))}>
        <SegmentedList>
          <SegmentedItem value="services">模型服务</SegmentedItem>
          <SegmentedItem value="executors">执行器</SegmentedItem>
          <SegmentedItem value="git">Git 令牌</SegmentedItem>
          <SegmentedItem value="forge">代码托管</SegmentedItem>
        </SegmentedList>
        {(tab === 'services' || tab === 'executors') && s.error !== undefined && (
          <Alert variant="destructive">
            <AlertDescription>{s.error}</AlertDescription>
          </Alert>
        )}
        <SegmentedPanel value="services">{s.data !== undefined && <Services data={s.data} reload={s.reload} />}</SegmentedPanel>
        <SegmentedPanel value="executors">{s.data !== undefined && <Executors data={s.data} reload={s.reload} />}</SegmentedPanel>
        <SegmentedPanel value="git">
          <GitTokens />
        </SegmentedPanel>
        <SegmentedPanel value="forge">
          <Forge query={query} />
        </SegmentedPanel>
      </Segmented>
    </div>
  )
}
