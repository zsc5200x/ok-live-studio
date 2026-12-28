import type { VoiceOrbMode } from '../core/model'
import type { SpeakerLevels } from '../core/speaker'

export interface OrbEngineOptions {
  mode: VoiceOrbMode
  motion: boolean
  droplet: boolean
  sensitivity: number
  suspended: boolean
  analyser?: AnalyserNode
  speaker?: SpeakerLevels
}

type Vec3 = [number, number, number]

// 11 个非对称球面瓣方向：静默时收拢为光滑黑曜石球，有声音节拍时向外鼓出 6–8 个圆钝黑红液态瓣。
const BASE_DIRS: ReadonlyArray<{ dir: Vec3; scale: number; redBias: number; phase: number }> = [
  { dir: [0.76, 0.52, 0.39], scale: 1.10, redBias: 1.18, phase: 0.2 },   // 右上主红瓣
  { dir: [0.92, -0.06, 0.38], scale: 1.04, redBias: 1.10, phase: 1.1 },  // 右侧圆瓣
  { dir: [0.64, -0.66, 0.39], scale: 0.96, redBias: 0.98, phase: 2.0 },  // 右下圆瓣
  { dir: [0.08, -0.92, 0.38], scale: 1.07, redBias: 1.14, phase: 2.9 },  // 下缘牛血红瓣
  { dir: [-0.56, -0.73, 0.39], scale: 0.97, redBias: 0.92, phase: 3.7 }, // 左下瓣
  { dir: [-0.91, -0.18, 0.37], scale: 1.05, redBias: 0.96, phase: 4.5 }, // 左下偏中凸瓣
  { dir: [-0.71, 0.58, 0.40], scale: 0.94, redBias: 0.56, phase: 5.3 },  // 左上深石墨肩瓣
  { dir: [-0.06, 0.93, 0.36], scale: 1.02, redBias: 0.78, phase: 6.0 },  // 顶部主瓣
  { dir: [0.28, 0.36, 0.89], scale: 0.94, redBias: 1.04, phase: 1.6 },   // 正面偏右上圆脊
  { dir: [-0.38, -0.12, 0.92], scale: 0.90, redBias: 0.68, phase: 3.2 }, // 正面偏左圆脊
  { dir: [0.12, -0.34, -0.93], scale: 0.92, redBias: 0.74, phase: 4.9 }, // 背面平衡体量
].map(item => {
  const len = Math.hypot(item.dir[0], item.dir[1], item.dir[2])
  return {
    ...item,
    dir: [item.dir[0] / len, item.dir[1] / len, item.dir[2] / len] as Vec3,
  }
})

const MAX_DROPLETS = 12

const VERTEX_SHADER = `
attribute vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`

const FRAGMENT_SHADER = `
precision highp float;

uniform vec2 uRes;
uniform float uGlassRadius;
uniform float uCoreRadius;
uniform float uBlendK;
uniform float uFoldAmp;
uniform float uRedEnv;
uniform float uBeatGlow;
uniform vec3 uPhase;
uniform vec4 uLobes[11];
uniform float uLobeHeat[11];
uniform vec4 uDroplets[12];
uniform vec4 uDropAxisGlow[12];

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float mapBlob(vec3 p) {
  float d = length(p) - uCoreRadius;
  for (int i = 0; i < 11; i++) {
    vec4 lb = uLobes[i];
    d = smin(d, length(p - lb.xyz) - lb.w, uBlendK);
  }
  if (uFoldAmp > 0.0005) {
    float w1 = sin(p.x * 10.4 + uPhase.x) * cos(p.y * 10.0 - uPhase.y) + 0.55 * sin(p.z * 10.6 + uPhase.z);
    float w2 = cos((p.x * 0.82 - p.y * 0.88) * 8.6 + uPhase.y) * sin((p.y * 0.85 + p.z * 0.82) * 8.8 - uPhase.x);
    float w = w1 * 0.46 + w2 * 0.54;
    float smoothAbs = sqrt(w * w + 0.025);
    float ridge = (1.08 - smoothAbs) * 0.0175 * uFoldAmp;
    d -= ridge;
  }
  return d;
}

vec3 calcBlobNormal(vec3 p) {
  const float e = 0.0015;
  const vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * mapBlob(p + k.xyy * e) +
    k.yyx * mapBlob(p + k.yyx * e) +
    k.yxy * mapBlob(p + k.yxy * e) +
    k.xxx * mapBlob(p + k.xxx * e)
  );
}

// 解析计算射线到胶囊线段的最短三维距离，确保任意微小跳动红粒子都不漏采样且具备亚像素抗锯齿。
float closestRaySegment(vec3 ro, vec3 rd, vec3 pa, vec3 pb, out float tRay) {
  vec3 v = pb - pa;
  vec3 w = ro - pa;
  float c = dot(v, v);
  if (c < 1e-7) {
    tRay = max(0.0, -dot(rd, w));
    return length((ro + rd * tRay) - pa);
  }
  float b = dot(rd, v);
  float d = dot(rd, w);
  float e = dot(v, w);
  float denom = c - b * b;
  float tc = denom < 1e-6 ? 0.0 : clamp((b * d - e) / denom, 0.0, 1.0);
  float sc = max(0.0, dot(rd, (pa + v * tc) - ro));
  tc = clamp(dot(ro + rd * sc - pa, v) / c, 0.0, 1.0);
  sc = max(0.0, dot(rd, (pa + v * tc) - ro));
  tRay = sc;
  return length((ro + rd * sc) - (pa + v * tc));
}

float rayCapsule(vec3 ro, vec3 rd, vec3 pa, vec3 pb, float r) {
  vec3 ba = pb - pa;
  vec3 oa = ro - pa;
  float baba = dot(ba, ba);
  if (baba < 1e-7) {
    float b = dot(oa, rd);
    float c = dot(oa, oa) - r * r;
    float h = b * b - c;
    if (h < 0.0) return -1.0;
    return -b - sqrt(h);
  }
  float bard = dot(ba, rd);
  float baoa = dot(ba, oa);
  float rdoa = dot(rd, oa);
  float oaoa = dot(oa, oa);
  float a = baba - bard * bard;
  float b = baba * rdoa - baoa * bard;
  float c = baba * oaoa - baoa * baoa - r * r * baba;
  float h = b * b - a * c;
  if (h >= 0.0 && a > 1e-7) {
    float t = (-b - sqrt(h)) / a;
    float y = baoa + t * bard;
    if (y > 0.0 && y < baba) return t;
    vec3 oc = (y <= 0.0) ? oa : ro - pb;
    b = dot(rd, oc);
    c = dot(oc, oc) - r * r;
    h = b * b - c;
    if (h > 0.0) return -b - sqrt(h);
  }
  return -1.0;
}

vec3 sampleStudioEnv(vec3 R, float ao) {
  float dome = smoothstep(-0.65, 0.9, R.y);
  vec3 env = mix(vec3(0.36, 0.35, 0.44), vec3(0.74, 0.75, 0.84), dome);

  float negFront = smoothstep(0.38, 0.76, R.z) * (1.0 - smoothstep(0.18, 0.58, abs(R.x + 0.12)));
  float negPocket1 = smoothstep(0.68, 0.93, dot(R, normalize(vec3(-0.26, 0.18, 0.95))));
  float negPocket2 = smoothstep(0.72, 0.94, dot(R, normalize(vec3(0.32, -0.24, 0.91))));
  float negPocket3 = smoothstep(0.70, 0.93, dot(R, normalize(vec3(-0.48, -0.44, 0.76))));
  float darkFlag = clamp(0.55 * negFront + 0.85 * max(negPocket1, max(negPocket2, negPocket3)), 0.0, 0.94);
  env = mix(env, vec3(0.045, 0.05, 0.065), darkFlag);

  vec3 L1 = normalize(vec3(0.36, 0.79, 0.49));
  float sb1 = smoothstep(0.885, 0.982, dot(R, L1));

  vec3 L2 = normalize(vec3(-0.64, -0.52, 0.56));
  float sb2 = smoothstep(0.925, 0.990, dot(R, L2));

  vec3 L3 = normalize(vec3(-0.58, 0.68, 0.45));
  float sb3 = smoothstep(0.935, 0.991, dot(R, L3));

  vec3 L4 = normalize(vec3(0.76, -0.34, 0.55));
  float sb4 = smoothstep(0.945, 0.993, dot(R, L4));

  vec3 ribbons = vec3(0.97, 0.975, 0.99) * (sb1 * 1.05 + sb2 * 0.95 + sb3 * 0.72 + sb4 * 0.68);
  return env * mix(0.52, 1.0, ao) + ribbons * mix(0.45, 1.0, ao);
}

vec3 shadeBlob(vec3 p, vec3 N, vec3 V) {
  float r = length(p);
  float NoV = clamp(dot(N, V), 0.0, 1.0);

  float ao = clamp(0.5 + mapBlob(p + N * 0.062) / 0.062 * 0.5, 0.18, 1.0);
  float innerDepth = -mapBlob(p - N * 0.078);
  float thinness = smoothstep(0.078, 0.015, innerDepth);

  float lobeWeight = 0.0;
  float totalW = 0.001;
  for (int i = 0; i < 11; i++) {
    vec4 lb = uLobes[i];
    float dist = length(p - lb.xyz);
    float w = exp(-dist * dist * 24.0);
    lobeWeight += w * uLobeHeat[i];
    totalW += w;
  }
  float localHeat = lobeWeight / totalW;

  float protrusion = smoothstep(uCoreRadius + 0.005, uCoreRadius + 0.155, r);
  vec3 np = p / max(r, 1e-4);
  float dirBias = clamp(0.56 + 0.34 * np.x - 0.14 * np.y + 0.18 * abs(np.y), 0.28, 1.22);
  float rimGel = 0.74 + 0.46 * pow(1.0 - NoV, 1.35);

  float redMix = clamp(
    uRedEnv * protrusion * (0.38 + 0.62 * thinness) * localHeat * dirBias * rimGel * mix(0.48, 1.08, ao),
    0.0,
    1.0
  );
  redMix = smoothstep(0.04, 0.80, redMix);

  vec3 graphiteBase = mix(vec3(0.055, 0.058, 0.070), vec3(0.115, 0.118, 0.136), ao);
  vec3 darkOxblood = vec3(0.36, 0.055, 0.086);
  vec3 richOxblood = vec3(0.64, 0.098, 0.148);
  vec3 brightRubyCore = vec3(0.88, 0.175, 0.225) * (1.0 + 0.20 * uBeatGlow);

  vec3 gelColor = mix(darkOxblood, richOxblood, smoothstep(0.10, 0.66, redMix));
  gelColor = mix(gelColor, brightRubyCore, smoothstep(0.58, 0.96, redMix) * (0.48 + 0.52 * thinness));

  float topWrap = clamp(0.55 + 0.45 * dot(N, normalize(vec3(0.28, 0.82, 0.50))), 0.25, 1.0);
  vec3 subsurfaceBody = mix(graphiteBase, gelColor, redMix) * (0.76 + 0.36 * topWrap);

  vec3 R = reflect(-V, N);
  vec3 envRefl = sampleStudioEnv(R, ao);
  float fresnel = 0.14 + 0.74 * pow(1.0 - NoV, 3.3);
  fresnel *= mix(0.58, 1.0, ao);

  vec3 H1 = normalize(normalize(vec3(0.34, 0.76, 0.55)) + V);
  vec3 H2 = normalize(normalize(vec3(-0.62, -0.48, 0.62)) + V);
  float spec1 = pow(max(dot(N, H1), 0.0), 150.0) * 0.62;
  float spec2 = pow(max(dot(N, H2), 0.0), 190.0) * 0.52;

  vec3 col = subsurfaceBody * (1.0 - fresnel * 0.50) + envRefl * fresnel + vec3(0.98, 0.985, 1.0) * (spec1 + spec2) * ao;
  return clamp(col, 0.0, 1.0);
}

vec3 shadeDroplet(vec3 N, vec3 V, float glow) {
  float NoV = clamp(dot(N, V), 0.0, 1.0);
  float rim = pow(1.0 - NoV, 2.0);
  float topLight = clamp(0.5 + 0.5 * dot(N, normalize(vec3(-0.25, 0.72, 0.65))), 0.0, 1.0);

  vec3 coreRed = mix(vec3(0.93, 0.25, 0.28), vec3(1.0, 0.36, 0.38), clamp(glow, 0.0, 1.0));
  vec3 deepEdge = mix(vec3(0.45, 0.08, 0.12), vec3(0.68, 0.13, 0.18), clamp(glow * 0.7, 0.0, 1.0));
  vec3 body = mix(coreRed * (0.86 + 0.32 * topLight), deepEdge, rim * 0.72);

  vec3 H = normalize(normalize(vec3(-0.22, 0.66, 0.72)) + V);
  float spec = pow(max(dot(N, H), 0.0), 82.0) * 0.88;
  float softSpec = pow(max(dot(N, H), 0.0), 15.0) * (0.25 + 0.14 * glow);
  return clamp(body + vec3(1.0, 0.93, 0.92) * (spec + softSpec), 0.0, 1.0);
}

vec4 composeGlassShell(vec3 objCol, float objCov, vec2 q, float px) {
  float r2 = dot(q, q);
  float r = sqrt(r2);
  float mask = 1.0 - smoothstep(1.0 - px * 1.35, 1.0 + px * 1.35, r);
  if (mask <= 0.0001) return vec4(0.0);

  float z = sqrt(max(0.0, 1.0 - min(r2, 1.0)));
  vec2 dir = r > 1e-4 ? q / r : vec2(0.0, 1.0);

  float fresnelRim = smoothstep(0.966, 0.992, r) * (1.0 - smoothstep(0.995, 1.002, r));
  float fresnelWide = pow(1.0 - z, 4.6) * 0.085;
  float rimAngleBias = 0.72 + 0.28 * abs(dot(dir, normalize(vec2(0.72, 0.69))));

  vec2 dirUR = normalize(vec2(0.805, 0.593));
  float angUR = max(0.0, dot(dir, dirUR));
  float arcUR = smoothstep(0.915, 0.996, angUR);
  float radUR = exp(-pow((r - 0.934) / 0.029, 2.0));
  float hiUR = arcUR * radUR * 0.34;

  vec2 dirLL = normalize(vec2(-0.775, -0.632));
  float angLL = max(0.0, dot(dir, dirLL));
  float longArcLL = smoothstep(0.74, 0.985, angLL) * exp(-pow((r - 0.892) / 0.038, 2.0)) * 0.14;

  vec2 pLL = q - vec2(-0.678, -0.502);
  vec2 tLL = vec2(-0.595, 0.804);
  vec2 nLL = vec2(-0.804, -0.595);
  float uLL = dot(pLL, tLL) / 0.135;
  float vLL = dot(pLL, nLL) / 0.042;
  float spotLL = exp(-(uLL * uLL + vLL * vLL)) * 0.24;

  float rimLL = smoothstep(0.80, 0.99, angLL) * fresnelRim * 0.16;

  float rimStrength = fresnelRim * 0.32 * rimAngleBias + fresnelWide;
  float specStrength = hiUR + longArcLL + spotLL + rimLL;

  vec3 glassTint = vec3(0.76, 0.75, 0.89) * (0.016 + rimStrength * 0.88) + vec3(0.96, 0.965, 1.0) * specStrength;
  float glassAlpha = clamp(0.018 + rimStrength * 0.72 + specStrength * 0.85, 0.0, 0.96);
  float glow = uRedEnv * (1.0 - smoothstep(0.28, 0.68 + 0.12 * uBeatGlow, r));
  vec4 emptyGlassPM = vec4(clamp(glassTint + glow * vec3(0.24, 0.024, 0.057), 0.0, 1.0),
                          min(1.0, glassAlpha + glow * 0.28));

  vec3 overObj = clamp(objCol + vec3(0.96, 0.97, 1.0) * (specStrength * 0.55 + fresnelWide * 0.35), 0.0, 1.0);
  vec4 solidObjPM = vec4(overObj, 1.0);

  return mix(emptyGlassPM, solidObjPM, clamp(objCov, 0.0, 1.0)) * mask;
}

vec4 renderSample(vec2 fragCoord) {
  vec2 q = (fragCoord - 0.5 * uRes) / uGlassRadius;
  float px = 1.0 / uGlassRadius;
  float r2 = dot(q, q);
  if (r2 > 1.06) return vec4(0.0);

  vec3 objCol = vec3(0.0);
  float objCov = 0.0;
  float blobDepth = 1e5;

  if (r2 < 0.98) {
    vec3 ro = vec3(0.0, 0.0, 3.6);
    vec3 rd = normalize(vec3(q * 0.96, -3.6));
    vec3 V = -rd;

    // 1. 中央黑红液态金属有机体
    float bBlob = dot(ro, rd);
    float cBlob = dot(ro, ro) - 0.49;
    float disc = bBlob * bBlob - cBlob;
    if (uFoldAmp < 0.025) {
      // 静音时液态瓣已完全收入内核，直接求球面交点，省去逐像素的距离场步进。
      float sphere = bBlob * bBlob - dot(ro, ro) + uCoreRadius * uCoreRadius;
      if (sphere > 0.0) {
        blobDepth = -bBlob - sqrt(sphere);
        vec3 hp = ro + rd * blobDepth;
        objCol = shadeBlob(hp, normalize(hp), V);
        objCov = smoothstep(0.0, px * uCoreRadius, sphere);
      }
    } else if (disc > 0.0) {
      float tStart = max(0.0, -bBlob - sqrt(disc));
      float tEnd = -bBlob + sqrt(disc);
      float t = tStart;
      float minD = 1.0;
      float closestT = t;
      bool hit = false;

      for (int i = 0; i < 58; i++) {
        vec3 p = ro + rd * t;
        float d = mapBlob(p);
        if (d < minD) {
          minD = d;
          closestT = t;
        }
        if (d < 0.00065) {
          float tA = max(tStart, t - 0.006);
          float tB = t;
          for (int r = 0; r < 4; r++) {
            float tm = 0.5 * (tA + tB);
            if (mapBlob(ro + rd * tm) < 0.0) tB = tm;
            else tA = tm;
          }
          closestT = 0.5 * (tA + tB);
          hit = true;
          minD = 0.0;
          break;
        }
        t += d * 0.86;
        if (t > tEnd) break;
      }

      float edgeAA = px * 1.15;
      if (hit || minD < edgeAA) {
        vec3 hp = ro + rd * closestT;
        vec3 hn = calcBlobNormal(hp);
        objCol = shadeBlob(hp, hn, V);
        objCov = hit ? 1.0 : (1.0 - smoothstep(0.0, edgeAA, minD));
        blobDepth = closestT;
      }
    }

    // 2. 全部 12 颗解析胶囊红宝石液滴粒子（支持真实三维前后遮挡、微柔辉边与亚像素抗锯齿）
    float aa = px * 1.15;
    for (int i = 0; i < 12; i++) {
      vec4 dr = uDroplets[i];
      if (dr.w <= 0.0004) continue;

      float projScale = 3.6 / max(1.5, (3.6 - dr.z) * 0.96);
      vec2 projXY = dr.xy * projScale;
      if (length(q - projXY) > 0.14) continue;

      vec3 ax = uDropAxisGlow[i].xyz;
      float glow = uDropAxisGlow[i].w;
      vec3 pa = dr.xyz - ax;
      vec3 pb = dr.xyz + ax;

      float tClose;
      float distAxis = closestRaySegment(ro, rd, pa, pb, tClose);
      float signedEdge = distAxis - dr.w;
      float haloRange = aa + dr.w * 0.55 * glow;
      if (signedEdge >= haloRange) continue;

      float tHit = rayCapsule(ro, rd, pa, pb, dr.w);
      float tSample = tHit > 0.0 ? tHit : tClose;

      if (objCov > 0.99 && tSample > blobDepth + 0.01) continue;

      vec3 hp = ro + rd * tSample;
      vec3 seg = pb - pa;
      float h = clamp(dot(hp - pa, seg) / max(dot(seg, seg), 1e-7), 0.0, 1.0);
      vec3 hn = normalize(hp - (pa + seg * h));

      float coreCov = 1.0 - smoothstep(-aa * 0.35, aa, signedEdge);
      float softHalo = (1.0 - smoothstep(0.0, haloRange, max(0.0, signedEdge))) * 0.24 * glow;
      float dCov = clamp(coreCov + softHalo, 0.0, 1.0);
      vec3 dCol = mix(vec3(0.95, 0.22, 0.28), shadeDroplet(hn, V, glow), clamp(coreCov / max(dCov, 1e-4), 0.0, 1.0));

      if (tSample <= blobDepth + 0.01) {
        float outCov = dCov + objCov * (1.0 - dCov);
        objCol = (dCol * dCov + objCol * objCov * (1.0 - dCov)) / max(outCov, 1e-4);
        objCov = outCov;
        if (coreCov > 0.5) blobDepth = min(blobDepth, tSample);
      } else {
        float behindWeight = dCov * (1.0 - objCov);
        float outCov = objCov + behindWeight;
        objCol = (objCol * objCov + dCol * behindWeight) / max(outCov, 1e-4);
        objCov = outCov;
      }
    }
  }

  return composeGlassShell(objCol, objCov, q, px);
}

void main() {
  vec2 q = (gl_FragCoord.xy - 0.5 * uRes) / uGlassRadius;
  float r = length(q);
  if (r < 1.035) {
    vec4 c1 = renderSample(gl_FragCoord.xy + vec2(-0.22, -0.22));
    vec4 c2 = renderSample(gl_FragCoord.xy + vec2(0.22, 0.22));
    gl_FragColor = 0.5 * (c1 + c2);
  } else {
    gl_FragColor = vec4(0.0);
  }
}
`

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader)
    return null
  }
  return shader
}

function rotate3D(v: Vec3, yaw: number, pitch: number): Vec3 {
  const cy = Math.cos(yaw), sy = Math.sin(yaw)
  const cp = Math.cos(pitch), sp = Math.sin(pitch)
  const x1 = v[0] * cy + v[2] * sy
  const y1 = v[1]
  const z1 = -v[0] * sy + v[2] * cy
  return [
    x1,
    y1 * cp - z1 * sp,
    y1 * sp + z1 * cp,
  ]
}

interface SatelliteParticle {
  baseAngle: number
  baseRadius: number
  baseZ: number
  hopOffset: number
  hopVel: number
  tangentialOffset: number
  tangentialVel: number
  visibility: number
  band: 'low' | 'mid' | 'high'
}

interface JumpingParticle {
  active: boolean
  pos: Vec3
  vel: Vec3
  life: number
  maxLife: number
  size: number
  glow: number
}

interface AudioFrame {
  active: boolean
  meterLevel: number
  low: number
  mid: number
  high: number
  freshPacket: boolean
}

export class VoiceOrbEngine {
  private canvas: HTMLCanvasElement
  private opts: OrbEngineOptions
  private gl: WebGLRenderingContext | null = null
  private ctx2d: CanvasRenderingContext2D | null = null
  private program: WebGLProgram | null = null
  private buffer: WebGLBuffer | null = null
  private uniforms: Record<string, WebGLUniformLocation | null> = {}

  private raf = 0
  private lastTime = 0
  private simTime = 0
  private width = 1
  private height = 1
  private dpr = 1

  // 实测标准化音频电平（供 data-level 精确输出 0..100）与自适应视觉节拍双通道
  private reportedLevel = 0
  private adaptivePeak = 0.22
  private rollingMean = 0.05
  private lastPacketAt = 0
  private lastAnalyserSampleAt = 0

  private bodyEnv = 0.10
  private beatEnv = 0
  private springDisp = 0
  private springVel = 0
  private redEnv = 0
  private lowEnv = 0
  private midEnv = 0.15
  private highEnv = 0.10
  private prevLow = 0
  private prevMid = 0
  private prevHigh = 0

  private pulseTime = -10
  private lastDemoBeatIdx = -1
  private focalLobe = 0
  private secondaryLobe = 4
  private lastBeatAt = -1
  private lastSpawnAt = -1

  private targetYaw = 0
  private targetPitch = 0
  private yaw = 0
  private pitch = 0
  private autoSpin = 0

  private freqBuf = new Uint8Array(0)
  private timeBuf = new Float32Array(0)
  private observer: ResizeObserver

  // 3 颗环绕卫星红液滴（0 号为经典右上方红液滴，有声音时随低频节拍弹跳；1、2 号随中高频错拍跳动）
  private satellites: SatelliteParticle[] = [
    {
      baseAngle: Math.atan2(0.638, 0.448),
      baseRadius: 0.780,
      baseZ: 0.12,
      hopOffset: 0,
      hopVel: 0,
      tangentialOffset: 0,
      tangentialVel: 0,
      visibility: 1,
      band: 'low',
    },
    {
      baseAngle: 2.38, // 左上方卫星点
      baseRadius: 0.70,
      baseZ: 0.16,
      hopOffset: 0,
      hopVel: 0,
      tangentialOffset: 0,
      tangentialVel: 0,
      visibility: 0,
      band: 'mid',
    },
    {
      baseAngle: -0.68, // 右下方卫星点
      baseRadius: 0.73,
      baseZ: 0.10,
      hopOffset: 0,
      hopVel: 0,
      tangentialOffset: 0,
      tangentialVel: 0,
      visibility: 0,
      band: 'high',
    },
  ]

  // 9 颗从鼓起红瓣尖端实时剥离、弹射跳动的红宝石微液滴粒子
  private jumpingDrops: JumpingParticle[] = Array.from({ length: MAX_DROPLETS - 3 }, () => ({
    active: false,
    pos: [0, 0, 0],
    vel: [0, 0, 0],
    life: 0,
    maxLife: 1,
    size: 0.015,
    glow: 0,
  }))

  constructor(canvas: HTMLCanvasElement, initial: OrbEngineOptions) {
    this.canvas = canvas
    this.opts = { ...initial }
    this.initRenderer()
    this.syncEnvelopeImmediate()

    this.observer = new ResizeObserver(() => {
      this.resize()
      this.renderFrame(performance.now())
    })
    this.observer.observe(canvas)
    this.resize()
    this.canvas.dataset.state = 'ready'
    this.canvas.dataset.level = '0'
    this.renderFrame(performance.now())
    this.schedule()
  }

  private initRenderer() {
    const gl = (
      this.canvas.getContext('webgl', { antialias: true, alpha: true, depth: false, stencil: false, premultipliedAlpha: true }) ||
      this.canvas.getContext('experimental-webgl', { alpha: true, premultipliedAlpha: true })
    ) as WebGLRenderingContext | null

    if (gl) {
      const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER)
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER)
      const prog = gl.createProgram()
      if (vs && fs && prog) {
        gl.attachShader(prog, vs)
        gl.attachShader(prog, fs)
        gl.linkProgram(prog)
        if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
          this.gl = gl
          this.program = prog
          gl.useProgram(prog)

          const buf = gl.createBuffer()
          gl.bindBuffer(gl.ARRAY_BUFFER, buf)
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW)
          this.buffer = buf

          const aPos = gl.getAttribLocation(prog, 'aPos')
          gl.enableVertexAttribArray(aPos)
          gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)

          for (const name of [
            'uRes', 'uGlassRadius', 'uCoreRadius', 'uBlendK', 'uFoldAmp',
            'uRedEnv', 'uBeatGlow', 'uPhase', 'uLobes[0]', 'uLobeHeat[0]',
            'uDroplets[0]', 'uDropAxisGlow[0]',
          ]) {
            this.uniforms[name] = gl.getUniformLocation(prog, name)
          }
          this.canvas.dataset.renderer = 'webgl'
          return
        }
      }
      if (vs) gl.deleteShader(vs)
      if (fs) gl.deleteShader(fs)
      if (prog) gl.deleteProgram(prog)
    }

    this.ctx2d = this.canvas.getContext('2d')
    this.canvas.dataset.renderer = '2d'
  }

  private syncEnvelopeImmediate() {
    this.reportedLevel = 0
    this.bodyEnv = this.opts.mode === 'standby' ? 0.03 : 0.11
    this.beatEnv = 0
    this.springDisp = 0
    this.springVel = 0
    this.redEnv = 0
    this.satellites[0].visibility = this.opts.mode === 'standby' ? 0 : 1
    this.satellites[1].visibility = 0
    this.satellites[2].visibility = 0
    this.canvas.dataset.level = '0'
  }

  update(next: OrbEngineOptions) {
    const modeChanged = next.mode !== this.opts.mode
    const sourceLost = (!!this.opts.analyser && !next.analyser) || (!!this.opts.speaker && !next.speaker)
    this.opts = { ...next }
    if (sourceLost) {
      this.reportedLevel = 0
      this.prevLow = this.prevMid = this.prevHigh = 0
      this.canvas.dataset.level = '0'
    }
    if (modeChanged && !next.motion) this.syncEnvelopeImmediate()
    this.renderFrame(performance.now())
    this.schedule()
  }

  /** 单击或直播联动时触发一段富有节奏点与红粒子跳跃的多拍律动演示。 */
  triggerVoicePulse(strength = 1) {
    this.pulseTime = this.simTime
    this.lastDemoBeatIdx = -1
    if (!this.opts.motion) {
      this.bodyEnv = Math.min(0.88, 0.58 * strength)
      this.redEnv = Math.min(0.95, 0.72 * strength)
      this.beatEnv = 0.65 * strength
    } else {
      this.applyBeatKick(0.88 * strength, 0.72, 0.62, true)
    }
    this.renderFrame(performance.now())
    this.schedule()
  }

  rotateBy(dx: number, dy: number) {
    this.targetYaw += dx * 0.0085
    this.targetPitch = Math.max(-0.85, Math.min(0.85, this.targetPitch + dy * 0.0075))
    if (!this.opts.motion) {
      this.yaw = this.targetYaw
      this.pitch = this.targetPitch
    }
    this.renderFrame(performance.now())
  }

  resetView() {
    this.targetYaw = 0
    this.targetPitch = 0
    if (!this.opts.motion) {
      this.yaw = 0
      this.pitch = 0
    }
    this.renderFrame(performance.now())
  }

  private schedule() {
    cancelAnimationFrame(this.raf)
    this.raf = 0
    if (!this.opts.motion || this.opts.suspended) return
    this.lastTime = performance.now()
    const tick = (now: number) => {
      if (!this.opts.motion || this.opts.suspended) {
        this.raf = 0
        return
      }
      // 声音、拖动和点击即时响应。安静时只需低帧率维持轻微呼吸。
      const idle = !this.opts.analyser && !this.opts.speaker?.rms && this.bodyEnv < .14 &&
        this.simTime - this.pulseTime > 2.5 &&
        Math.abs(this.yaw - this.targetYaw) + Math.abs(this.pitch - this.targetPitch) < .002
      if (!idle || now - this.lastTime >= 45) this.renderFrame(now)
      this.raf = requestAnimationFrame(tick)
    }
    this.raf = requestAnimationFrame(tick)
  }

  private resize() {
    const rect = this.canvas.getBoundingClientRect()
    this.dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.width = Math.max(1, Math.round(rect.width * this.dpr))
    this.height = Math.max(1, Math.round(rect.height * this.dpr))
    if (this.canvas.width !== this.width || this.canvas.height !== this.height) {
      this.canvas.width = this.width
      this.canvas.height = this.height
    }
    if (this.gl) this.gl.viewport(0, 0, this.width, this.height)
  }

  private loudnessCurve(rms: number, boost: number): number {
    const gated = Math.max(0, rms - 0.00032)
    if (gated <= 0) return 0
    return Math.min(1, Math.pow(gated * boost * 4.2, 0.52))
  }

  private sampleInput(now: number): AudioFrame | null {
    const boost = this.opts.sensitivity / 100

    // 1. 内置扬声器实时 CoreAudio 电平流（每 ~32ms 更新一帧）
    const spk = this.opts.speaker
    if (spk) {
      const stale = spk.time <= 0 || (spk.rms > 0 && now - spk.time > 220)
      if (stale || spk.rms < 0.00032) {
        this.lastPacketAt = spk.time
        return { active: false, meterLevel: 0, low: 0, mid: 0, high: 0, freshPacket: true }
      }
      const freshPacket = spk.time !== this.lastPacketAt
      this.lastPacketAt = spk.time
      const meterLevel = this.loudnessCurve(spk.rms, boost)
      const low = this.loudnessCurve(spk.low * 1.15, boost)
      const mid = this.loudnessCurve(spk.mid * 1.25, boost)
      const high = this.loudnessCurve(spk.high * 1.45, boost)
      return { active: meterLevel > 0.01, meterLevel, low, mid, high, freshPacket }
    }

    // 2. Web Audio AnalyserNode（覆盖麦克风、系统共享音频、混音器本地音乐与预览视频原声）
    const analyser = this.opts.analyser
    if (!analyser) return null

    if (this.freqBuf.length !== analyser.frequencyBinCount) {
      this.freqBuf = new Uint8Array(analyser.frequencyBinCount)
    }
    if (this.timeBuf.length !== analyser.fftSize) {
      this.timeBuf = new Float32Array(analyser.fftSize)
    }
    analyser.getByteFrequencyData(this.freqBuf)
    analyser.getFloatTimeDomainData(this.timeBuf)

    let sum = 0
    for (let i = 0; i < this.timeBuf.length; i++) {
      const s = this.timeBuf[i]
      sum += s * s
    }
    const rmsRaw = Math.sqrt(sum / Math.max(1, this.timeBuf.length))
    const meterLevel = this.loudnessCurve(rmsRaw, boost)
    if (meterLevel <= 0.01) {
      return { active: false, meterLevel: 0, low: 0, mid: 0, high: 0, freshPacket: true }
    }

    const sr = analyser.context.sampleRate || 48000
    const binHz = sr / analyser.fftSize
    const bandPower = (hzA: number, hzB: number) => {
      const a = Math.max(1, Math.floor(hzA / binHz))
      const b = Math.min(this.freqBuf.length - 1, Math.ceil(hzB / binHz))
      if (b < a) return 0
      let acc = 0
      let maxV = 0
      for (let i = a; i <= b; i++) {
        const v = Math.max(0, this.freqBuf[i] - 14) / 241
        acc += v
        if (v > maxV) maxV = v
      }
      const mean = acc / (b - a + 1)
      return Math.min(1, (mean * 0.55 + maxV * 0.45) * boost * 0.95)
    }

    const freshPacket = now - this.lastAnalyserSampleAt >= 24
    if (freshPacket) this.lastAnalyserSampleAt = now

    return {
      active: true,
      meterLevel,
      low: Math.max(bandPower(55, 280), meterLevel * 0.55),
      mid: Math.max(bandPower(280, 2400), meterLevel * 0.45),
      high: bandPower(2400, 7500),
      freshPacket,
    }
  }

  /** 触发一次节拍脉冲：推进液态瓣焦点、给卫星红点施加弹簧跳动、并从瓣尖弹射红宝石粒子。 */
  private applyBeatKick(strength: number, midWeight: number, highWeight: number, forceBurst = false) {
    const k = Math.min(1.25, Math.max(0.25, strength))
    this.beatEnv = Math.min(1.15, Math.max(this.beatEnv, k * 0.95))
    this.springVel += k * 5.8

    this.focalLobe = (this.focalLobe + 2 + Math.floor(midWeight * 3)) % BASE_DIRS.length
    this.secondaryLobe = (this.focalLobe + 5) % BASE_DIRS.length

    if (!this.opts.droplet) return

    // 1. 3 颗卫星红液滴同步弹性跳起
    this.satellites[0].hopVel += (0.58 + 0.62 * k) * (Math.random() > 0.22 ? 1 : -0.7)
    this.satellites[0].tangentialVel += (Math.random() - 0.46) * 1.05 * k

    this.satellites[1].hopVel += (0.52 + 0.58 * Math.max(0.35, midWeight)) * (Math.random() > 0.28 ? 1 : -0.65)
    this.satellites[1].tangentialVel += (Math.random() - 0.5) * 1.15 * (0.45 + midWeight)

    this.satellites[2].hopVel += (0.48 + 0.65 * Math.max(0.35, highWeight))
    this.satellites[2].tangentialVel += (Math.random() - 0.5) * 1.3 * (0.45 + highWeight)

    // 2. 已在空中的红粒子随新拍点产生二次共振跳跃
    for (const drop of this.jumpingDrops) {
      if (!drop.active) continue
      const rXY = Math.hypot(drop.pos[0], drop.pos[1]) || 1
      const nx = drop.pos[0] / rXY
      const ny = drop.pos[1] / rXY
      drop.vel[0] += (nx * 0.40 - ny * 0.20) * k
      drop.vel[1] += (ny * 0.40 + nx * 0.20) * k
      drop.glow = Math.min(1, drop.glow + 0.7 * k)
    }

    // 3. 从鼓起的花瓣尖端剥离弹射 1–3 颗新红宝石液滴粒子
    const count = forceBurst ? 3 : (k > 0.65 ? 2 : 1)
    for (let c = 0; c < count; c++) {
      this.spawnJumpingParticle(k, c)
    }
  }

  private spawnJumpingParticle(strength: number, offsetIdx = 0) {
    if (!this.opts.droplet) return
    let slot = this.jumpingDrops.find(d => !d.active)
    if (!slot) {
      slot = this.jumpingDrops.reduce((oldest, cur) =>
        cur.life / cur.maxLife > oldest.life / oldest.maxLife ? cur : oldest
      )
    }

    const lobeIdx = (this.focalLobe + offsetIdx * 3 + Math.floor(Math.random() * 2)) % BASE_DIRS.length
    const baseDir = BASE_DIRS[lobeIdx].dir
    const rot = rotate3D(baseDir, this.yaw + this.autoSpin, this.pitch)

    let nx = rot[0]
    let ny = rot[1]
    const xyLen = Math.hypot(nx, ny)
    if (xyLen < 0.35) {
      const randAng = this.simTime * 3.9 + lobeIdx * 2.1
      nx = Math.cos(randAng)
      ny = Math.sin(randAng)
    } else {
      nx /= xyLen
      ny /= xyLen
    }

    const spread = (Math.random() - 0.5) * 0.48
    const ca = Math.cos(spread), sa = Math.sin(spread)
    const dx = nx * ca - ny * sa
    const dy = nx * sa + ny * ca

    const startR = 0.37 + 0.08 * this.bodyEnv
    const speed = 0.98 + 0.82 * Math.min(1.15, strength) + Math.random() * 0.26
    const swirl = (Math.random() - 0.5) * 0.58

    slot.active = true
    slot.pos = [dx * startR, dy * startR, Math.max(-0.10, Math.min(0.24, rot[2] * 0.22))]
    slot.vel = [
      dx * speed - dy * swirl,
      dy * speed + dx * swirl,
      (Math.random() - 0.35) * 0.20,
    ]
    slot.life = 0
    slot.maxLife = 0.78 + Math.random() * 0.48
    slot.size = 0.0138 + Math.min(0.0072, strength * 0.0048 + Math.random() * 0.0024)
    slot.glow = Math.min(1, 0.62 + strength * 0.42)
  }

  private updateDemoPulse(): number {
    const dt = this.simTime - this.pulseTime
    if (dt < 0 || dt > 2.25) return 0
    const beatTimes = [0.0, 0.34, 0.68, 1.06]
    for (let i = beatTimes.length - 1; i >= 0; i--) {
      if (dt >= beatTimes[i] && this.lastDemoBeatIdx < i) {
        this.lastDemoBeatIdx = i
        if (i > 0) this.applyBeatKick(0.84 - i * 0.08, 0.70, 0.58, i === 1)
        break
      }
    }
    if (dt < 0.14) return (dt / 0.14) * 0.78
    if (dt < 1.48) {
      const u = dt - 0.14
      return 0.54 + 0.24 * Math.abs(Math.sin(u * 9.2))
    }
    const r = Math.min(1, (dt - 1.48) / 0.72)
    return 0.56 * Math.pow(1 - r, 2.1)
  }

  private stepPhysics(dt: number, now: number) {
    if (this.opts.motion) {
      this.simTime += dt
      this.autoSpin += dt * (0.13 + 0.24 * this.bodyEnv + 0.18 * this.beatEnv)
      const smooth = 1 - Math.exp(-dt * 9.5)
      this.yaw += (this.targetYaw - this.yaw) * smooth
      this.pitch += (this.targetPitch - this.pitch) * smooth
    }

    const input = this.sampleInput(now)
    const demoEnv = this.updateDemoPulse()

    // 更新精确输出给 data-level 的电平（起音 30ms，释放 95ms，静音迅速归零）
    const rawMeter = input?.active ? input.meterLevel : 0
    const meterTau = rawMeter > this.reportedLevel ? 0.028 : 0.085
    this.reportedLevel += (rawMeter - this.reportedLevel) * (1 - Math.exp(-dt / meterTau))
    if (rawMeter === 0 && this.reportedLevel < 0.008) this.reportedLevel = 0
    const levelInt = Math.round(this.reportedLevel * 100)
    const levelStr = String(levelInt)
    if (this.canvas.dataset.level !== levelStr) this.canvas.dataset.level = levelStr

    let targetBody = 0
    let targetLow = 0.08
    let targetMid = 0.14
    let targetHigh = 0.10
    let soundActive = demoEnv > 0.05

    if (input && input.active) {
      soundActive = true

      // 局部峰值自适应：让系统小音量（如 15%–35% 扬声器音量）同样拥有鲜明的节奏起伏与红点弹射
      this.adaptivePeak = Math.max(0.15, this.adaptivePeak * Math.exp(-dt * 0.55), input.meterLevel)
      const visualEnergy = Math.min(
        1,
        Math.pow(input.meterLevel / (this.adaptivePeak * 0.92), 0.85) * Math.min(1, input.meterLevel * 3.8)
      )

      const normLow = Math.min(1, input.low / Math.max(0.14, this.adaptivePeak))
      const normMid = Math.min(1, input.mid / Math.max(0.14, this.adaptivePeak))
      const normHigh = Math.min(1, input.high / Math.max(0.14, this.adaptivePeak))

      // 归一化的节奏保留轻声细节，用实测响度拉开持续轻声和重音的形变幅度。
      targetBody = Math.max(visualEnergy * (.72 + .28 * input.meterLevel), demoEnv)
      targetLow = normLow
      targetMid = normMid
      targetHigh = normHigh

      if (input.freshPacket) {
        const relRise = (visualEnergy - this.rollingMean) / Math.max(0.08, this.rollingMean)
        const dLow = Math.max(0, normLow - this.prevLow)
        const dMid = Math.max(0, normMid - this.prevMid)
        const dHigh = Math.max(0, normHigh - this.prevHigh)
        this.prevLow = normLow
        this.prevMid = normMid
        this.prevHigh = normHigh
        this.rollingMean += (visualEnergy - this.rollingMean) * 0.24

        const flux = dLow * 1.65 + dMid * 1.40 + dHigh * 0.95 + Math.max(0, relRise) * 0.55

        // 节拍瞬态触发（冷却 64ms，紧跟快节奏音乐鼓点与人声音节）
        if ((flux > 0.16 || relRise > 0.20) && this.simTime - this.lastBeatAt > 0.064) {
          this.lastBeatAt = this.simTime
          this.lastSpawnAt = this.simTime
          this.applyBeatKick(
            Math.min(1.2, 0.35 + flux * 1.1 + visualEnergy * 0.3),
            normMid,
            normHigh
          )
        }
      }

      // 持续长音或平滑旋律兜底节拍器：只要有声音持续播放，每隔 105–155ms 自动弹跳小红点，绝不僵死
      const cadence = 0.155 - 0.055 * visualEnergy
      if (visualEnergy > 0.12 && this.simTime - this.lastSpawnAt > cadence) {
        this.lastSpawnAt = this.simTime
        this.spawnJumpingParticle(0.45 + visualEnergy * 0.55)
        this.satellites[0].hopVel += (0.34 + 0.32 * visualEnergy) * (Math.random() > 0.35 ? 1 : -0.75)
        this.satellites[1].hopVel += 0.30 * visualEnergy
        this.satellites[2].hopVel += 0.28 * visualEnergy
      }
    } else if (!this.opts.motion) {
      this.bodyEnv = this.opts.mode === 'standby' ? 0.03 : 0.11
      this.redEnv = demoEnv > 0 ? 0.72 : 0
      this.beatEnv = 0
      return
    } else {
      this.prevLow *= 0.75
      this.prevMid *= 0.75
      this.prevHigh *= 0.75
      this.rollingMean *= Math.exp(-dt * 4)

      const idleFloor = this.opts.mode === 'standby'
        ? 0.03
        : 0.11 + 0.024 * Math.sin(this.simTime * 1.15)
      targetBody = Math.max(idleFloor, demoEnv)
      targetLow = 0.08 + 0.55 * demoEnv
      targetMid = 0.14 + 0.50 * demoEnv
      targetHigh = 0.10 + 0.45 * demoEnv
    }

    const bodyTau = targetBody > this.bodyEnv ? 0.035 : 0.18
    this.bodyEnv += (targetBody - this.bodyEnv) * (1 - Math.exp(-dt / bodyTau))

    this.beatEnv *= Math.exp(-dt / 0.105)
    const springAccel = -380 * this.springDisp - 18.5 * this.springVel
    this.springVel += springAccel * dt
    this.springDisp = Math.max(-0.14, Math.min(0.28, this.springDisp + this.springVel * dt))

    const activeLevel = Math.max(0, this.bodyEnv - 0.14) / 0.86
    const targetRed = soundActive || activeLevel > 0.04
      ? Math.min(1, Math.pow(activeLevel, 0.70) * 1.18 + this.beatEnv * 0.44)
      : 0
    const redTau = targetRed > this.redEnv ? 0.05 : 0.34
    this.redEnv += (targetRed - this.redEnv) * (1 - Math.exp(-dt / redTau))

    this.lowEnv += (targetLow - this.lowEnv) * (1 - Math.exp(-dt / 0.065))
    this.midEnv += (targetMid - this.midEnv) * (1 - Math.exp(-dt / 0.075))
    this.highEnv += (targetHigh - this.highEnv) * (1 - Math.exp(-dt / 0.055))

    // 更新 3 颗卫星红液滴的弹簧跳动物理
    for (let i = 0; i < this.satellites.length; i++) {
      const sat = this.satellites[i]
      const wantVis = !this.opts.droplet
        ? 0
        : i === 0
          ? (this.opts.mode === 'breath' || soundActive || this.redEnv > 0.08 ? 1 : 0)
          : (soundActive || this.bodyEnv > 0.22 ? Math.min(1, (this.bodyEnv - 0.13) * 2.6) : 0)

      sat.visibility += (wantVis - sat.visibility) * (1 - Math.exp(-dt / (wantVis > sat.visibility ? 0.07 : 0.26)))

      const rForce = -245 * sat.hopOffset - 11.2 * sat.hopVel
      sat.hopVel += rForce * dt
      sat.hopOffset = Math.max(-0.15, Math.min(0.11, sat.hopOffset + sat.hopVel * dt))

      const tForce = -155 * sat.tangentialOffset - 9.2 * sat.tangentialVel
      sat.tangentialVel += tForce * dt
      sat.tangentialOffset = Math.max(-0.26, Math.min(0.26, sat.tangentialOffset + sat.tangentialVel * dt))

      if (soundActive) {
        const bandDrive = sat.band === 'low' ? this.lowEnv : sat.band === 'mid' ? this.midEnv : this.highEnv
        sat.baseAngle += dt * (i === 0 ? 0.28 : i === 1 ? -0.56 : 0.72) * (0.35 + bandDrive)
      } else if (i === 0) {
        const restAngle = Math.atan2(0.638, 0.448)
        const diff = Math.atan2(Math.sin(restAngle - sat.baseAngle), Math.cos(restAngle - sat.baseAngle))
        sat.baseAngle += diff * (1 - Math.exp(-dt * 2.4))
      }
    }

    // 更新 9 颗剥离弹射红液滴粒子的跳跃轨迹、玻璃内壁反弹与磁流体回吸
    for (const drop of this.jumpingDrops) {
      if (!drop.active) continue
      drop.life += dt
      if (drop.life >= drop.maxLife) {
        drop.active = false
        continue
      }
      const u = drop.life / drop.maxLife
      const rXY = Math.hypot(drop.pos[0], drop.pos[1]) || 1e-4
      const nx = drop.pos[0] / rXY
      const ny = drop.pos[1] / rXY

      const pull = u > 0.52 ? -1.55 * ((u - 0.52) / 0.48) : 0.14
      const drag = Math.exp(-dt * 1.95)
      drop.vel[0] = (drop.vel[0] + nx * pull * dt) * drag
      drop.vel[1] = (drop.vel[1] + ny * pull * dt) * drag
      drop.vel[2] *= drag

      drop.pos[0] += drop.vel[0] * dt
      drop.pos[1] += drop.vel[1] * dt
      drop.pos[2] = Math.max(-0.22, Math.min(0.28, drop.pos[2] + drop.vel[2] * dt))

      const newR = Math.hypot(drop.pos[0], drop.pos[1])
      if (newR > 0.855) {
        const s = 0.855 / newR
        drop.pos[0] *= s
        drop.pos[1] *= s
        const vn = drop.vel[0] * nx + drop.vel[1] * ny
        if (vn > 0) {
          drop.vel[0] -= 1.68 * vn * nx
          drop.vel[1] -= 1.68 * vn * ny
        }
      }
      drop.glow *= Math.exp(-dt * 2.8)
    }
  }

  private renderFrame(now: number) {
    const dt = this.lastTime ? Math.min(0.05, Math.max(0.001, (now - this.lastTime) * 0.001)) : 0.016
    this.lastTime = now
    this.stepPhysics(dt, now)

    const glassDiameter = Math.min(this.width * 0.78, this.height * 0.715)
    const glassRadius = Math.max(24, glassDiameter * 0.5)

    const dynEnv = Math.max(0, Math.min(1.08, this.bodyEnv + this.springDisp * 0.65 + this.beatEnv * 0.24))

    if (!this.gl || !this.program) {
      this.renderFallback2D(glassRadius, dynEnv)
      return
    }

    const gl = this.gl
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.useProgram(this.program)

    const blossom = Math.max(0, (dynEnv - 0.12) / 0.88)
    const coreRadius = 0.355 - 0.115 * blossom + .075 * this.reportedLevel
    const blendK = 0.135 - 0.072 * Math.min(1, blossom)
    const foldAmp = blossom * (0.95 + 0.55 * this.highEnv + 0.35 * this.beatEnv)

    const totalYaw = this.yaw + (this.opts.motion ? this.autoSpin : 0.08)
    const totalPitch = this.pitch + (this.opts.motion ? 0.06 * Math.sin(this.simTime * 0.55) : 0.02)

    const lobesData = new Float32Array(11 * 4)
    const heatData = new Float32Array(11)

    for (let i = 0; i < 11; i++) {
      const spec = BASE_DIRS[i]
      const waveA = Math.sin(this.simTime * 4.4 + spec.phase)
      const waveB = Math.cos(this.simTime * 7.0 - spec.phase * 1.4)
      const isPrimary = i === this.focalLobe
      const isSecondary = i === this.secondaryLobe || Math.abs(i - this.focalLobe) === 1
      const beatPunch = isPrimary
        ? 0.115 * this.beatEnv
        : isSecondary
          ? 0.068 * this.beatEnv
          : 0.022 * this.beatEnv

      const ripple = 1 + (0.20 * waveA + 0.12 * waveB) * (0.25 + 0.75 * this.midEnv)
      const reach = Math.min(.49, 0.05 + blossom * (0.278 * spec.scale * ripple) + beatPunch + .095 * this.reportedLevel)
      const radius = 0.152 + blossom * (0.024 * spec.scale + 0.016 * waveA)

      const rotated = rotate3D(spec.dir, totalYaw, totalPitch)
      lobesData[i * 4] = rotated[0] * reach
      lobesData[i * 4 + 1] = rotated[1] * reach
      lobesData[i * 4 + 2] = rotated[2] * reach
      lobesData[i * 4 + 3] = radius

      heatData[i] = Math.max(0, Math.min(1.45, spec.redBias * (0.74 + 0.28 * waveA + (isPrimary ? 0.48 : 0))))
    }

    const dropVecs = new Float32Array(MAX_DROPLETS * 4)
    const dropAxisGlow = new Float32Array(MAX_DROPLETS * 4)

    for (let i = 0; i < 3; i++) {
      const sat = this.satellites[i]
      if (sat.visibility <= 0.01 || !this.opts.droplet) continue
      const idleDrift = this.opts.motion ? 0.012 * Math.sin(this.simTime * 0.9 + i * 2.1) : 0
      const ang = sat.baseAngle + sat.tangentialOffset
      const rad = Math.max(0.48, Math.min(0.86, sat.baseRadius + sat.hopOffset + idleDrift))
      const x = Math.cos(ang) * rad
      const y = Math.sin(ang) * rad

      const baseSize = i === 0 ? 0.0155 : 0.0135
      const pulseScale = 1 + 0.26 * this.beatEnv
      dropVecs[i * 4] = x * 0.96
      dropVecs[i * 4 + 1] = y * 0.96
      dropVecs[i * 4 + 2] = sat.baseZ
      dropVecs[i * 4 + 3] = baseSize * sat.visibility * pulseScale

      const speedStretch = Math.min(0.015, Math.hypot(sat.hopVel, sat.tangentialVel) * 0.012)
      const tilt = ang + Math.PI * 0.42 + sat.hopVel * 0.35
      const halfLen = (0.0080 + speedStretch) * sat.visibility
      dropAxisGlow[i * 4] = Math.cos(tilt) * halfLen
      dropAxisGlow[i * 4 + 1] = Math.sin(tilt) * halfLen
      dropAxisGlow[i * 4 + 2] = 0.002 * sat.visibility
      dropAxisGlow[i * 4 + 3] = Math.min(1, this.beatEnv * 0.95 + Math.abs(sat.hopVel) * 0.55)
    }

    for (let i = 0; i < this.jumpingDrops.length; i++) {
      const d = this.jumpingDrops[i]
      if (!d.active || !this.opts.droplet) continue
      const u = d.life / d.maxLife
      // 前 70% 航程保持饱满圆润水滴体积，后 30% 平滑收缩回融，视觉清晰醒目
      const fade = u < 0.08 ? u / 0.08 : u < 0.70 ? 1.0 : Math.pow(1 - (u - 0.70) / 0.30, 1.25)
      if (fade <= 0.02) continue

      const idx = i + 3
      dropVecs[idx * 4] = d.pos[0] * 0.96
      dropVecs[idx * 4 + 1] = d.pos[1] * 0.96
      dropVecs[idx * 4 + 2] = d.pos[2]
      dropVecs[idx * 4 + 3] = d.size * fade * (1 + 0.18 * this.beatEnv)

      const vx = d.vel[0], vy = d.vel[1]
      const vLen = Math.hypot(vx, vy)
      const dirX = vLen > 0.02 ? vx / vLen : -d.pos[1]
      const dirY = vLen > 0.02 ? vy / vLen : d.pos[0]
      const stretch = Math.min(d.size * 1.10, d.size * (0.36 + vLen * 0.40)) * fade

      dropAxisGlow[idx * 4] = dirX * stretch
      dropAxisGlow[idx * 4 + 1] = dirY * stretch
      dropAxisGlow[idx * 4 + 2] = d.vel[2] * 0.004 * fade
      dropAxisGlow[idx * 4 + 3] = Math.min(1, d.glow + this.beatEnv * 0.55)
    }

    gl.uniform2f(this.uniforms.uRes, this.width, this.height)
    gl.uniform1f(this.uniforms.uGlassRadius, glassRadius)
    gl.uniform1f(this.uniforms.uCoreRadius, coreRadius)
    gl.uniform1f(this.uniforms.uBlendK, blendK)
    gl.uniform1f(this.uniforms.uFoldAmp, foldAmp)
    gl.uniform1f(this.uniforms.uRedEnv, this.redEnv)
    gl.uniform1f(this.uniforms.uBeatGlow, Math.min(1, this.beatEnv))
    gl.uniform3f(
      this.uniforms.uPhase,
      this.simTime * 1.6 + totalYaw * 1.4,
      this.simTime * 1.35 - totalPitch * 1.2,
      this.simTime * 1.15
    )
    gl.uniform4fv(this.uniforms['uLobes[0]'], lobesData)
    gl.uniform1fv(this.uniforms['uLobeHeat[0]'], heatData)
    gl.uniform4fv(this.uniforms['uDroplets[0]'], dropVecs)
    gl.uniform4fv(this.uniforms['uDropAxisGlow[0]'], dropAxisGlow)

    gl.drawArrays(gl.TRIANGLES, 0, 6)
  }

  private renderFallback2D(glassRadius: number, dynEnv: number) {
    const ctx = this.ctx2d
    if (!ctx) return
    const cx = this.width * 0.5
    const cy = this.height * 0.5
    ctx.clearRect(0, 0, this.width, this.height)

    const blossom = Math.max(0, (dynEnv - 0.12) / 0.88)
    const blobR = glassRadius * (0.37 + 0.11 * blossom)
    ctx.save()
    ctx.translate(cx, cy)
    ctx.beginPath()
    const steps = 96
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2
      const lobes = Math.sin(a * 7 + this.simTime * 3 + this.yaw) * 0.14 * blossom +
        Math.cos(a * 5 - this.simTime * 2.2) * 0.09 * blossom
      const r = blobR * (1 + lobes)
      const x = Math.cos(a) * r
      const y = Math.sin(a) * r
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.closePath()
    const grad = ctx.createRadialGradient(-blobR * 0.18, -blobR * 0.12, blobR * 0.1, blobR * 0.18, blobR * 0.15, blobR * 1.15)
    grad.addColorStop(0, '#2B2D34')
    grad.addColorStop(0.58, '#34343A')
    grad.addColorStop(1, this.redEnv > 0.15 ? '#A8293A' : '#3C3D44')
    ctx.fillStyle = grad
    ctx.fill()

    if (this.opts.droplet) {
      ctx.fillStyle = '#F23D48'
      for (const sat of this.satellites) {
        if (sat.visibility <= 0.05) continue
        const ang = sat.baseAngle + sat.tangentialOffset
        const rad = (sat.baseRadius + sat.hopOffset) * glassRadius
        ctx.beginPath()
        ctx.arc(Math.cos(ang) * rad, -Math.sin(ang) * rad, glassRadius * 0.024 * sat.visibility, 0, Math.PI * 2)
        ctx.fill()
      }
      for (const d of this.jumpingDrops) {
        if (!d.active) continue
        const u = d.life / d.maxLife
        const fade = u < 0.7 ? 1 : 1 - (u - 0.7) / 0.3
        ctx.beginPath()
        ctx.arc(d.pos[0] * glassRadius, -d.pos[1] * glassRadius, glassRadius * d.size * 1.5 * fade, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    ctx.strokeStyle = 'rgba(225, 224, 245, 0.36)'
    ctx.lineWidth = Math.max(1.2, glassRadius * 0.01)
    ctx.beginPath()
    ctx.arc(0, 0, glassRadius, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.observer.disconnect()
    if (this.gl) {
      if (this.buffer) this.gl.deleteBuffer(this.buffer)
      if (this.program) this.gl.deleteProgram(this.program)
    }
  }
}
