import React, { useEffect, useRef, useState } from 'react';

const VS = `
  attribute vec3 a_pos;
  attribute vec3 a_norm;
  attribute vec2 a_uv;
  uniform mat4 u_proj;
  uniform mat4 u_view;
  uniform mat4 u_model;
  uniform mat3 u_normMat;
  varying vec3 v_worldPos;
  varying vec3 v_localPos;
  varying vec3 v_norm;
  varying vec2 v_uv;
  void main() {
    vec4 wp = u_model * vec4(a_pos, 1.0);
    v_worldPos = wp.xyz;
    v_localPos = a_pos;
    v_norm = normalize(u_normMat * a_norm);
    v_uv = a_uv;
    gl_Position = u_proj * u_view * wp;
  }
`;

const FS = `
  precision highp float;
  varying vec3 v_worldPos;
  varying vec3 v_localPos;
  varying vec3 v_norm;
  varying vec2 v_uv;

  uniform vec3 u_camPos;
  uniform float u_mat;
  uniform vec3 u_color;
  uniform float u_alpha;
  uniform float u_isHead;
  uniform float u_blushBoost;

  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  float noise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i), hash(i + vec3(1.0,0.0,0.0)), f.x),
          mix(hash(i + vec3(0.0,1.0,0.0)), hash(i + vec3(1.0,1.0,0.0)), f.x), f.y),
      mix(mix(hash(i + vec3(0.0,0.0,1.0)), hash(i + vec3(1.0,0.0,1.0)), f.x),
          mix(hash(i + vec3(0.0,1.0,1.0)), hash(i + vec3(1.0,1.0,1.0)), f.x), f.y),
      f.z
    );
  }

  void main() {
    if (u_mat > 6.5 && u_mat < 7.5) {
      float r = length(v_localPos.xz);
      float core = smoothstep(1.0, 0.08, r);
      float a = pow(core, 1.75) * u_alpha;
      vec3 shCol = vec3(0.05, 0.10, 0.20);
      gl_FragColor = vec4(shCol * a, a);
      return;
    }

    if (u_mat > 7.5) {
      vec3 N = normalize(v_norm);
      vec3 V = normalize(u_camPos - v_worldPos);
      float rim = pow(1.0 - abs(dot(N, V)), 1.5);
      vec3 col = mix(u_color, vec3(1.0), 0.55 + 0.45 * rim);
      gl_FragColor = vec4(col * u_alpha, u_alpha);
      return;
    }

    vec3 N = normalize(v_norm);
    vec3 V = normalize(u_camPos - v_worldPos);
    if (dot(N, V) < 0.0) N = -N;

    vec3 Lkey = normalize(vec3(0.58, 0.76, 0.68));
    vec3 Lfill = normalize(vec3(-0.72, 0.25, 0.45));
    vec3 Lrim = normalize(vec3(-0.25, 0.55, -0.85));
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    vec3 col = u_color;

    if (u_mat < 0.5) {
      float g1 = noise(v_localPos * 38.0);
      N = normalize(N + vec3(g1 - 0.5) * 0.06);
      float ndl = dot(N, Lkey);
      float wrap = clamp((ndl + 0.52) / 1.52, 0.0, 1.0);
      float sss = smoothstep(0.0, 0.65, wrap) * (1.0 - smoothstep(0.55, 1.0, wrap));

      vec3 baseSnow = mix(vec3(0.62, 0.76, 0.94), vec3(1.0, 0.992, 0.978), smoothstep(0.08, 0.88, wrap));
      baseSnow += vec3(0.06, 0.10, 0.16) * sss;

      if (u_isHead > 0.5) {
        float dL = length((v_localPos - vec3(-0.27, -0.07, 0.39)) * vec3(1.0, 1.35, 1.0));
        float dR = length((v_localPos - vec3( 0.27, -0.07, 0.39)) * vec3(1.0, 1.35, 1.0));
        float blush = smoothstep(0.21, 0.02, min(dL, dR)) * (0.48 + 0.32 * u_blushBoost);
        baseSnow = mix(baseSnow, vec3(1.0, 0.42, 0.54), blush);
      }

      baseSnow *= (0.84 + 0.16 * (N.y * 0.5 + 0.5));
      float spec = pow(max(dot(N, normalize(Lkey + V)), 0.0), 32.0) * 0.16;
      float glint = smoothstep(0.84, 0.97, noise(v_localPos * 95.0 + V * 2.4)) * max(ndl, 0.0) * 0.7;
      float backRim = max(dot(N, Lrim), 0.0) * 0.35 + fresnel * 0.65;
      col = baseSnow + vec3(spec + glint) + vec3(0.55, 0.82, 1.0) * 0.32 * backRim;
    } else if (u_mat < 1.5) {
      vec2 st = v_uv * vec2(32.0, 14.0);
      vec2 cell = fract(st) - 0.5;
      float knitRib = sin((abs(cell.x) * 1.4 + cell.y) * 6.28318) * 0.5 + 0.5;
      float band = fract(v_uv.y * 2.5);
      vec3 yarn = u_color;
      if (band > 0.68 && band < 0.84) yarn = vec3(0.98, 0.95, 0.89);
      else if (band >= 0.84 && band < 0.90) yarn = vec3(0.96, 0.74, 0.24);
      yarn *= (0.86 + 0.18 * knitRib);
      float wrap = clamp((dot(N, Lkey) + 0.45) / 1.45, 0.0, 1.0);
      col = mix(yarn * 0.45, yarn * 1.08, wrap) + yarn * max(dot(N, Lfill), 0.0) * 0.25 + mix(yarn, vec3(1.0, 0.95, 0.9), 0.5) * fresnel * 0.36;
    } else if (u_mat < 2.5) {
      float fuzz = noise(v_localPos * 50.0);
      float wrap = clamp((dot(N, Lkey) + 0.6) / 1.6, 0.0, 1.0);
      col = mix(vec3(0.76, 0.81, 0.90), vec3(1.0, 0.98, 0.94), wrap) * (0.93 + 0.10 * fuzz) + vec3(1.0, 0.98, 0.95) * fresnel * 0.40;
    } else if (u_mat < 3.5) {
      float ridge = smoothstep(0.25, 0.75, sin(v_uv.y * 55.0) * 0.5 + 0.5);
      float wrap = clamp((dot(N, Lkey) + 0.5) / 1.5, 0.0, 1.0);
      vec3 base = mix(vec3(0.84, 0.25, 0.04), vec3(1.0, 0.54, 0.12), wrap) * (0.93 + 0.09 * ridge) + vec3(1.0, 0.45, 0.08) * v_uv.y * 0.22;
      float spec = pow(max(dot(N, normalize(Lkey + V)), 0.0), 38.0) * 0.34;
      col = base + vec3(spec) + vec3(1.0, 0.75, 0.4) * fresnel * 0.25;
    } else if (u_mat < 4.5) {
      float irisBounce = smoothstep(-0.1, -0.85, N.y) * smoothstep(0.2, 0.9, N.z);
      vec3 eyeBase = mix(vec3(0.035, 0.035, 0.048), vec3(0.16, 0.11, 0.09), irisBounce);
      float catch1 = smoothstep(0.962, 0.978, max(dot(N, normalize(normalize(vec3(-0.42, 0.55, 0.95)) + V)), 0.0));
      float catch2 = smoothstep(0.985, 0.993, max(dot(N, normalize(normalize(vec3( 0.48, -0.38, 0.92)) + V)), 0.0));
      col = eyeBase + vec3(1.0) * (catch1 + catch2 * 0.85) + vec3(0.45, 0.7, 1.0) * fresnel * 0.22;
    } else if (u_mat < 5.5) {
      float wrap = clamp((dot(N, Lkey) + 0.35) / 1.35, 0.0, 1.0);
      col = mix(vec3(0.24, 0.13, 0.07), vec3(0.50, 0.30, 0.17), wrap) + vec3(0.65, 0.48, 0.32) * fresnel * 0.22;
    } else {
      float wrap = clamp((dot(N, Lkey) + 0.35) / 1.35, 0.0, 1.0);
      float spec = pow(max(dot(N, normalize(Lkey + V)), 0.0), 48.0) * 0.42;
      col = mix(u_color * 0.42, u_color * 1.12, wrap) + vec3(spec) + u_color * fresnel * 0.28;
    }

    col = col / (1.0 + max(col - 0.92, 0.0) * 0.55);
    gl_FragColor = vec4(clamp(col, 0.0, 1.0) * u_alpha, u_alpha);
  }
`;

const M4 = {
  identity: () => new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]),
  persp(fov, aspect, near, far) {
    const f = 1 / Math.tan(fov * 0.5), nf = 1 / (near - far);
    return new Float32Array([f/aspect,0,0,0, 0,f,0,0, 0,0,(far+near)*nf,-1, 0,0,2*far*near*nf,0]);
  },
  lookAt(eye, target, up) {
    let zx = eye[0]-target[0], zy = eye[1]-target[1], zz = eye[2]-target[2];
    let len = Math.hypot(zx,zy,zz) || 1; zx/=len; zy/=len; zz/=len;
    let xx = up[1]*zz - up[2]*zy, xy = up[2]*zx - up[0]*zz, xz = up[0]*zy - up[1]*zx;
    len = Math.hypot(xx,xy,xz) || 1; xx/=len; xy/=len; xz/=len;
    const yx = zy*xz - zz*xy, yy = zz*xx - zx*xz, yz = zx*xy - zy*xx;
    return new Float32Array([
      xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
      -(xx*eye[0]+xy*eye[1]+xz*eye[2]), -(yx*eye[0]+yy*eye[1]+yz*eye[2]), -(zx*eye[0]+zy*eye[1]+zz*eye[2]), 1
    ]);
  },
  mul(a, b) {
    const o = new Float32Array(16);
    for (let i = 0; i < 4; i++) {
      const a0 = a[i], a1 = a[i+4], a2 = a[i+8], a3 = a[i+12];
      o[i]    = a0*b[0]  + a1*b[1]  + a2*b[2]  + a3*b[3];
      o[i+4]  = a0*b[4]  + a1*b[5]  + a2*b[6]  + a3*b[7];
      o[i+8]  = a0*b[8]  + a1*b[9]  + a2*b[10] + a3*b[11];
      o[i+12] = a0*b[12] + a1*b[13] + a2*b[14] + a3*b[15];
    }
    return o;
  },
  translate: (m, x, y, z) => M4.mul(m, new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1])),
  scale: (m, x, y, z) => M4.mul(m, new Float32Array([x,0,0,0, 0,y,0,0, 0,0,z,0, 0,0,0,1])),
  rotX: (m, r) => { const c=Math.cos(r), s=Math.sin(r); return M4.mul(m, new Float32Array([1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1])); },
  rotY: (m, r) => { const c=Math.cos(r), s=Math.sin(r); return M4.mul(m, new Float32Array([c,0,-s,0, 0,1,0,0, s,0,c,0, 0,0,0,1])); },
  rotZ: (m, r) => { const c=Math.cos(r), s=Math.sin(r); return M4.mul(m, new Float32Array([c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,0,1])); },
  normalMat3(m) {
    const a00=m[0], a01=m[1], a02=m[2], a10=m[4], a11=m[5], a12=m[6], a20=m[8], a21=m[9], a22=m[10];
    const b01 = a22*a11 - a12*a21, b11 = -a22*a10 + a12*a20, b21 = a21*a10 - a11*a20;
    let det = a00*b01 + a01*b11 + a02*b21;
    if (Math.abs(det) < 1e-8) return new Float32Array([1,0,0, 0,1,0, 0,0,1]);
    det = 1 / det;
    return new Float32Array([
      b01*det, (-a22*a01 + a02*a21)*det, (a12*a01 - a02*a11)*det,
      b11*det, (a22*a00 - a02*a20)*det, (-a12*a00 + a02*a10)*det,
      b21*det, (-a21*a00 + a01*a20)*det, (a11*a00 - a01*a10)*det
    ]);
  }
};

function mergeGeoms(list) {
  const pos = [], norm = [], uv = [], idx = [];
  let offset = 0;
  for (const g of list) {
    pos.push(...g.pos); norm.push(...g.norm); uv.push(...g.uv);
    for (const i of g.idx) idx.push(i + offset);
    offset += g.pos.length / 3;
  }
  return { pos, norm, uv, idx };
}

function buildParametricSurface(segU, segV, evalPt) {
  const pos = [], norm = [], uv = [], idx = [];
  const eps = 0.002;
  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV;
    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU;
      const p = evalPt(u, v);
      const pu1 = evalPt(u + eps, v), pu0 = evalPt(u - eps, v);
      const pv1 = evalPt(u, Math.min(1, v + eps)), pv0 = evalPt(u, Math.max(0, v - eps));
      const tux = pu1[0]-pu0[0], tuy = pu1[1]-pu0[1], tuz = pu1[2]-pu0[2];
      const tvx = pv1[0]-pv0[0], tvy = pv1[1]-pv0[1], tvz = pv1[2]-pv0[2];
      let nx = tuy*tvz - tuz*tvy, ny = tuz*tvx - tux*tvz, nz = tux*tvy - tuy*tvx;
      let nl = Math.hypot(nx, ny, nz);
      if (nl < 1e-7) { nl = Math.hypot(p[0], p[1], p[2]) || 1; nx = p[0]; ny = p[1]; nz = p[2]; }
      nx /= nl; ny /= nl; nz /= nl;
      if (nx*p[0] + ny*p[1] + nz*p[2] < 0) { nx = -nx; ny = -ny; nz = -nz; }
      pos.push(p[0], p[1], p[2]); norm.push(nx, ny, nz); uv.push(u, v);
    }
  }
  const stride = segU + 1;
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * stride + iu, b = a + 1, c = a + stride, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  return { pos, norm, uv, idx };
}

function createSnowballGeom(rx, ry, rz, segU, segV, mode) {
  return buildParametricSurface(segU, segV, (u, v) => {
    const phi = u * Math.PI * 2;
    const theta = Math.max(0.001, Math.min(Math.PI - 0.001, v * Math.PI));
    const sx = Math.sin(theta) * Math.sin(phi), sy = Math.cos(theta), sz = Math.sin(theta) * Math.cos(phi);
    const rMod = 1.0 + 0.011 * (Math.sin(3.0 * sx + 2.2 * sy) * Math.cos(3.1 * sz));
    let x = sx * rx * rMod, y = sy * ry * rMod, z = sz * rz * rMod;
    if (mode === 'base') {
      const pear = 1.0 - 0.11 * sy;
      x *= pear; z *= pear;
      if (sy < -0.78) { const t = (-0.78 - sy) / 0.22; y += t * t * 0.11 * ry; }
    } else if (mode === 'head') {
      const cheekY = Math.exp(-Math.pow((sy + 0.22) / 0.36, 2));
      const front = Math.max(0, sz + 0.15);
      const sideCheek = 0.45 + 0.55 * Math.pow(Math.abs(sx), 1.3);
      x += Math.sign(sx) * cheekY * front * sideCheek * 0.12 * 0.85;
      z += cheekY * Math.max(0, sz) * 0.05;
      const dEyeL = Math.hypot(sx + 0.33, (sy - 0.13) * 1.15, sz - 0.90);
      const dEyeR = Math.hypot(sx - 0.33, (sy - 0.13) * 1.15, sz - 0.90);
      z -= (Math.exp(-dEyeL * dEyeL * 24.0) + Math.exp(-dEyeR * dEyeR * 24.0)) * 0.022;
    }
    return [x, y, z];
  });
}

function createTubeGeom(pts, radii, radialSegs = 12, closed = false, aspectY = 1.0, ridgeAmp = 0.0) {
  const pos = [], norm = [], uv = [], idx = [], N = pts.length, tangents = [];
  for (let i = 0; i < N; i++) {
    const pPrev = pts[closed ? (i - 1 + N) % N : Math.max(0, i - 1)];
    const pNext = pts[closed ? (i + 1) % N : Math.min(N - 1, i + 1)];
    let tx = pNext[0]-pPrev[0], ty = pNext[1]-pPrev[1], tz = pNext[2]-pPrev[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tangents.push([tx/tl, ty/tl, tz/tl]);
  }
  const t0 = tangents[0], up = Math.abs(t0[1]) < 0.9 ? [0,1,0] : [1,0,0];
  let bx = t0[1]*up[2]-t0[2]*up[1], by = t0[2]*up[0]-t0[0]*up[2], bz = t0[0]*up[1]-t0[1]*up[0];
  let bl = Math.hypot(bx,by,bz) || 1; bx/=bl; by/=bl; bz/=bl;
  let nx = by*t0[2]-bz*t0[1], ny = bz*t0[0]-bx*t0[2], nz = bx*t0[1]-by*t0[0];
  const frames = [];
  for (let i = 0; i < N; i++) {
    const ti = tangents[i], dot = nx*ti[0]+ny*ti[1]+nz*ti[2];
    nx -= dot*ti[0]; ny -= dot*ti[1]; nz -= dot*ti[2];
    const nl = Math.hypot(nx,ny,nz) || 1; nx/=nl; ny/=nl; nz/=nl;
    bx = ti[1]*nz-ti[2]*ny; by = ti[2]*nx-ti[0]*nz; bz = ti[0]*ny-ti[1]*nx;
    frames.push({ n:[nx,ny,nz], b:[bx,by,bz], t:ti });
  }
  const rings = [];
  if (!closed && radii[0] > 0.002) {
    for (let c = 3; c >= 1; c--) {
      const ang = (c / 3) * (Math.PI * 0.5), f = frames[0], off = -Math.sin(ang) * radii[0] * 0.85;
      rings.push({ center:[pts[0][0]+f.t[0]*off, pts[0][1]+f.t[1]*off, pts[0][2]+f.t[2]*off], r:Math.cos(ang)*radii[0], f, tCap:-Math.sin(ang), vCoord:0 });
    }
  }
  for (let i = 0; i < N; i++) {
    const vCoord = i / Math.max(1, N - 1);
    const ridge = ridgeAmp > 0 ? (1.0 + ridgeAmp * Math.sin(vCoord * 36.0)) : 1.0;
    rings.push({ center:pts[i], r:radii[i]*ridge, f:frames[i], tCap:0, vCoord });
  }
  if (!closed && radii[N - 1] > 0.002) {
    for (let c = 1; c <= 3; c++) {
      const ang = (c / 3) * (Math.PI * 0.5), f = frames[N - 1], off = Math.sin(ang) * radii[N - 1] * 0.85;
      rings.push({ center:[pts[N-1][0]+f.t[0]*off, pts[N-1][1]+f.t[1]*off, pts[N-1][2]+f.t[2]*off], r:Math.cos(ang)*radii[N-1], f, tCap:Math.sin(ang), vCoord:1 });
    }
  }
  for (let i = 0; i < rings.length; i++) {
    const rg = rings[i], { n, b, t } = rg.f;
    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs, phi = u * Math.PI * 2, ca = Math.cos(phi), sa = Math.sin(phi);
      const rx = ca * rg.r, ry = sa * rg.r * aspectY;
      pos.push(rg.center[0]+n[0]*rx+b[0]*ry, rg.center[1]+n[1]*rx+b[1]*ry, rg.center[2]+n[2]*rx+b[2]*ry);
      const cs = Math.sqrt(Math.max(0, 1 - rg.tCap * rg.tCap));
      let vx = (n[0]*ca + b[0]*(sa/aspectY))*cs + t[0]*rg.tCap;
      let vy = (n[1]*ca + b[1]*(sa/aspectY))*cs + t[1]*rg.tCap;
      let vz = (n[2]*ca + b[2]*(sa/aspectY))*cs + t[2]*rg.tCap;
      const vl = Math.hypot(vx,vy,vz) || 1;
      norm.push(vx/vl, vy/vl, vz/vl); uv.push(u, rg.vCoord);
    }
  }
  const stride = radialSegs + 1, total = closed ? rings.length : rings.length - 1;
  for (let i = 0; i < total; i++) {
    const iNext = closed ? (i + 1) % rings.length : i + 1;
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j, b = a + 1, c = iNext * stride + j, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  return { pos, norm, uv, idx };
}

const Snowman3D = ({ triggerKey = 0, pulseKey = 0, continuousWave = false }) => {
  const canvasRef = useRef(null);
  const continuousWaveRef = useRef(continuousWave);
  const actionRef = useRef({
    jumpTimer: 0,
    waveTimer: 0,
    loveTimer: 0,
    winkTimer: 0,
    nodTimer: 0,
    spawnSparkles: null
  });
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    continuousWaveRef.current = continuousWave;
  }, [continuousWave]);

  // Manual click/tap: full joyful 360 salto jump + sparkles
  useEffect(() => {
    if (!triggerKey) return;
    actionRef.current.jumpTimer = 0.92;
    actionRef.current.waveTimer = 2.0;
    actionRef.current.loveTimer = 1.4;
    actionRef.current.winkTimer = 0.65;
    if (actionRef.current.spawnSparkles) actionRef.current.spawnSparkles(10);
  }, [triggerKey]);

  // 5-second auto-greeting pulse on Greetings screen: cute friendly bounce + wink + sparkles
  useEffect(() => {
    if (!pulseKey) return;
    actionRef.current.nodTimer = 0.52;
    actionRef.current.winkTimer = 0.55;
    actionRef.current.waveTimer = 1.8;
    if (actionRef.current.spawnSparkles) actionRef.current.spawnSparkles(4);
  }, [pulseKey]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', {
      alpha: true,
      antialias: true,
      depth: true,
      premultipliedAlpha: true,
      powerPreference: 'default'
    });
    if (!gl) {
      setFallback(true);
      return;
    }

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const loc = {
      pos: gl.getAttribLocation(prog, 'a_pos'),
      norm: gl.getAttribLocation(prog, 'a_norm'),
      uv: gl.getAttribLocation(prog, 'a_uv'),
      proj: gl.getUniformLocation(prog, 'u_proj'),
      view: gl.getUniformLocation(prog, 'u_view'),
      model: gl.getUniformLocation(prog, 'u_model'),
      normMat: gl.getUniformLocation(prog, 'u_normMat'),
      camPos: gl.getUniformLocation(prog, 'u_camPos'),
      mat: gl.getUniformLocation(prog, 'u_mat'),
      color: gl.getUniformLocation(prog, 'u_color'),
      alpha: gl.getUniformLocation(prog, 'u_alpha'),
      isHead: gl.getUniformLocation(prog, 'u_isHead'),
      blushBoost: gl.getUniformLocation(prog, 'u_blushBoost')
    };

    const buffers = [];
    const uploadMesh = ({ pos, norm, uv, idx }) => {
      const mk = (target, data) => {
        const b = gl.createBuffer();
        gl.bindBuffer(target, b);
        gl.bufferData(target, data, gl.STATIC_DRAW);
        buffers.push(b);
        return b;
      };
      return {
        vboPos: mk(gl.ARRAY_BUFFER, new Float32Array(pos)),
        vboNorm: mk(gl.ARRAY_BUFFER, new Float32Array(norm)),
        vboUv: mk(gl.ARRAY_BUFFER, new Float32Array(uv)),
        ibo: mk(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx)),
        count: idx.length
      };
    };

    const meshBase = uploadMesh(createSnowballGeom(0.76, 0.64, 0.75, 28, 20, 'base'));
    const meshTorso = uploadMesh(createSnowballGeom(0.56, 0.50, 0.55, 26, 18, 'torso'));
    const meshHead = uploadMesh(createSnowballGeom(0.47, 0.44, 0.46, 32, 22, 'head'));

    const buttonGeoms = [[0, 0.14, 0.535, 0.16], [0, -0.09, 0.548, -0.08]].map(([bx, by, bz, tiltX]) => {
      const g = createSnowballGeom(0.056, 0.056, 0.032, 12, 8, 'btn');
      const c = Math.cos(tiltX), s = Math.sin(tiltX);
      for (let i = 0; i < g.pos.length; i += 3) {
        const y = g.pos[i+1], z = g.pos[i+2];
        g.pos[i] += bx; g.pos[i+1] = y*c - z*s + by; g.pos[i+2] = y*s + z*c + bz;
      }
      return g;
    });
    const meshButtons = uploadMesh(mergeGeoms(buttonGeoms));

    const nosePts = [], noseRadii = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      nosePts.push([0, -0.02 + Math.pow(t, 1.7) * 0.045, 0.42 + t * 0.31]);
      noseRadii.push(0.076 * (1 - t * 0.82));
    }
    const meshNose = uploadMesh(createTubeGeom(nosePts, noseRadii, 12, false, 1.0, 0.035));
    const meshEyeSingle = uploadMesh(createSnowballGeom(0.072, 0.080, 0.054, 16, 12, 'eye'));

    const happyPts = [], happyRad = [];
    for (let i = 0; i <= 10; i++) {
      const t = (i / 10) * 2 - 1;
      happyPts.push([t * 0.078, (1 - t * t) * 0.05 - 0.01, (1 - t * t * 0.35) * 0.02]);
      happyRad.push(0.018 * (1 - Math.pow(Math.abs(t), 2.4) * 0.45));
    }
    const meshHappyArc = uploadMesh(createTubeGeom(happyPts, happyRad, 8, false));

    const browPts = [], browRad = [];
    for (let i = 0; i <= 6; i++) {
      const t = (i / 6) * 2 - 1;
      browPts.push([t * 0.068, (1 - t * t) * 0.022, -t * t * 0.012]);
      browRad.push(0.014 * (1 - Math.abs(t) * 0.35));
    }
    const meshBrow = uploadMesh(createTubeGeom(browPts, browRad, 8, false));

    const smilePts = [], smileRad = [];
    for (let i = 0; i <= 12; i++) {
      const t = (i / 12) * 2 - 1, ang = t * 0.42;
      smilePts.push([Math.sin(ang) * 0.435, -0.145 + t * t * 0.068, Math.cos(ang) * 0.448]);
      smileRad.push(0.017 * (1 - Math.pow(Math.abs(t), 2.6) * 0.42));
    }
    const meshSmile = uploadMesh(createTubeGeom(smilePts, smileRad, 8, false));

    const meshBeanieDome = uploadMesh(buildParametricSurface(28, 16, (u, v) => {
      const phi = u * Math.PI * 2, theta = v * Math.PI * 0.54, r = 0.438;
      return [
        Math.sin(theta) * Math.sin(phi) * r,
        Math.cos(theta) * r * 0.96 + Math.pow(1 - v, 1.3) * 0.065,
        Math.sin(theta) * Math.cos(phi) * r - Math.pow(1 - v, 1.6) * 0.055
      ];
    }));

    const cuffPts = [], cuffRad = [];
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2, rib = 1.0 + 0.025 * Math.cos(a * 24.0);
      cuffPts.push([Math.sin(a) * 0.426 * rib, 0.02, Math.cos(a) * 0.426 * rib]);
      cuffRad.push(0.084);
    }
    const meshBeanieCuff = uploadMesh(createTubeGeom(cuffPts, cuffRad, 10, true, 1.25));

    const meshPomPom = uploadMesh(buildParametricSurface(20, 14, (u, v) => {
      const phi = u * Math.PI * 2, theta = Math.max(0.001, Math.min(Math.PI - 0.001, v * Math.PI));
      const sx = Math.sin(theta) * Math.sin(phi), sy = Math.cos(theta), sz = Math.sin(theta) * Math.cos(phi);
      const puff = 0.148 * (1.0 + 0.08 * Math.abs(Math.sin(sx * 7.0) * Math.cos(sy * 7.0) * Math.cos(sz * 7.0)));
      return [sx * puff, sy * puff, sz * puff];
    }));

    const buildLeafGeom = (angleZ, scaleL) => {
      const pts = [], rads = [], c = Math.cos(angleZ), s = Math.sin(angleZ);
      for (let i = 0; i <= 8; i++) {
        const t = i / 8, x0 = t * 0.16 * scaleL, y0 = Math.sin(t * Math.PI) * 0.025;
        pts.push([x0 * c - y0 * s, x0 * s + y0 * c, Math.sin(t * Math.PI) * 0.02]);
        rads.push(Math.sin(t * Math.PI * 0.92 + 0.12) * 0.042 * scaleL);
      }
      return createTubeGeom(pts, rads, 8, false, 0.28);
    };
    const meshHollyLeaves = uploadMesh(mergeGeoms([buildLeafGeom(0.55, 1.0), buildLeafGeom(1.35, 0.85)]));
    const berry1 = createSnowballGeom(0.030, 0.030, 0.030, 10, 8, 'b');
    const berry2 = createSnowballGeom(0.025, 0.025, 0.025, 10, 8, 'b');
    for (let i = 0; i < berry2.pos.length; i += 3) { berry2.pos[i] += 0.036; berry2.pos[i+1] += 0.022; berry2.pos[i+2] += 0.012; }
    const meshHollyBerries = uploadMesh(mergeGeoms([berry1, berry2]));

    const scarfRingPts = [], scarfRingRad = [];
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      scarfRingPts.push([Math.sin(a) * 0.425, -Math.cos(a) * 0.03, Math.cos(a) * 0.425]);
      scarfRingRad.push(0.108);
    }
    const scarfKnotGeom = createSnowballGeom(0.115, 0.105, 0.105, 12, 10, 'k');
    for (let i = 0; i < scarfKnotGeom.pos.length; i += 3) {
      scarfKnotGeom.pos[i] += 0.21; scarfKnotGeom.pos[i+1] -= 0.04; scarfKnotGeom.pos[i+2] += 0.43;
    }
    const meshScarfNeck = uploadMesh(mergeGeoms([createTubeGeom(scarfRingPts, scarfRingRad, 10, true, 0.85), scarfKnotGeom]));

    const tail1Pts = [], tail1Rad = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      tail1Pts.push([t * 0.05, -t * 0.44, Math.sin(t * Math.PI * 0.8) * 0.06 + t * 0.03]);
      tail1Rad.push(0.082 + t * 0.014);
    }
    const meshScarfTail1 = uploadMesh(createTubeGeom(tail1Pts, tail1Rad, 10, false, 0.36));

    const tail2Pts = [], tail2Rad = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      tail2Pts.push([t * 0.11, -t * 0.32, Math.sin(t * Math.PI) * 0.04]);
      tail2Rad.push(0.072 + t * 0.012);
    }
    const meshScarfTail2 = uploadMesh(createTubeGeom(tail2Pts, tail2Rad, 10, false, 0.36));
    const meshScarfFringe = uploadMesh(createSnowballGeom(0.095, 0.042, 0.042, 12, 8, 'f'));

    const buildUpperArm = (side) => {
      const pts = [], rad = [];
      for (let i = 0; i <= 6; i++) {
        const t = i / 6;
        pts.push([side * t * 0.30, t * 0.06 + Math.sin(t * Math.PI) * 0.02, t * 0.02]);
        rad.push(0.036 - t * 0.006);
      }
      return uploadMesh(createTubeGeom(pts, rad, 8, false));
    };

    const buildForeArm = (side) => {
      const mainPts = [], mainRad = [];
      for (let i = 0; i <= 6; i++) {
        const t = i / 6;
        mainPts.push([side * t * 0.30, t * 0.11, t * 0.035]);
        mainRad.push(0.029 - t * 0.008);
      }
      const f1 = createTubeGeom([[side*0.23,0.085,0.028],[side*0.29,0.18,0.05],[side*0.33,0.24,0.06]], [0.019,0.016,0.012], 6, false);
      const f2 = createTubeGeom([[side*0.27,0.10,0.032],[side*0.37,0.15,0.045],[side*0.43,0.18,0.05]], [0.019,0.016,0.012], 6, false);
      const f3 = createTubeGeom([[side*0.26,0.095,0.032],[side*0.36,0.075,0.05],[side*0.41,0.055,0.06]], [0.017,0.014,0.011], 6, false);
      return uploadMesh(mergeGeoms([createTubeGeom(mainPts, mainRad, 8, false), f1, f2, f3]));
    };

    const meshLeftUpper = buildUpperArm(-1), meshLeftFore = buildForeArm(-1);
    const meshRightUpper = buildUpperArm(1), meshRightFore = buildForeArm(1);

    const meshShadow = uploadMesh({
      pos: [-1,0,-1, 1,0,-1, 1,0,1, -1,0,1],
      norm: [0,1,0, 0,1,0, 0,1,0, 0,1,0],
      uv: [0,0, 1,0, 1,1, 0,1],
      idx: [0,2,1, 0,3,2]
    });
    const meshSparkle = uploadMesh(mergeGeoms([
      createSnowballGeom(0.085, 0.022, 0.022, 6, 4, 's'),
      createSnowballGeom(0.022, 0.085, 0.022, 6, 4, 's'),
      createSnowballGeom(0.022, 0.022, 0.085, 6, 4, 's')
    ]));

    const sparkles = Array.from({ length: 10 }, () => ({
      active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, scale: 1, rot: 0, color: [0.6, 0.9, 1.0]
    }));
    actionRef.current.spawnSparkles = (count) => {
      let n = 0;
      for (const s of sparkles) {
        if (!s.active || s.life <= 0) {
          const ang = Math.random() * Math.PI * 2, r = 0.45 + Math.random() * 0.4;
          s.active = true;
          s.x = Math.cos(ang) * r; s.y = 0.8 + Math.random() * 1.1; s.z = Math.sin(ang) * r;
          s.vx = Math.cos(ang) * (0.5 + Math.random() * 0.6);
          s.vy = 0.6 + Math.random() * 0.8;
          s.vz = Math.sin(ang) * (0.5 + Math.random() * 0.6);
          s.maxLife = 0.7 + Math.random() * 0.35; s.life = s.maxLife;
          s.scale = 0.7 + Math.random() * 0.5; s.rot = Math.random() * 6.28;
          s.color = Math.random() > 0.4 ? [0.55, 0.90, 1.0] : [1.0, 0.90, 0.45];
          if (++n >= count) break;
        }
      }
    };

    const drawPart = (mesh, modelMat, matId, color = [1, 1, 1], alpha = 1.0, isHead = 0.0) => {
      gl.uniformMatrix4fv(loc.model, false, modelMat);
      gl.uniformMatrix3fv(loc.normMat, false, M4.normalMat3(modelMat));
      gl.uniform1f(loc.mat, matId);
      gl.uniform3fv(loc.color, color);
      gl.uniform1f(loc.alpha, alpha);
      gl.uniform1f(loc.isHead, isHead);

      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vboPos);
      gl.enableVertexAttribArray(loc.pos);
      gl.vertexAttribPointer(loc.pos, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vboNorm);
      gl.enableVertexAttribArray(loc.norm);
      gl.vertexAttribPointer(loc.norm, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vboUv);
      gl.enableVertexAttribArray(loc.uv);
      gl.vertexAttribPointer(loc.uv, 2, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo);
      gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
    };

    const stepSpring = (s, target, stiffness, damping, dt) => {
      s.vel = (s.vel + (target - s.val) * stiffness * dt) * Math.exp(-damping * dt);
      s.val += s.vel * dt;
    };

    const pomSpringX = { val: 0, vel: 0 }, scarfSpring = { val: 0, vel: 0 };
    let waveBlend = continuousWaveRef.current ? 1 : 0;
    let loveBlend = 0, prevHeadX = 0;
    let blinkTimer = 2.2, blinkAmt = 0;
    let rafId = 0, lastTime = performance.now();

    const render = (now) => {
      rafId = requestAnimationFrame(render);
      if (document.hidden) { lastTime = now; return; }

      const dt = Math.min((now - lastTime) * 0.001, 0.05);
      lastTime = now;
      const t = now * 0.001;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round((canvas.clientWidth || 58) * dpr));
      const h = Math.max(1, Math.round((canvas.clientHeight || 64) * dpr));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }

      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.disable(gl.BLEND);

      const act = actionRef.current;
      const isAlwaysWaving = continuousWaveRef.current;

      if (act.waveTimer > 0) act.waveTimer = Math.max(0, act.waveTimer - dt);
      if (act.winkTimer > 0) act.winkTimer = Math.max(0, act.winkTimer - dt);

      const targetWave = (isAlwaysWaving || act.waveTimer > 0) ? 1 : 0;
      waveBlend += (targetWave - waveBlend) * Math.min(1, dt * (targetWave > 0 ? 9 : 7));

      if (act.loveTimer > 0) { act.loveTimer -= dt; loveBlend += (1 - loveBlend) * Math.min(1, dt * 9); }
      else loveBlend += ((isAlwaysWaving ? 0.32 : 0) - loveBlend) * Math.min(1, dt * 5);

      let nodBounceY = 0, nodSquash = 0;
      if (act.nodTimer > 0) {
        act.nodTimer = Math.max(0, act.nodTimer - dt);
        const np = 1.0 - (act.nodTimer / 0.52);
        nodBounceY = Math.sin(np * Math.PI) * 0.16;
        nodSquash = Math.sin(np * Math.PI * 2) * 0.08;
      }

      let jumpY = 0, jumpSpinY = 0, jumpSquash = 0, hatLift = 0;
      if (act.jumpTimer > 0) {
        act.jumpTimer = Math.max(0, act.jumpTimer - dt);
        const p = 1.0 - (act.jumpTimer / 0.92);
        if (p < 0.16) jumpSquash = -0.17 * Math.sin((p / 0.16) * Math.PI * 0.5);
        else if (p < 0.84) {
          const air = (p - 0.16) / 0.68;
          jumpY = Math.sin(air * Math.PI) * 0.48;
          jumpSpinY = (1 - Math.cos(air * Math.PI)) * Math.PI;
          jumpSquash = Math.sin(air * Math.PI) * 0.11;
          hatLift = Math.sin(air * Math.PI) * 0.10;
        } else {
          jumpSquash = -Math.sin(((p - 0.84) / 0.16) * Math.PI) * 0.14;
        }
      }

      blinkTimer -= dt;
      if (blinkTimer <= 0) {
        blinkAmt = 1.0;
        if (blinkTimer <= -0.12) { blinkAmt = 0.0; blinkTimer = 2.2 + Math.random() * 3.0; }
      }

      const breath = Math.sin(t * 2.4) * 0.015;
      const sway = Math.sin(t * (isAlwaysWaving ? 2.2 : 1.5)) * (isAlwaysWaving ? 0.068 : 0.05);
      const totalSquash = jumpSquash + nodSquash;
      const sy = Math.max(0.7, 1.0 + totalSquash), sxz = 1.0 / Math.sqrt(sy);

      const camYaw = -0.14 + Math.sin(t * 0.65) * 0.18;
      const target = [0, 1.46, 0];
      const camDist = 5.15;
      const camPos = [
        camDist * Math.cos(0.08) * Math.sin(camYaw),
        1.46 + camDist * Math.sin(0.08),
        camDist * Math.cos(0.08) * Math.cos(camYaw)
      ];
      gl.uniformMatrix4fv(loc.proj, false, M4.persp(0.68, w / h, 0.1, 25.0));
      gl.uniformMatrix4fv(loc.view, false, M4.lookAt(camPos, target, [0, 1, 0]));
      gl.uniform3fv(loc.camPos, camPos);
      gl.uniform1f(loc.blushBoost, loveBlend);

      const mRoot = M4.scale(M4.rotY(M4.translate(M4.identity(), 0, jumpY + nodBounceY, 0), jumpSpinY), sxz, sy, sxz);
      drawPart(meshBase, M4.rotZ(M4.translate(mRoot, 0, 0.56, 0), sway * 0.35), 0);

      const torsoLeanZ = sway - waveBlend * 0.09;
      const mTorsoPivot = M4.rotZ(M4.translate(mRoot, 0, 0.96, 0), torsoLeanZ);
      const mTorso = M4.scale(M4.translate(mTorsoPivot, 0, 0.28 + breath * 0.5, 0), 1 + breath * 0.5, 1 + breath, 1 + breath * 0.5);
      drawPart(meshTorso, mTorso, 0);
      drawPart(meshButtons, mTorso, 6, [0.14, 0.15, 0.18]);

      stepSpring(scarfSpring, -torsoLeanZ * 1.4 + Math.sin(t * 2.8) * 0.09, 95, 6.5, dt);
      const berryRed = [0.84, 0.14, 0.22];
      const mScarf = M4.rotX(M4.translate(mTorsoPivot, 0, 0.67 + breath, 0), 0.06);
      drawPart(meshScarfNeck, mScarf, 1, berryRed);

      const mTail1 = M4.rotX(M4.rotZ(M4.translate(mScarf, 0.21, -0.04, 0.44), 0.14 + scarfSpring.val), -0.25 + (jumpY + nodBounceY) * 0.35);
      drawPart(meshScarfTail1, mTail1, 1, berryRed);
      drawPart(meshScarfFringe, M4.translate(mTail1, 0.05, -0.45, 0.03), 2);

      const mTail2 = M4.rotX(M4.rotZ(M4.rotY(M4.translate(mScarf, 0.30, -0.05, 0.38), 0.42), 0.28 + scarfSpring.val * 1.25), -0.26 + (jumpY + nodBounceY) * 0.4);
      drawPart(meshScarfTail2, mTail2, 1, berryRed);
      drawPart(meshScarfFringe, M4.translate(mTail2, 0.11, -0.33, 0.0), 2);

      const mLeftSh = M4.rotZ(M4.translate(mTorsoPivot, -0.49, 0.42, 0.04), Math.sin(t * 2.1) * 0.08 - 0.18);
      drawPart(meshLeftUpper, mLeftSh, 5);
      drawPart(meshLeftFore, M4.rotZ(M4.translate(mLeftSh, -0.29, 0.06, 0.02), -0.15), 5);

      // Warm, inviting continuous greeting wave speed (7.2 rad/s in continuous mode, 12.5 on click burst)
      const waveFreq = (isAlwaysWaving && act.waveTimer <= 0) ? 7.2 : 12.5;
      const rightIdle = -Math.sin(t * 1.9) * 0.07 + 0.18;
      const rightShZ = rightIdle * (1 - waveBlend) + (0.60 + Math.sin(t * waveFreq) * 0.16) * waveBlend;
      const rightElbZ = 0.15 * (1 - waveBlend) + (0.40 + Math.sin(t * waveFreq - 0.65) * 0.36) * waveBlend;
      const mRightSh = M4.rotY(M4.rotZ(M4.translate(mTorsoPivot, 0.49, 0.42, 0.04), rightShZ), -0.20 * waveBlend);
      drawPart(meshRightUpper, mRightSh, 5);
      drawPart(meshRightFore, M4.rotZ(M4.translate(mRightSh, 0.29, 0.06, 0.02), rightElbZ), 5);

      const mHead = M4.rotX(
        M4.rotZ(M4.rotY(M4.translate(mTorsoPivot, 0, 1.07 + breath * 1.1, 0), Math.sin(t * 1.05) * 0.14), -torsoLeanZ * 0.55 + Math.sin(t * 2.2) * 0.06 * waveBlend),
        Math.sin(t * 1.7) * 0.03 - nodBounceY * 0.35
      );
      drawPart(meshHead, mHead, 0, [1, 1, 1], 1.0, 1.0);
      drawPart(meshNose, mHead, 3);

      const smileJoy = Math.max(waveBlend * 0.85, loveBlend, act.jumpTimer > 0 ? 0.95 : 0);
      drawPart(meshSmile, M4.scale(mHead, 1 + smileJoy * 0.14, 1 + smileJoy * 0.18, 1), 6, [0.13, 0.12, 0.15]);

      const isJoySquint = act.jumpTimer > 0.12 && act.jumpTimer < 0.80;
      const isWinkRight = act.winkTimer > 0 && !isJoySquint;

      if (isJoySquint) {
        drawPart(meshHappyArc, M4.rotY(M4.translate(mHead, -0.158, 0.065, 0.432), -0.22), 6, [0.11, 0.11, 0.14]);
      } else {
        drawPart(meshEyeSingle, M4.scale(M4.rotY(M4.translate(mHead, -0.155, 0.065, 0.415), -0.20), 1, 1 - blinkAmt * 0.86, 1), 4);
      }

      if (isJoySquint || isWinkRight) {
        drawPart(meshHappyArc, M4.rotY(M4.translate(mHead, 0.158, 0.065, 0.432), 0.22), 6, [0.11, 0.11, 0.14]);
      } else {
        drawPart(meshEyeSingle, M4.scale(M4.rotY(M4.translate(mHead, 0.155, 0.065, 0.415), 0.20), 1, 1 - blinkAmt * 0.86, 1), 4);
      }

      const browLift = 0.20 + smileJoy * 0.032;
      drawPart(meshBrow, M4.rotZ(M4.rotY(M4.translate(mHead, -0.162, browLift, 0.415), -0.22), 0.10 + smileJoy * 0.12), 5);
      drawPart(meshBrow, M4.rotZ(M4.rotY(M4.translate(mHead, 0.162, browLift - (isWinkRight ? 0.018 : 0), 0.415), 0.22), -0.10 - smileJoy * 0.12), 5);

      const mHat = M4.rotX(M4.rotZ(M4.translate(mHead, 0.015, 0.21 + hatLift, -0.025), -0.10 - hatLift * 0.4), -0.20);
      drawPart(meshBeanieDome, mHat, 1, berryRed);
      drawPart(meshBeanieCuff, mHat, 2);

      const mHolly = M4.rotZ(M4.rotY(M4.translate(mHat, -0.34, 0.055, 0.29), -0.55), 0.15);
      drawPart(meshHollyLeaves, mHolly, 6, [0.11, 0.62, 0.28]);
      drawPart(meshHollyBerries, mHolly, 6, [0.92, 0.14, 0.20]);

      const velX = (mHat[12] - prevHeadX) / Math.max(0.001, dt);
      prevHeadX = mHat[12];
      pomSpringX.vel -= Math.max(-4, Math.min(4, velX * 0.32));
      stepSpring(pomSpringX, 0, 140, 6.2, dt);
      drawPart(meshPomPom, M4.translate(mHat, Math.max(-0.14, Math.min(0.14, pomSpringX.val)), 0.52 + Math.abs(totalSquash) * 0.12, -0.05), 2);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);

      const shShrink = Math.max(0.42, 1.0 - (jumpY + nodBounceY) * 0.62);
      drawPart(meshShadow, M4.scale(M4.translate(M4.identity(), 0, 0.005, 0), 0.95 * shShrink * sxz, 1, 0.92 * shShrink * sxz), 7, [0, 0, 0], 0.28 * shShrink);

      for (const s of sparkles) {
        if (!s.active || s.life <= 0) continue;
        s.life -= dt; s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt; s.vy -= 1.2 * dt; s.rot += dt * 4.5;
        const pop = Math.sin(Math.max(0, s.life / s.maxLife) * Math.PI);
        const sc = s.scale * pop;
        drawPart(meshSparkle, M4.scale(M4.rotZ(M4.rotY(M4.translate(M4.identity(), s.x, s.y, s.z), s.rot), s.rot * 0.7), sc, sc, sc), 8, s.color, pop * 0.95);
      }
      gl.depthMask(true);
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      buffers.forEach((b) => gl.deleteBuffer(b));
      gl.deleteProgram(prog);
    };
  }, []);

  if (fallback) {
    return <img src="/assets/winter/mini-snowman.svg" alt="" draggable="false" />;
  }

  return (
    <canvas
      ref={canvasRef}
      className="dpn-snowman-canvas"
      aria-hidden="true"
    />
  );
};

export default Snowman3D;
