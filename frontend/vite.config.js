import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/documents': 'http://localhost:3001',
      '/chat': 'http://localhost:3001',
      '/chats': 'http://localhost:3001',
      '/health': 'http://localhost:3001',
    },
  },
})
