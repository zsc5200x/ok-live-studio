import type { Action, CatId } from './motions'
import type { Request } from './behavior'

export type Speech = { who: CatId | 'both'; text: string; mood: string }
export const greeting: Speech = { who: 'both', text: '我们是生菜🥬和白菜，来摸摸头吧！', mood: '灵力充沛' }

// 相同动作有不同语气。面板窄屏时保持在两行内。
const lines: Record<Action,[string,string,string]> = {
  tilt: ['侧耳细听','你刚才叫我了？','嗯？刚刚好像听见你叫我。'],
  listen: ['耳朵值班','嘘，我听到小鱼干的袋子响了！','耳朵只是动了一下，我没偷听。'],
  wash: ['认真洗脸','洗干净爪爪，准备上镜！','先理好胡须，再陪你上镜。'],
  stretch: ['舒展筋骨','伸个懒腰，下一跳一定更高！','伸个懒腰，你也歇一下肩膀吧。'],
  yawn: ['有点困了','哈啊……再玩一会儿嘛。','才没有困呢……哈啊。'],
  rest: ['趴着听你','我趴一小会儿，耳朵还在值班。','我就靠在这里，听你慢慢说。'],
  pounce: ['跃跃欲试','刚才那颗星星，差一点就抓住啦！','偶尔也能跳得很高呢。'],
  chin: ['呼噜呼噜','对对对，下巴这里也要摸！','再挠一下下巴，就一下。'],
  nuzzle: ['蹭蹭掌心','你的手暖暖的，再蹭一下！','是你的手先靠过来的哦。'],
  knead: ['软爪踩奶','左一下、右一下，给你揉揉肩。','这儿很软，借我踩一小会儿。'],
  wink: ['眨眼暗号','看到我的暗号了吗？','这个眨眼，只给你看。'],
  wave: ['软爪招手','嘿！跟我的小爪子打个招呼！','爪爪给你，轻轻握一下就好。'],
  flutter: ['振翅起飞','看我的翅膀！能扇出小星星。','风很轻，蝴蝶结也跟着动了。'],
  cheer: ['元气满满','一、二、三，起跳！','我也悄悄给你鼓劲。'],
  look: ['四目相对','白菜，你是不是也想玩？','看什么呀，我才没想跟你玩。'],
  bump: ['蹭蹭脑袋','靠近一点，分你半颗星星。','好啦，允许你再靠近一点。'],
  five: ['默契击掌','预备，伸爪！啪！','说好了，击掌就算约定。'],
  chase: ['追逐游戏','来追我呀，不能抄近路！','慢一点，别踩到我的尾巴。'],
  spar: ['轻轻过招','看爪！这回该你啦。','我只出一只爪，你可要接住。'],
  curl: ['相依小憩','靠着你，尾巴就不冷啦。','这里很暖，给你留了一点位置。'],
  taste: ['小口品尝','好脆的小鱼干，咔嚓咔嚓！','味道不错，我再尝一小口。'],
  catch: ['凌空接食','接住啦！一口一个小鱼干。','这次我先接住了哦。'],
  share: ['分享美味','一猫一条，尾巴尖也分你！','大一点的那条给你，别客气。'],
  bait: ['追逐星星','那颗星星绕回来了！','慢一点，先让我看清楚。'],
  swipe: ['伸爪拦截','左边，右边，看我出爪！','等它靠近，再轻轻一拍。'],
  spring: ['跃起摘星','我能碰到最高的那颗星！','好吧，就陪你跳一次。'],
  wish: ['双星许愿','闭上眼，和我们一起许个愿。','我们把两颗小心愿放在一起。'],
}

export function describe(request: Request): Speech {
  const { action, intent, who, variant } = request
  const [mood, lively, gentle] = lines[action]
  if (intent==='combo') return who==='mage'
    ? {who,mood:'连击爆发',text:'三连击！我的斗篷都要飞起来啦！'}
    : {who,mood:'开心呼噜',text:'被你发现了，我也喜欢被摸摸。'}
  const speaker = who==='both' ? (variant<.76 ? 'mage' : 'fairy') : who
  if (intent==='resonate') return {who,mood:'星光共鸣',text:{
    five:'击掌成功，两只小爪点亮一颗星！',bump:'蹭蹭脑袋，星光也靠在一起啦。',
    curl:'挨着你打个盹，做同一个梦。',wish:'两颗心愿，汇成一颗幸运星。'
  }[action as 'five'|'bump'|'curl'|'wish'] ?? lively}
  return {who:speaker, mood, text:speaker==='mage' ? lively : gentle}
}
