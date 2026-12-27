import { expect, type Page } from '@playwright/test'

export async function openFromBrand(page: Page, label: string) {
  await page.getByRole('button', { name: '关于智能直播工作台', exact: true }).click()
  await page.getByRole('dialog', { name: '智能直播工作台' }).getByRole('button', { name: label, exact: true }).click()
}

export async function openFromControls(page: Page, label: '批量编辑' | '查看录像') {
  await page.getByRole('button', { name: '更多直播控制', exact: true }).click()
  await page.getByRole('dialog', { name: '直播控制' }).getByRole('button', { name: label, exact: true }).click()
}

export async function openRecordings(page: Page) {
  await openFromControls(page, '查看录像')
}

export async function expectBond(page: Page, value: number) {
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('ok-live-studio.preferences.v1') ?? '{}').sprites?.bond
  )).toBe(value)
}
