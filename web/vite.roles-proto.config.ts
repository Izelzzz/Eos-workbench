import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// 只打包角色页原型（web/roles-proto.html），输出到 web/dist-proto
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [react(), tailwindcss()],
  build: { outDir: 'dist-proto', emptyOutDir: true, rollupOptions: { input: 'roles-proto.html' } },
})
