import { mage } from './mage.mjs'
import { fairy } from './fairy.mjs'
import { materials } from './materials.mjs'
import { pack } from './bind.mjs'

await mage()
await fairy()
materials()
await pack()
