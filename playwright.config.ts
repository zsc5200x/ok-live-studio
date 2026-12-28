import { existsSync } from 'node:fs'
import { defineConfig } from '@playwright/test'

const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const baseURL = process.env.STUDIO_URL ?? 'http://127.0.0.1:5193'
export default defineConfig({
  testDir: './tests',
  timeout: 35_000,
  expect: { timeout: 5000 },
  workers: 1,
  reporter: 'list',
  use: {
    baseURL,
    // 即使显式指定了正在运行的工作台地址，常规测试也使用独立页面。
    extraHTTPHeaders: { 'X-Studio-Preview': '1' },
    locale: 'zh-CN',
    viewport: { width: 1440, height: 900 },
    launchOptions: { executablePath: existsSync(macChrome) ? macChrome : undefined },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: process.env.STUDIO_URL ? undefined : {
    command: 'npm run serve',
    env: { STUDIO_PORT: '5193', TENCENTCLOUD_SECRET_ID: '', TENCENTCLOUD_SECRET_KEY: '', TENCENTCLOUD_TOKEN: '' },
    url: baseURL + '/api/health', reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
  },
})
