// 团队约定里角色（Agent 模板）页的原型：导航加角色页，数据是假的。不是正式页面
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import '../settings/proto.css'
import { Nav } from '../shell/Nav.tsx'
import { RolesPage } from './RolesPage.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <div className="flex min-h-screen flex-col bg-bg font-sans text-base leading-body text-ink md:flex-row">
      <Nav current="conventions" waiting={3} />
      <main className="min-w-0 flex-1 px-4 py-5 md:px-10 md:py-9">
        <RolesPage />
      </main>
    </div>
  </StrictMode>,
)
