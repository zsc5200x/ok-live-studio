import type { Page } from '@playwright/test'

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

export async function openVoiceOrbSettings(page: Page) {
  await openFromBrand(page, '工作台设置')
  await page.getByRole('dialog', { name: '工作台设置' }).getByRole('button', { name: '语音球设置', exact: true }).click()
}

export async function openScenes(page: Page) {
  await page.getByRole('button', { name: '场景切换设置', exact: true }).click()
  await page.getByRole('dialog', { name: '场景切换' }).getByRole('button', { name: '全部场景' }).click()
}

export async function selectScene(page: Page, name: string) {
  await openScenes(page)
  await page.getByRole('dialog', { name: '全部场景' }).getByRole('button', { name, exact: true }).click()
}
