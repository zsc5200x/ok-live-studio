import { useId } from 'react'
import { picture } from '../core/assets'

export default function BrandMark() {
  const id = useId()
  // 轮廓沿用原图的 1024 × 1024 坐标。星光与主体分层，保留原图的虹彩和高光。
  return <span className="brand-mark" aria-hidden="true">
    <span className="brand-float">
      <svg viewBox="162 136 744 708">
        <defs>
          <image id={id} href={picture('brand')} width="1024" height="1024" />
          <clipPath id={id + '-body'}>
            <path d="M508 248C381 248 277 328 254 469C243 538 239 564 206 623C165 702 227 751 297 736C333 729 350 729 382 756C435 801 478 793 519 771C559 749 580 764 617 777C675 797 728 768 745 717C754 689 767 678 792 672C869 653 877 581 820 535C767 492 764 469 735 401C691 301 602 248 508 248Z" />
          </clipPath>
          <clipPath id={id + '-star'}>
            <path d="M803 195Q806 187 809 195C818 232 837 250 871 258Q878 261 871 264C836 273 818 291 809 327Q806 335 803 327C794 291 776 273 740 264Q733 261 740 258C776 250 794 232 803 195Z" />
          </clipPath>
          <linearGradient id={id + '-lids'}>
            <stop stopColor="#f5bbc5" /><stop offset=".45" stopColor="#f7dbc2" /><stop offset="1" stopColor="#f7eac0" />
          </linearGradient>
        </defs>
        <use href={'#' + id} clipPath={'url(#' + id + '-body)'} />
        <g className="brand-blink" transform="rotate(-12 470 461)">
          <path fill={'url(#' + id + '-lids)'} d="M365 461a36 54 0 1 0 72 0a36 54 0 1 0-72 0M503 461a36 54 0 1 0 72 0a36 54 0 1 0-72 0" />
          <g className="brand-eyes" fill="#272024">
            <ellipse cx="401" cy="461" rx="26" ry="46" />
            <ellipse cx="539" cy="461" rx="26" ry="46" />
          </g>
        </g>
      </svg>
    </span>
    <span className="brand-spark">
      <svg viewBox="162 136 744 708">
        <use href={'#' + id} clipPath={'url(#' + id + '-star)'} />
      </svg>
    </span>
  </span>
}
