import { defineConfig, loadEnv, type Plugin, type PreviewServer, type ViteDevServer } from 'vite'
import react from '@vitejs/plugin-react'
import { studioServices } from './server/services'

function register(server: ViteDevServer | PreviewServer) {
  const { root, mode, envDir } = server.config
  const env = loadEnv(mode, envDir, 'TENCENTCLOUD_')
  for (const service of studioServices(root, env)) server.middlewares.use(service)
}

const local: Plugin = {
  name: 'ok-live-studio-local-services',
  configureServer: register,
  configurePreviewServer: register,
}

export default defineConfig({
  plugins: [react(), local],
  base: './',
  server: {
    host: '127.0.0.1', port: 5174, strictPort: true,
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.studio/**'] },
  },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
})
