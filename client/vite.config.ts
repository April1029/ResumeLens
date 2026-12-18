import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // In development, /api calls go to the backend in server/ (npm run dev there).
  server: { proxy: { '/api': 'http://localhost:8787' } },
})
