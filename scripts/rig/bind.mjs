// 原画坐标是绑定姿势。每个部件独立采样，原始 PNG 始终只读。
import sharp from 'sharp'
import { writeFile } from 'node:fs/promises'

const layers = []
export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v))
export const mix = (a,b,t) => a+(b-a)*t
export const noise = (x,y) => {
  const n = Math.sin(x*12.9898+y*78.233)*43758.5453
  return n-Math.floor(n)-.5
}
const svg = (w,h,body) => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'">'+body+'</svg>')

export function decal(id,w,h,body) {
  layers.push({id,x:0,y:0,w,h,input:svg(w,h,body)})
}

export async function bind(cat) {
  const {data,info} = await sharp('artwork/cat-'+cat+'.png').ensureAlpha().raw().toBuffer({resolveWithObject:true})
  function pixel(x,y,light=1) {
    const i = 4*(clamp(Math.round(y),0,info.height-1)*info.width + clamp(Math.round(x),0,info.width-1))
    return [data[i]*light,data[i+1]*light,data[i+2]*light,data[i+3]]
  }
  async function layer(id,rect,path,edge=0,project=pixel) {
    const [x,y,w,h]=rect
    const mask=sharp(svg(w,h,'<path fill="white" transform="translate('+(-x)+' '+(-y)+')" d="'+path+'"/>'))
    const opacity=await (edge?mask.blur(edge):mask).extractChannel(3).raw().toBuffer()
    const input=Buffer.alloc(w*h*4)
    for(let i=0;i<w*h;i++) {
      if(!opacity[i]) continue
      const rgba=project(x+i%w,y+Math.floor(i/w))
      for(let k=0;k<3;k++) input[4*i+k]=clamp(Math.round(rgba[k]),0,255)
      input[4*i+3]=clamp(Math.round(opacity[i]*rgba[3]/255),0,255)
    }
    layers.push({id:cat+'_'+id,x,y,w,h,input,raw:{width:w,height:h,channels:4}})
  }
  return {pixel,layer}
}

// 闭眼时露出眼周的同色毛皮。将椭圆边缘的毛色按方向插值，并保留细毛的纹路。
export function face(pixel,eyes) {
  const ellipses = eyes.map(([cx,cy,rx,ry,angle]) => {
    const c=Math.cos(angle),s=Math.sin(angle)
    const samples=Array.from({length:48},(_,i)=>{
      const px=Math.cos(i*Math.PI/24)*rx,py=Math.sin(i*Math.PI/24)*ry
      return pixel(cx+c*px-s*py,cy+s*px+c*py)
    })
    return {cx,cy,rx,ry,s,c,samples}
  })
  return (x,y)=>{
    const original=pixel(x,y)
    for(const {cx,cy,rx,ry,s,c,samples} of ellipses) {
      if(Math.abs(x-cx)>rx+16||Math.abs(y-cy)>ry+16) continue
      const u=((x-cx)*c+(y-cy)*s)/rx,v=((y-cy)*c-(x-cx)*s)/ry
      const r=u*u+v*v
      if(r>=1) continue
      const sum=[0,0,0]
      let total=0
      samples.forEach((col,i)=>{
        const d=(u-Math.cos(i*Math.PI/24))**2+(v-Math.sin(i*Math.PI/24))**2
        const w=1/((.04+d)**2)
        total+=w
        for(let j=0;j<3;j++) sum[j]+=col[j]*w
      })
      const grain=noise(Math.floor(x*.18),Math.floor(y*.96+x*.29))*12+noise(x,y)*7
      for(let j=0;j<3;j++) original[j]=mix(sum[j]/total+grain,original[j],clamp((r-.8)/.2))
    }
    return original
  }
}

// 沿密集纹理反向取样，为抬起的脚爪和转动的颈部提供有厚度的遮挡层。
export function fur(pixel,rect,light=1,slant=0) {
  const [u,v,w,h]=rect
  const fold=(t,k)=>Math.abs(((Math.floor(t)%(2*k)+2*k)%(2*k))-k)
  return (x,y)=>{
    const n=noise(x,y)
    return pixel(u+fold(x+y*slant+Math.cos(y*.04)*4,w),v+fold(y+Math.sin(x*.05)*6+n*3,h),light+n*.04)
  }
}

export async function pack() {
  const side=2048,pad=7
  let free=[{l:0,t:0,r:side,b:side}]
  const mapping={},pieces=[]
  for(const layer of layers.sort((a,b)=>Math.max(b.w,b.h)-Math.max(a.w,a.h))) {
    const {id,x,y,w,h,...data}=layer
    const width=w+2*pad,height=h+2*pad
    const score=f=>Math.min(f.r-f.l-width,f.b-f.t-height)+.0001*Math.max(f.r-f.l-width,f.b-f.t-height)
    const area=free.filter(f=>f.r-f.l>=width&&f.b-f.t>=height).sort((a,b)=>score(a)-score(b))[0]
    if(!area) throw Error('图集空间不足 '+id)
    const left=area.l,best=area.t,right=left+width,bottom=best+height
    free=free.flatMap(f=>{
      if(f.l>=right||f.r<=left||f.t>=bottom||f.b<=best) return f
      const spaces=[]
      if(f.l<left) spaces.push({...f,r:left})
      if(f.r>right) spaces.push({...f,l:right})
      if(f.t<best) spaces.push({...f,b:best})
      if(f.b>bottom) spaces.push({...f,t:bottom})
      return spaces
    }).filter((f,i,all)=>!all.some((g,j)=>i!==j&&f.l>=g.l&&f.t>=g.t&&f.r<=g.r&&f.b<=g.b))
    pieces.push({...data,left:left+pad,top:best+pad})
    mapping[id]=[left+pad,best+pad,w,h,x,y]
  }
  const atlas=sharp({create:{width:side,height:side,channels:4,background:'#00000000'}}).composite(pieces)
  if(process.env.RIG_PROOF) await atlas.clone().png().toFile(process.env.RIG_PROOF)
  const file=await atlas.webp({quality:94,alphaQuality:100,smartSubsample:true,effort:5}).toFile('public/media/companions.webp')
  const json=Object.keys(mapping).sort().map(id=>'  "'+id+'": '+JSON.stringify(mapping[id]))
  await writeFile('src/sprites/atlas.json','{\n'+json.join(',\n')+'\n}\n')
  console.log('双猫骨骼图集', layers.length, '个部件与材质，', side,'行，',Math.round(file.size/1024),'千字节')
}
