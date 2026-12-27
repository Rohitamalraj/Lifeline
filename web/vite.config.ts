import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // Plain CSS. This also stops Vite picking up a PostCSS config from a parent folder.
  css: { postcss: { plugins: [] } },
})
