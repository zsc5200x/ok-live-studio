import { decal } from './bind.mjs'

// 小型体积材质与道具也放入同一图集，避免逐帧切换纹理和绘制文字。
export function materials() {
  decal('glow',144,144,`<defs><radialGradient id="falloff">
    <stop stop-color="#fff"/><stop offset=".18" stop-color="#fff" stop-opacity=".78"/>
    <stop offset=".56" stop-color="#fff" stop-opacity=".23"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </radialGradient></defs><circle cx="72" cy="72" r="72" fill="url(#falloff)"/>`)
  decal('drop',60,60,`<circle cx="30" cy="30" r="29" fill="#fff"/>`)
  decal('ring',180,180,`<circle cx="90" cy="90" r="87" fill="none" stroke="#fff" stroke-width="3"/>`)
  decal('shine',98,98,`<path d="M49 0Q54 43 96 49Q54 54 49 98Q43 54 2 49Q43 44 49 0" fill="#fff"/>`)
  decal('line',16,16,`<rect x="0" y="0" width="16" height="16" rx="8" fill="#fff"/>`)
  decal('heart',108,106,`<defs><linearGradient id="pink" x2=".25" y2="1"><stop stop-color="#fff1ed"/>
  <stop offset=".32" stop-color="#ffafc8"/><stop offset="1" stop-color="#f152a9"/></linearGradient></defs>
  <path d="M54 98C-54 23 39 -21 54 24C83 -22 150 33 54 98Z" stroke="#fff3dc" stroke-width="4" fill="url(#pink)"/>
  <path d="M18 41Q16 23 34 21" stroke="white" stroke-linecap="round" stroke-width="7" fill="none"/>`)
  decal('star',104,104,`<defs><linearGradient id="gold" x2=".33" y2="1"><stop stop-color="#fffdea"/>
  <stop offset=".58" stop-color="#ffd182"/><stop offset="1" stop-color="#ff8f47"/></linearGradient></defs>
  <path d="M52 4L67 33L99 40L76 63L80 95L52 80L22 95L26 63L5 39L36 33Z" fill="url(#gold)" stroke-width="5" stroke="#fff8cb" stroke-linejoin="round"/>
  <path d="M52 8L52 51L38 35L12 40L53 51L94 42L65 36Z" fill="#fff8dc" opacity=".8"/>`)
  decal('fish',151,85,`<defs><linearGradient id="sugar" x2=".19" y2="1"><stop stop-color="#fff8d1"/>
    <stop offset=".45" stop-color="#ffbc65"/><stop offset="1" stop-color="#e7694e"/></linearGradient></defs>
    <path d="M106 33L139 13Q146 9 145 18L140 42L145 69Q145 75 137 72L105 52C73 93 21 75 5 43C20 11 68 -7 106 33Z" stroke="#fff0c9" stroke-width="5" fill="url(#sugar)"/>
    <path d="M58 18L48 38M79 22L72 37" stroke="#be5c39" stroke-width="6" stroke-linecap="round"/>
    <circle cx="30" cy="40" r="6" fill="#5b3030"/><circle cx="28" cy="38" r="2" fill="white"/>`)
  decal('mouth',128,135,`<defs><radialGradient id="throat" cy=".26"><stop stop-color="#1e1019"/><stop offset=".7" stop-color="#5b2634"/><stop offset="1" stop-color="#973e52"/></radialGradient></defs>
    <path d="M5 11Q42 21 64 4Q86 21 123 11Q115 125 64 127Q12 124 5 11" fill="url(#throat)" stroke="#54262b" stroke-width="4"/>
    <path d="M26 92Q62 56 103 92Q66 151 26 92" fill="#f48092"/><path d="M12 16L34 17L23 39ZM93 17L117 15L105 38Z" fill="#fff9ef"/>`)
  decal('tongue',72,94,`<defs><linearGradient id="lick" x2=".1" y2="1"><stop stop-color="#aa4653"/><stop offset=".5" stop-color="#ff8497"/><stop offset="1" stop-color="#ffb2b9"/></linearGradient></defs>
    <path d="M4 4L68 4Q74 90 36 90Q-4 90 4 4" fill="url(#lick)" stroke="#b96172" stroke-width="2"/>
    <path d="M36 14L37 57" stroke="#b45966" stroke-linecap="round" opacity=".59" stroke-width="3"/><ellipse cx="22" cy="62" rx="7" ry="10" fill="white" opacity=".3"/>`)
  decal('lid',140,50,`<path d="M2 34Q70 2 138 34C99 0 47 -6 2 34Z" fill="white"/>`)
  decal('pads',132,106,`<defs><radialGradient id="pad" cy=".35"><stop stop-color="#ffcfce"/><stop offset=".63" stop-color="#ff9cae"/><stop offset="1" stop-color="#de7090"/></radialGradient></defs><g stroke="#9f5c70" stroke-width="1.8" fill="url(#pad)">
    <path d="M33 86C24 70 47 43 65 44C81 42 109 69 99 85C91 102 72 89 66 89C57 89 41 104 33 86Z"/>
    <ellipse cx="18" cy="44" rx="12" ry="16" transform="rotate(-23 18 44)"/>
    <ellipse cx="48" cy="22" rx="13" ry="16"/><ellipse cx="82" cy="22" rx="13" ry="16"/>
    <ellipse cx="114" cy="44" rx="12" ry="16" transform="rotate(23 114 44)"/></g>`)
}
