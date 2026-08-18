import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Pin to IPv4 explicitly — left as the default "localhost", Vite
    // has bound to ::1 (IPv6-only) on some runs in this environment,
    // which 127.0.0.1 (what the backend's CORS allowlist and this
    // project's docs point people at) can't reach at all.
    host: '127.0.0.1',
  },
})
