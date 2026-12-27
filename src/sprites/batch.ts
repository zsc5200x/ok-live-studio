import mapping from './atlas.json' with { type: 'json' }
import { point, type Point, type Skin } from './math'

export type Region = keyof typeof mapping
export type Light = (x: number, y: number) => number
export type View = { zoom: number; left: number; top: number }
export interface Painter {
  begin(view: View): void
  mesh(region: Region, map: Skin, cols?: number, rows?: number, opacity?: number, rgb?: number, light?: Light, textureMap?: Skin): void
  end(): void
  dispose(): void
}

const shaderSource = [
  `#version 300 es
  in vec2 pos;
  in vec2 uv;
  in vec4 tint;
  uniform vec4 camera;
  out vec2 tex;
  out vec4 color;
  void main() {
    gl_Position = vec4(pos * camera.xy + camera.zw, 0., 1.);
    tex = uv;
    color = tint;
  }`,
  `#version 300 es
  precision mediump float;
  in vec2 tex;
  in vec4 color;
  uniform sampler2D sheet;
  out vec4 result;
  void main() {
    vec4 t = texture(sheet, tex);
    result = vec4(t.rgb * color.rgb, t.a) * color.a;
  }`,
]

/** 两只精灵及特效共享一张预乘透明度图集，每帧仅提交一次绘制。 */
class MeshBatch implements Painter {
  private vertices = new Float32Array(16384 * 8)
  private indices = new Uint16Array(16384 * 6)
  private count = 0
  private elements = 0
  private program: WebGLProgram
  private texture: WebGLTexture
  private positions: WebGLBuffer
  private triangles: WebGLBuffer
  private camera: WebGLUniformLocation | null
  private uvScale: number

  constructor(private gl: WebGL2RenderingContext, atlas: HTMLImageElement) {
    this.uvScale = 1 / atlas.naturalWidth
    const program = this.program = gl.createProgram()!
    shaderSource.forEach((src, i) => {
      const shader = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER)!
      gl.shaderSource(shader, src)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader) ?? '着色器不可用')
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
    })
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error('无法创建精灵画笔')
    gl.useProgram(program)
    this.camera = gl.getUniformLocation(program, 'camera')
    this.positions = gl.createBuffer()!
    this.triangles = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positions)
    gl.bufferData(gl.ARRAY_BUFFER, this.vertices.byteLength, gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.triangles)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.indices.byteLength, gl.DYNAMIC_DRAW)
    for (const [name, offset, size] of [['pos', 0, 2], ['uv', 8, 2], ['tint', 16, 4]] as const) {
      const location = gl.getAttribLocation(program, name)
      gl.enableVertexAttribArray(location)
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 32, offset)
    }
    this.texture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 3)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  }

  begin({ zoom, left, top }: View) {
    this.count = this.elements = 0
    const gl = this.gl, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
    gl.viewport(0, 0, w, h)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.uniform4f(this.camera, 2 * zoom / w, -2 * zoom / h, 2 * left / w - 1, 1 - 2 * top / h)
  }

  mesh(id: Region, map: Skin, cols = 1, rows = 1, opacity = 1, rgb = 0xffffff, light?: Light, textureMap?: Skin) {
    if (opacity < .002) return
    const [u,v,w,h,x,y] = mapping[id]
    const red = (rgb >> 16) / 255, green = ((rgb >> 8) & 255) / 255, blue = (rgb & 255) / 255
    const verts = this.vertices, index = this.indices
    let n = this.count, cursor = n * 8, i = this.elements
    for (let row = 0; row <= rows; row++) {
      const dy = h * row / rows
      for (let col = 0; col <= cols; col++) {
        const dx = w * col / cols
        const p = map(x + dx, y + dy)
        const l = light ? light(dx / w, dy / h) : 1
        verts[cursor++] = p.x
        verts[cursor++] = p.y
        if (textureMap) {
          const uv = textureMap(x + dx, y + dy)
          verts[cursor++] = (u + Math.min(w,Math.max(0,uv.x - x))) * this.uvScale
          verts[cursor++] = (v + Math.min(h,Math.max(0,uv.y - y))) * this.uvScale
        } else {
          verts[cursor++] = (u + dx) * this.uvScale
          verts[cursor++] = (v + dy) * this.uvScale
        }
        verts[cursor++] = red * l
        verts[cursor++] = green * l
        verts[cursor++] = blue * l
        verts[cursor++] = opacity
        if (col && row) {
          index[i++] = n - cols - 2
          index[i++] = n - cols - 1
          index[i++] = n - 1
          index[i++] = n - 1
          index[i++] = n - cols - 1
          index[i++] = n
        }
        n++
      }
    }
    this.count = n
    this.elements = i
  }

  end() {
    const gl = this.gl
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.vertices, 0, this.count * 8)
    gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, this.indices, 0, this.elements)
    gl.drawElements(gl.TRIANGLES, this.elements, gl.UNSIGNED_SHORT, 0)
  }
  dispose() {
    const gl = this.gl
    gl.deleteTexture(this.texture)
    gl.deleteBuffer(this.triangles)
    gl.deleteBuffer(this.positions)
    gl.deleteProgram(this.program)
  }
}

/** 二维画布降级路径。头部、尾链与前腿按同一套骨骼重新细分，饰物用仿射变换绘制。 */
class FlatBatch implements Painter {
  private tones = new Map<string, HTMLCanvasElement>()
  private view = { zoom: 1, left: 0, top: 0 }
  constructor(private ctx: CanvasRenderingContext2D, private atlas: HTMLImageElement) {}
  begin(view: View) {
    this.view = view
    const ctx = this.ctx
    ctx.resetTransform()
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  }
  private subdivide(id: Region, map: Skin, columns: number, rows: number) {
    const [u,v,w,h,x,y] = mapping[id], ctx = this.ctx
    const { zoom, left, top } = this.view
    const cellW=w/columns, cellH=h/rows
    const surface: Point[] = []
    for (let j=0;j<=rows;j++) {
      for (let i=0;i<=columns;i++) {
        const p = map(x+i*cellW,y+j*cellH)
        surface.push(point(p.x*zoom+left,p.y*zoom+top))
      }
    }
    function triangle(a:Point,b:Point,c:Point,px:number,py:number,sign:number) {
      // 三角形沿斜边和单元边界稍作外扩，避免抗锯齿产生发丝状亮缝。
      const m = (b.x-a.x)/(cellW*sign), n = (b.y-a.y)/(cellW*sign)
      const r = (c.x-a.x)/(cellH*sign), s = (c.y-a.y)/(cellH*sign)
      if (Math.abs(m*s-r*n)<.00001) return
      const bleed = Math.min(3.1,.77/zoom)
      ctx.save()
      ctx.setTransform(m,n,r,s,a.x,a.y)
      ctx.beginPath()
      ctx.moveTo(-bleed*sign,-bleed*sign)
      ctx.lineTo(sign*(cellW+bleed*2.6),-bleed*sign)
      ctx.lineTo(-bleed*sign,sign*(cellH+bleed*2.6))
      ctx.closePath()
      ctx.clip()
      const startX=sign>0 ? -bleed : -cellW-bleed
      const startY=sign>0 ? -bleed : -cellH-bleed
      ctx.drawImage(thisAtlas,u+px+startX,v+py+startY,cellW+bleed*2,cellH+bleed*2,
        startX,startY,cellW+bleed*2,cellH+bleed*2)
      ctx.restore()
    }
    const thisAtlas = this.atlas
    for (let j=0;j<rows;j++) for (let i=0;i<columns;i++) {
      const k=j*(columns+1)+i
      const a=surface[k], b=surface[k+1], c=surface[k+columns+1], d=surface[k+columns+2]
      triangle(a,b,c,i*cellW,j*cellH,1)
      triangle(d,c,b,(i+1)*cellW,(j+1)*cellH,-1)
    }
  }
  mesh(id: Region, map: Skin, _cols = 1, _rows = 1, opacity = 1, rgb = 0xffffff) {
    if (opacity < .002) return
    const [u,v,w,h,x,y] = mapping[id], ctx = this.ctx
    const { zoom, left, top } = this.view
    ctx.globalAlpha = opacity
    if (id.endsWith('_head')) return this.subdivide(id,map,7,6)
    if (id.endsWith('_tail')) return this.subdivide(id,map,4,5)
    if (id.includes('_arm')) return this.subdivide(id,map,2,5)
    if (id.includes('_eye') && opacity>.99) return this.subdivide(id,map,3,3)
    const c = map(x + w / 2, y + h / 2)
    const a = map(x, y + h / 2), b = map(x + w, y + h / 2)
    const d = map(x + w / 2, y), e = map(x + w / 2, y + h)
    ctx.setTransform((b.x - a.x) * zoom / w, (b.y - a.y) * zoom / w,
      (e.x - d.x) * zoom / h, (e.y - d.y) * zoom / h, c.x * zoom + left, c.y * zoom + top)
    if (rgb === 0xffffff) ctx.drawImage(this.atlas, u, v, w, h, -w / 2, -h / 2, w, h)
    else {
      const key = id + rgb
      let swatch = this.tones.get(key)
      if (!swatch) {
        swatch = document.createElement('canvas')
        swatch.width = w
        swatch.height = h
        const g = swatch.getContext('2d')!
        g.drawImage(this.atlas, u, v, w, h, 0, 0, w, h)
        g.globalCompositeOperation = 'source-in'
        g.fillStyle = '#' + rgb.toString(16).padStart(6, '0')
        g.fillRect(0, 0, w, h)
        this.tones.set(key, swatch)
      }
      ctx.drawImage(swatch, -w / 2, -h / 2)
    }
  }
  end() {}
  dispose() { this.tones.clear() }
}

export function painter(canvas: HTMLCanvasElement, atlas: HTMLImageElement) {
  const gl = canvas.getContext('webgl2', {
    alpha: true, antialias: false, powerPreference: 'low-power', depth: false, stencil: false,
  })
  if (gl) return new MeshBatch(gl, atlas)
  return new FlatBatch(canvas.getContext('2d')!, atlas)
}

/** 通过同一条顶点管线绘制眼部细节、肉垫、饰物闪光、道具与场景光斑。 */
export function stamp(batch: Painter, id: Region, center: Point, w: number, h: number,
  turn = 0, opacity = 1, color = 0xffffff) {
  if (opacity < .002 || !w || !h) return
  const [, , width, height] = mapping[id]
  const c = Math.cos(turn), s = Math.sin(turn)
  batch.mesh(id, (u,v) => {
    const x = (u / width - .5) * w, y = (v / height - .5) * h
    return point(center.x + c * x - s * y, center.y + s * x + c * y)
  }, 1, 1, opacity, color)
}
