import sharp from 'sharp'
import { mkdir, readdir } from 'node:fs/promises'

await mkdir('public/media', { recursive: true })
for (const file of await readdir('artwork')) {
  if (!file.endsWith('.png')) continue
  const name = file.slice(0, -4)
  const photo = sharp('artwork/' + file)
  const output = 'public/media/' + name
  if (name === 'brand') {
    await photo.resize(512).webp({ quality: 96, smartSubsample: true }).toFile(output + '.webp')
    continue
  }
  if (name === 'people') {
    await photo.resize(540).webp({ quality: 91 }).toFile(output + '.webp')
    continue
  }
  if (name === 'cat-mage' || name === 'cat-fairy') {
    await photo.resize({ height: 560 }).webp({ quality: 92, alphaQuality: 96 }).toFile(output + '.webp')
    continue
  }
  await photo.webp({ quality: 90, smartSubsample: true }).toFile(output + '.webp')
  await photo.resize(420).webp({ quality: 85 }).toFile(output + '-sm.webp')
}
