/* 현장 구간 모형 (디오라마)
 * 자료: tools/diorama_build.py 가 만든 public/diorama/<현장>/ (meta.json, terrain.f32, plan.f32, ortho.jpg, trees.f32, struct.bin)
 * 좌표: x = 선로 가로 방향(대략 동쪽), y = 높이(EL − Y0), z = 선로 진행 방향(시점 → 종점, 대략 남쪽). 단위 m
 * 화면에 보이는 글은 한글, 숫자에는 단위 */
import * as THREE from "three";
import { OrbitControls } from "./vendor/OrbitControls.js";
import { makeTrees } from "./trees.js";
import { KTX2Loader } from "./vendor/ktx2/KTX2Loader.js";   // 브이월드 3D 모델 벽면 사진 (Basis KTX2)

const SITE = new URLSearchParams(location.search).get("p") || "pmx4leh55";
const BASE = `./${SITE}/`;
const $ = id => document.getElementById(id);
const D2R = Math.PI / 180;
const srgb = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
const BU = { uNight: { value: 0 } };   // 건물 창 불빛 (밤)
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const staTxt = s => { const k = Math.floor(s / 1000), m = s - k * 1000; return `${k}km${m.toFixed(0).padStart(3, "0")}`; };
const fmt = (n, d = 1) => Number(n).toLocaleString("ko-KR", { minimumFractionDigits: d, maximumFractionDigits: d });

// 궤도 표준 단면 (mm, F.L 기준) — public/track/6-1.json sec 값
const SEC = {
  hsbE: [[-1901, 0], [-1875, 252], [-1843, 283], [-1500, 300], [1500, 300], [1843, 283], [1875, 252], [1901, 0]],
  tclE: [[-1600, 300], [-1600, 510], [-1570, 540], [1570, 540], [1600, 510], [1600, 300]],
  hsbB: [[-1400, 0], [-1400, 122], [1400, 122], [1400, 0]],
  tclB: [[-1400, 122], [-1400, 520], [1400, 520], [1400, 122]],
  rail: [[-75, 0], [75, 0], [75, 18], [10, 30], [10, 135], [37, 148], [37, 172], [-37, 172], [-37, 148], [-10, 135], [-10, 30], [-75, 18]],
  railX: 753.5, railBase: 784 - 172, sl: { x: 761, w: 700, d: 290, z0: 430, z1: 585, pitch: 650 },
};
const SEASONS = [
  { name: "봄", day: 79, tint: [1.0, 1.02, 0.96], sat: 1.05, snow: 0 },
  { name: "여름", day: 172, tint: [0.84, 1.0, 0.78], sat: 1.25, snow: 0 },
  { name: "가을", day: 266, tint: [1.1, 0.96, 0.78], sat: 1.12, snow: 0 },
  { name: "겨울", day: 356, tint: [0.96, 0.96, 1.0], sat: 0.55, snow: 0.85 },
];

const S = { season: [3, 3, 0, 0, 0, 1, 1, 1, 2, 2, 2, 3][new Date().getMonth()], minute: 870, play: false, plan: true, under: false, tree: true, label: true,
  run: true, spd: 1, kmh: 150, trainS: -200, follow: false, lastT: 0 };

// ───────────────────────── 불러오기
const meta = await (await fetch(BASE + "meta.json", { cache: "no-cache" })).json();
const VQ = "?b=" + encodeURIComponent(meta.built || "");   // 자료를 다시 만들면 새로 받음 (예전 자료가 캐시에 남지 않게)
// 이진 자료: 원래 파일, 없으면 웹 게시판(.f32·.bin을 못 올림)의 base64 글 파일(f + ".b64.txt")
const getBuf = async f => {
  try { const r = await fetch(BASE + f + VQ); const ct = r.headers.get("content-type") || ""; if (r.ok && !/text\/html/.test(ct)) return await r.arrayBuffer(); } catch { }
  const r = await fetch(BASE + f + ".b64.txt" + VQ); if (!r.ok) throw new Error(f + " 없음");
  const b = atob((await r.text()).trim()), u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u.buffer;
};
const fetchBin = async (f, T) => new T(await getBuf(f));
$("load-t").textContent = "지형·나무·구조물 불러오는 중";
const [hNow, hPlan0, treeA, structBuf, BLDG] = await Promise.all([
  fetchBin("terrain.f32", Float32Array), meta.planSame ? null : fetchBin("plan.f32", Float32Array), fetchBin("trees.f32", Float32Array),
  getBuf("struct.bin"), meta.bldg ? fetch(BASE + "bldg.json" + VQ).then(r => r.json()).catch(() => []) : [],
]);
const hPlan = hPlan0 || hNow.slice();   // 지하 구간 현장: 완공 지형 = 현재 지형
if (meta.veh && meta.veh.def) S.kmh = meta.veh.def.kmh;
const VEHS = meta.veh ? meta.veh.short : "KTX";
if (meta.short) $("ttl").querySelector("b").textContent = meta.short;
const { nu, nv, step, half, L } = meta, hv = L / 2, base = meta.base;
const TRK = meta.track, NT = TRK.u.length;
const staAt = v => meta.sta0 + (v + hv) / L * (meta.sta1 - meta.sta0);
$("ttl-sub").textContent = `${staTxt(meta.sta0)} ~ ${staTxt(meta.sta1)} · ${fmt(L, 0)} × ${fmt(half * 2, 0)} m`;
// 드론 정사영상을 입힌 현장: 제목 아래에 촬영일 (tools/diorama_drone_jj.py가 meta.drone에 적음)
if (meta.drone && meta.drone.date) {
  const d = document.createElement("div"); d.id = "ttl-drone"; d.className = "num";
  const [y, m, dd] = meta.drone.date.split("-");
  d.textContent = `드론 영상 ${y}.${m}.${dd} 촬영`; d.title = meta.drone.name || "";
  $("ttl").appendChild(d);
}
// 제목 칸이 길어지면 왼쪽 버튼 줄(#tog)·단면 패널(#cut)을 그만큼 내림
const fitTog = () => {
  const tog = $("tog"), tm = $("time"); tog.style.top = ""; tm.style.top = "";
  const tb = $("ttl").getBoundingClientRect(), r = tm.getBoundingClientRect();
  let below = tb.bottom;
  if (r.left < tb.right && r.top < tb.bottom) { tm.style.top = Math.round(tb.bottom + 6) + "px"; below = tb.bottom + 6 + r.height; }   // 좁은 화면: 계절·시각 막대가 제목 칸을 가리지 않게 내림
  const top = Math.max(parseFloat(getComputedStyle(tog).top), Math.round(below + 8));
  tog.style.top = top + "px"; document.documentElement.style.setProperty("--togtop", top + "px");
};
fitTog(); addEventListener("resize", fitTog);
document.title = `${meta.title} · ${staTxt(meta.sta0)}~${staTxt(meta.sta1)} 구간 모형`;

// ───────────────────────── 장면
const canvas = $("c");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.localClippingEnabled = true;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 1, 30000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true; controls.dampingFactor = 0.08;
controls.maxPolarAngle = 88 * D2R; controls.minDistance = 8; controls.maxDistance = 16000;
controls.zoomToCursor = true;

const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -1200, right: 1200, top: 1200, bottom: -1200, near: 10, far: 9000 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.6;
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xdfe8f0, 0x6b5f4f, 0.9);
scene.add(hemi);
const moon = new THREE.DirectionalLight(0x8ea4c8, 0);
moon.position.set(-800, 1500, -600);
scene.add(moon);

// ───────────────────────── 대기: 먼 곳 흐림 · 골짜기 안개(아침에 짙음) · 아침·저녁 빛줄기
//  모든 표준 재질 끝에 한 줄 붙임(ATM.attach). 안개 두께는 '골짜기 바닥'(40 m 칸 최저 → 둘레 120 m 최저 → 고르기)에서 잼
const ATM = (() => {
  const C = 40, gu = Math.ceil(nu * step / C) + 1, gv = Math.ceil(nv * step / C) + 1;
  let f = new Float32Array(gu * gv).fill(1e9);
  for (let i = 0; i < nv; i++) for (let j = 0; j < nu; j++) { const h = hNow[i * nu + j]; if (!Number.isFinite(h)) continue; const k = Math.floor(i * step / C) * gu + Math.floor(j * step / C); if (h < f[k]) f[k] = h; }
  const pass = (r, op) => { const o = new Float32Array(gu * gv); for (let i = 0; i < gv; i++) for (let j = 0; j < gu; j++) { let a = op === "min" ? 1e9 : 0, n = 0;
    for (let di = -r; di <= r; di++) for (let dj = -r; dj <= r; dj++) { const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= gv || jj >= gu) continue; const x = f[ii * gu + jj]; if (x > 1e8) continue; if (op === "min") a = Math.min(a, x); else { a += x; n++; } }
    o[i * gu + j] = op === "min" ? a : n ? a / n : 1e9; } f = o; };
  pass(3, "min"); pass(2, "avg"); pass(2, "avg");
  let lo = 1e9, hi = -1e9; for (const x of f) if (x < 1e8) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
  const dat = new Uint8Array(gu * gv * 4); for (let k = 0; k < gu * gv; k++) { const x = f[k] < 1e8 ? f[k] : lo; dat[k * 4] = Math.round((x - lo) / Math.max(1, hi - lo) * 255); dat[k * 4 + 3] = 255; }
  const tex = new THREE.DataTexture(dat, gu, gv, THREE.RGBAFormat); tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  const u = { uAtmA: { value: new THREE.Vector4(3000, 0.3, 0, 0) },   // x 흐림 거리(m) y 최대
    uAtmB: { value: new THREE.Vector4(28, 0, 500, 0) },                // x 안개 두께(m) y 최대 z 시선 길이(m)
    uAtmF: { value: tex }, uAtmFB: { value: new THREE.Vector4(half, hv, lo, hi - lo) }, uAtmFS: { value: new THREE.Vector2(gu * C, gv * C) },
    uHaze: { value: new THREE.Color() }, uMist: { value: new THREE.Color() }, uSunG: { value: new THREE.Color() }, uSunD: { value: new THREE.Vector3(0, 1, 0) }, uT: { value: 0 } };
  u.uAtmT = u.uT;   // 같은 시간 (물 재질의 uT와 이름이 겹치지 않게)
  const PARS = "uniform vec4 uAtmA; uniform vec4 uAtmB; uniform sampler2D uAtmF; uniform vec4 uAtmFB; uniform vec2 uAtmFS; uniform vec3 uHaze; uniform vec3 uMist; uniform vec3 uSunG; uniform vec3 uSunD; uniform float uAtmT;\nvarying vec3 vAtmW;\n" +
    "float atmH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }\n" +
    "float atmN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(atmH(i), atmH(i + vec2(1.0, 0.0)), f.x), mix(atmH(i + vec2(0.0, 1.0)), atmH(i + vec2(1.0, 1.0)), f.x), f.y); }\n";
  const FS = `
  { vec3 dv = vAtmW - cameraPosition; float d = length(dv);
    float hz = uAtmA.y * (1.0 - exp(-pow(d / uAtmA.x, 1.5)));
    float ht = vAtmW.y - (uAtmFB.z + uAtmFB.w * texture2D(uAtmF, (vAtmW.xz + uAtmFB.xy) / uAtmFS).r);
    float mn = atmN(vAtmW.xz * 0.008 + vec2(uAtmT * 0.012, uAtmT * 0.007)) * 0.65 + atmN(vAtmW.xz * 0.03 - vec2(uAtmT * 0.02, 0.0)) * 0.35;   // 뭉쳤다 옅어지는 안개, 천천히 흐름
    float hm = uAtmB.y * (1.0 - smoothstep(0.0, uAtmB.x * (0.5 + mn), ht)) * smoothstep(-8.0, -2.0, ht) * (1.0 - exp(-d / uAtmB.z)) * (0.35 + 0.95 * mn);
    float sg = pow(max(dot(dv / max(d, 1.0), uSunD), 0.0), 8.0);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, uHaze + uSunG * sg, clamp(hz, 0.0, 0.9));
    gl_FragColor.rgb = mix(gl_FragColor.rgb, uMist + uSunG * sg * 0.6, clamp(hm, 0.0, 0.85)); }`;
  const done = new WeakSet();
  function attach(root) {
    root.traverse(o => { for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) {
      if (done.has(m) || m.userData.noAtm || !(m.isMeshStandardMaterial || m.isMeshBasicMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) continue;
      done.add(m); const ob = m.onBeforeCompile, key = m.customProgramCacheKey();
      m.onBeforeCompile = (sh, r) => { ob.call(m, sh, r); if (sh.fragmentShader.includes("vAtmW")) return;   // 다른 재질을 불러 쓰는 재질: 두 번 붙이지 않음
        Object.assign(sh.uniforms, u);
        sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vAtmW;")
          .replace("#include <project_vertex>", "#include <project_vertex>\n{ vec4 aw = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\naw = instanceMatrix * aw;\n#endif\nvAtmW = (modelMatrix * aw).xyz; }");
        sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\n" + PARS).replace("#include <fog_fragment>", "#include <fog_fragment>" + FS); };
      m.customProgramCacheKey = () => key + "|atm1"; m.needsUpdate = true; } });
  }
  // 빛줄기: 해 쪽으로 기운 띠 56개. 보는 곳 둘레에 흩고, 상자 밖은 지움. 해 높이 2~30°에서만
  const NB = 56, bgeo = new THREE.InstancedBufferGeometry();
  bgeo.setAttribute("position", new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3)); bgeo.setIndex([0, 1, 2, 0, 2, 3]);
  const ia = new Float32Array(NB * 4); let sd0 = 7;
  const rnd = () => (sd0 = (sd0 * 16807) % 2147483647) / 2147483647;
  for (let b = 0; b < NB; b++) { const r = Math.sqrt(rnd()), a = rnd() * 6.283; ia.set([r * Math.cos(a), r * Math.sin(a), 0.012 + 0.05 * rnd() * rnd(), rnd()], b * 4); }
  bgeo.setAttribute("aB", new THREE.InstancedBufferAttribute(ia, 4)); bgeo.instanceCount = NB;
  const bu = { uC: { value: new THREE.Vector3() }, uR: { value: 1000 }, uCol: { value: new THREE.Color() }, uStr: { value: 0 }, uBox: { value: new THREE.Vector2(half, hv) } };
  const beams = new THREE.Mesh(bgeo, new THREE.ShaderMaterial({ uniforms: Object.assign(bu, { uSunD: u.uSunD, uT: u.uT, uAtmF: u.uAtmF, uAtmFB: u.uAtmFB, uAtmFS: u.uAtmFS }),
    vertexShader: `attribute vec4 aB; uniform vec3 uC; uniform float uR; uniform vec3 uSunD; uniform float uT; uniform sampler2D uAtmF; uniform vec4 uAtmFB; uniform vec2 uAtmFS;
      varying vec2 vUv; varying float vA; varying vec3 vW;
      void main() {
        vec2 p = uC.xz + aB.xy * uR + vec2(sin(uT * 0.02 + aB.w * 6.3), cos(uT * 0.017 + aB.w * 5.1)) * uR * 0.06;
        float fl = uAtmFB.z + uAtmFB.w * texture2D(uAtmF, (p + uAtmFB.xy) / uAtmFS).r;
        vec3 A = normalize(uSunD); float len = min(min(uR * (0.7 + 0.9 * aB.w), 1600.0), 220.0 / max(A.y, 0.05));   // 땅에서 220 m 위까지만 (상자 위 하늘로 솟지 않게)
        vec3 P0 = vec3(p.x, fl + 12.0 + 50.0 * fract(aB.w * 7.7), p.y), mid = P0 + A * len * 0.5;   // 땅에서 띄움 (해가 낮으면 띠가 땅에 깔려 보였음)
        vec3 side = normalize(cross(A, mid - cameraPosition));
        vec3 w = P0 + A * (position.y * len) + side * (position.x * aB.z * uR * (0.7 + 0.6 * position.y));
        vUv = vec2(position.x + 0.5, position.y); vW = w;
        vA = (0.45 + 0.55 * sin(uT * 0.35 + aB.w * 40.0)) * smoothstep(uR * 0.08, uR * 0.35, distance(w, cameraPosition));
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: `uniform vec3 uCol; uniform float uStr; uniform vec2 uBox; varying vec2 vUv; varying float vA; varying vec3 vW;
      void main() {
        float x = abs(vUv.x - 0.5) * 2.0, e = exp(-x * x * 3.0) * (1.0 - x);
        float l = smoothstep(0.0, 0.3, vUv.y) * (1.0 - smoothstep(0.5, 1.0, vUv.y));
        float bx = (1.0 - smoothstep(uBox.x - 60.0, uBox.x, abs(vW.x))) * (1.0 - smoothstep(uBox.y - 60.0, uBox.y, abs(vW.z)));
        gl_FragColor = vec4(uCol * e * l * bx * vA * uStr, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
  beams.frustumCulled = false; beams.renderOrder = 3; beams.name = "빛줄기"; scene.add(beams);
  // 해 뜨는 시각(분): 계절마다 한 번 셈
  const SR = {};
  const st = { mist: 0, beam: 0 };
  const toOut = c => c.clone().convertLinearToSRGB();   // 대기는 화면 색(sRGB)에 섞음
  function light(sdFn, sd, day, dusk, bg, season, minute) {
    if (SR[season] == null) { let m = 0; while (m < 720 && sdFn(m).el <= 0) m += 5; SR[season] = m; }
    const sr = SR[season], morn = Math.exp(-(((minute - (sr + 45)) / 95) ** 2));   // 해 뜬 뒤 45분에 가장 짙고 2~3시간 뒤 걷힘
    st.mist = [0.62, 0.66, 0.85, 0.55][season] * Math.max(morn, 0.4 * (1 - day));
    st.beam = smooth(1.5, 6, sd.el) * (1 - smooth(14, 30, sd.el)) * (0.55 + st.mist);
    u.uHaze.value.copy(toOut(bg.clone().lerp(srgb(0.66, 0.76, 0.88), 0.45 * day)));
    const warm = srgb(1.0, 0.72, 0.45);
    u.uSunG.value.copy(toOut(warm.clone().multiplyScalar(0.10 * day + 0.45 * dusk)));
    u.uMist.value.copy(toOut(srgb(0.16, 0.19, 0.26).lerp(srgb(0.93, 0.94, 0.95), day).lerp(srgb(1.0, 0.88, 0.76), dusk * 0.7)));
    u.uSunD.value.copy(sd.v);
    u.uAtmA.value.y = 0.22 + 0.13 * day;
    bu.uCol.value.copy(srgb(1.0, 0.86, 0.62).lerp(srgb(1.0, 0.95, 0.85), smooth(6, 25, sd.el)));
  }
  function tick(dt) {
    u.uT.value += dt;
    const dist = camera.position.distanceTo(controls.target);
    u.uAtmA.value.x = clamp(dist * 2.5, 1800, 24000);
    u.uAtmB.value.y = S.under ? 0 : st.mist;
    bu.uC.value.copy(controls.target); bu.uR.value = clamp(dist * 0.75, 250, 3200);
    bu.uStr.value = S.under ? 0 : 0.16 * st.beam; beams.visible = bu.uStr.value > 0.002;
  }
  return { u, attach, light, tick, beams, st };
})();

// ───────────────────────── 지형
function normalsOf(h) {
  const n = new Float32Array(nu * nv * 3);
  for (let i = 0; i < nv; i++) for (let j = 0; j < nu; j++) {
    const a = h[i * nu + Math.max(0, j - 1)], b = h[i * nu + Math.min(nu - 1, j + 1)];
    const c = h[Math.max(0, i - 1) * nu + j], d = h[Math.min(nv - 1, i + 1) * nu + j];
    const dx = (b - a) / (2 * step), dz = (d - c) / (2 * step), l = Math.hypot(dx, 1, dz), k = (i * nu + j) * 3;
    n[k] = -dx / l; n[k + 1] = 1 / l; n[k + 2] = -dz / l;
  }
  return n;
}
const tGeo = new THREE.BufferGeometry();
{
  const pos = new Float32Array(nu * nv * 3), uv = new Float32Array(nu * nv * 2);
  for (let i = 0; i < nv; i++) for (let j = 0; j < nu; j++) {
    const k = i * nu + j;
    pos[k * 3] = -half + j * step; pos[k * 3 + 1] = hPlan[k]; pos[k * 3 + 2] = -hv + i * step;
    uv[k * 2] = j / (nu - 1); uv[k * 2 + 1] = 1 - i / (nv - 1);
  }
  tGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  tGeo.setAttribute("normal", new THREE.BufferAttribute(normalsOf(hPlan), 3));
  tGeo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  tGeo.setIndex(new THREE.BufferAttribute(terrainIndex(hPlan), 1));
  tGeo.computeBoundingSphere();
}
// 진짜 갱구인지: 그 선로 점 위 지형까지 15 m 안쪽 (옥정포천처럼 상자 끝이 땅속 깊은 터널이면 갱구 처리를 하지 않음)
function isPortal(k) {
  const TR = meta.track, i = clamp(Math.round((TR.v[k] + hv) / step), 0, nv - 1), j = clamp(Math.round((TR.u[k] + half) / step), 0, nu - 1);
  return hNow[i * nu + j] - TR.y[k] < 15;
}
function PORTAL_LIN() { return (window.__LIN || []).map(([a, b, p0, p1]) => [a, b, p0, p1, isPortal(p0), isPortal(p1)]); }
// 터널 뚫기: 지형 칸이 터널 단면(라이닝 바깥 R + 0.6 m) 안에 들면 그 칸을 비워 갱구에 구멍이 나게
function terrainIndex(h) {
  const TR = meta.track, LN = meta.lining || { rOut: 3.85, yc: 3.76 }, R = LN.rOut + 0.6, nT = TR.v.length;
  const rowK = new Int32Array(nv);   // 격자 줄마다 가장 가까운 선로 점
  { let k = 0; for (let i = 0; i < nv; i++) { const v = -hv + i * step; while (k < nT - 1 && Math.abs(TR.v[k + 1] - v) <= Math.abs(TR.v[k] - v)) k++; rowK[i] = k; } }
  const inside = new Uint8Array(nu * nv);
  if (h !== hPlan) { S.tunnelCut = 0; const all = []; for (let i = 0; i < nv - 1; i++) for (let j = 0; j < nu - 1; j++) { const a = i * nu + j, b = a + 1, c = a + nu, d = c + 1; all.push(a, c, b, b, c, d); } return new Uint32Array(all); }   // 현재 모습(공사 전)은 터널이 없으니 뚫지 않음
  for (let i = 0; i < nv; i++) {
    const k = rowK[i];
    // 갱구에서 바깥 8 m ~ 안쪽 40 m만 뚫음. 갱구부 BIM 관이 있는 곳(바깥 8 m ~ 안쪽 a/b)은 그 굵기(5.25 m + 0.6 m)로
    let Rk = 0;
    for (const [a, b, p0, p1, g0, g1] of PORTAL_LIN()) {
      if (g0 && k >= p0 - 8 && k <= p0 + 40) Rk = Math.max(Rk, k <= a ? 5.85 : R);
      if (g1 && k <= p1 + 8 && k >= p1 - 40) Rk = Math.max(Rk, k >= b ? 5.85 : R);
    }
    for (const [s0, s1] of meta.boxT || []) {   // 강릉: 박스(개착·비개착) 입구도 뚫음
      const a = s0 - meta.sta0, b = s1 - meta.sta0;
      if ((k >= a - 8 && k <= a + 15) || (k <= b + 8 && k >= b - 15)) Rk = Math.max(Rk, R);
    }
    if (!Rk) continue;
    for (let j = 0; j < nu; j++) {
      const dx = -half + j * step - TR.u[k]; if (Math.abs(dx) > Rk) continue;
      const dy = h[i * nu + j] - TR.y[k];
      if (dy > -0.5 && dy < LN.yc + Math.sqrt(Rk * Rk - dx * dx)) inside[i * nu + j] = 1;
    }
  }
  const idx = []; let cut = 0;
  for (let i = 0; i < nv - 1; i++) for (let j = 0; j < nu - 1; j++) {
    const a = i * nu + j, b = a + 1, c = a + nu, d = c + 1;
    if (inside[a] || inside[b] || inside[c] || inside[d]) { cut++; continue; }
    idx.push(a, c, b, b, c, d);
  }
  S.tunnelCut = cut;
  return new Uint32Array(idx);
}
const NRM = { now: normalsOf(hNow), plan: tGeo.attributes.normal.array.slice() };
const ortho = await new THREE.TextureLoader().loadAsync(BASE + "ortho.jpg" + VQ);
ortho.colorSpace = THREE.SRGBColorSpace;
ortho.anisotropy = renderer.capabilities.getMaxAnisotropy();
const U = { uTint: { value: new THREE.Vector3(1, 1, 1) }, uSat: { value: 1 }, uSnow: { value: 0 },
  uLU: { value: null }, uLUB: { value: new THREE.Vector2(half, hv) }, uPad: { value: new THREE.Vector4(0, 0, 0, 0) }, uFld: { value: new THREE.Vector4(0, 0, 0, 0) } };
// 논·밭 (수치지도 경지 경계·기호, tools/diorama_landuse_okj.py): 1 m 칸 R = 논, G = 밭. 계절마다 색을 바꿈
if (meta.landuse) { const t = await new THREE.TextureLoader().loadAsync(BASE + "landuse.png" + VQ).catch(() => null); if (t) { t.flipY = false; t.colorSpace = THREE.NoColorSpace; U.uLU.value = t; } }
// 계절별 논·밭 색 (r, g, b, 섞는 정도): 봄 = 갈아엎은 흙, 여름 = 벼·작물 초록, 가을 = 누런 벼, 겨울 = 그루터기 (눈은 따로)
const LU_C = { pad: [[0.40, 0.33, 0.24, 0.45], [0.30, 0.47, 0.16, 0.6], [0.78, 0.63, 0.27, 0.55], [0.52, 0.45, 0.35, 0.35]],
  fld: [[0.46, 0.38, 0.28, 0.3], [0.34, 0.48, 0.20, 0.4], [0.62, 0.52, 0.30, 0.3], [0.55, 0.50, 0.42, 0.25]] };
const tMat = new THREE.MeshStandardMaterial({ map: ortho, roughness: 0.96, metalness: 0 });
tMat.onBeforeCompile = sh => {
  Object.assign(sh.uniforms, U);
  sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vObjN; varying vec2 vLW;")
    .replace("#include <begin_vertex>", "#include <begin_vertex>\nvObjN = normal; vLW = position.xz;");
  sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vObjN; varying vec2 vLW;\nuniform vec3 uTint; uniform float uSat; uniform float uSnow;" + (U.uLU.value ? "\nuniform sampler2D uLU; uniform vec2 uLUB; uniform vec4 uPad; uniform vec4 uFld;" : ""))
    .replace("#include <map_fragment>", `#include <map_fragment>
      { vec3 c = diffuseColor.rgb; float l = dot(c, vec3(0.299, 0.587, 0.114));
        c = mix(vec3(l), c, uSat) * uTint;` + (U.uLU.value ? `
        { vec2 lu = texture2D(uLU, vec2((vLW.x + uLUB.x) / (2.0 * uLUB.x), (vLW.y + uLUB.y) / (2.0 * uLUB.y))).rg;
          float d = 0.45 + 1.9 * l;   // 사진 결(밝고 어두움)은 남김
          c = mix(c, uPad.rgb * d, uPad.a * lu.r);
          c = mix(c, uFld.rgb * d, uFld.a * lu.g); }` : "") + `
        float up = clamp(vObjN.y, 0.0, 1.0);
        c = mix(c, vec3(0.86, 0.88, 0.92), uSnow * smoothstep(0.55, 0.88, up) * (0.7 + 0.3 * smoothstep(0.0, 0.25, l)));
        diffuseColor.rgb = c; }`);
};
const terrain = new THREE.Mesh(tGeo, tMat);
terrain.receiveShadow = true; terrain.castShadow = true;
terrain.name = "지형";
scene.add(terrain);

// ───────────────────────── 물 (하천·연못): 점군이 안 찍힌 골짜기 바닥, 수면 높이는 water.f32
let WATER_U = null;
const water = await (async () => {
  let w; try { w = new Float32Array(await getBuf("water.f32")); } catch { return null; }
  const { nu, nv, half, step } = meta, hv = meta.L / 2, pos = [], dep = [], edg = [], idx = [], id = new Int32Array(nu * nv).fill(-1);
  // 물가: 칸 경계로 자르면 2 m 계단이 보였음 → 물 칸(1)/아닌 칸(0)을 5×5로 고른 값(e)의 0.5 선을 물가로 씀 (화면에서 칸 사이를 이어 매끈한 선)
  //  좁은 물길(1~2칸)은 고른 값이 0.5에 못 미쳐 사라지므로 둘레 5×5 최대값으로 나눠 맞춤. 물 판은 물 칸 둘레 2칸까지
  const R = 2, box = (src) => {   // 3×3 평균, 가로·세로 나눠서 (두 번 하면 5×5 산 모양)
    const t = new Float32Array(nu * nv), o = new Float32Array(nu * nv);
    for (let i = 0; i < nv; i++) for (let j = 0; j < nu; j++) { let s = 0; for (let b = -1; b <= 1; b++) { const jj = j + b; if (jj >= 0 && jj < nu) s += src[i * nu + jj]; } t[i * nu + j] = s; }
    for (let i = 0; i < nv; i++) for (let j = 0; j < nu; j++) { let s = 0; for (let a = -1; a <= 1; a++) { const ii = i + a; if (ii >= 0 && ii < nv) s += t[ii * nu + j]; } o[i * nu + j] = s / 9; }
    return o; };
  const M = new Float32Array(nu * nv); for (let k = 0; k < nu * nv; k++) M[k] = Number.isFinite(w[k]) ? 1 : 0;
  const E = box(box(M));
  const lvl = (i, j) => { let s = 0, n = 0; for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= nv || jj >= nu) continue; const x = w[ii * nu + jj]; if (Number.isFinite(x)) { s += x; n++; } } return n ? s / n : NaN; };
  for (let i = 0; i < nv; i++) for (let j = 0; j < nu; j++) {
    const k = i * nu + j; if (!(E[k] > 0)) continue;
    const y = lvl(i, j); if (!Number.isFinite(y)) continue;
    let mx = 0; for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) { const ii = i + a, jj = j + b; if (ii >= 0 && jj >= 0 && ii < nv && jj < nu) mx = Math.max(mx, E[ii * nu + jj]); }
    id[k] = pos.length / 3; pos.push(-half + j * step, y, -hv + i * step);
    dep.push(M[k] ? y - hNow[k] : -0.3);   // 물 깊이 (둘레 칸은 물가)
    edg.push(Math.min(1, E[k] / Math.max(0.2, mx)));
  }
  for (let i = 0; i < nv - 1; i++) for (let j = 0; j < nu - 1; j++) {
    const a = id[i * nu + j], b = id[i * nu + j + 1], c = id[(i + 1) * nu + j + 1], d = id[(i + 1) * nu + j];
    if (a >= 0 && b >= 0 && c >= 0 && d >= 0) idx.push(a, d, c, a, c, b);
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("aD", new THREE.Float32BufferAttribute(dep, 1)); g.setAttribute("aE", new THREE.Float32BufferAttribute(edg, 1)); g.setIndex(idx); g.computeVertexNormals();
  // 물: 잔물결(여러 방향 물결을 겹쳐 시간에 따라 흐름) + 비스듬히 볼수록 하늘이 비침 + 해 반짝임 + 물가는 얕은 색·투명
  //  계절: 여름은 녹조 낀 초록, 겨울은 가장자리부터 얼음
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.06, metalness: 0, transparent: true });
  const wu = { uDeep: { value: new THREE.Color() }, uShal: { value: new THREE.Color() }, uSky: { value: new THREE.Color() }, uIce: { value: 0 }, uT: ATM.u.uT };
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, wu);
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute float aD; attribute float aE; varying float vD; varying float vE; varying vec2 vWP;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvD = aD; vE = aE; vWP = (modelMatrix * vec4(position, 1.0)).xz;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>
      uniform vec3 uDeep; uniform vec3 uShal; uniform vec3 uSky; uniform float uIce; uniform float uT; varying float vD; varying float vE; varying vec2 vWP;
      float whs(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float wvn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(whs(i), whs(i + vec2(1.0, 0.0)), f.x), mix(whs(i + vec2(0.0, 1.0)), whs(i + vec2(1.0, 1.0)), f.x), f.y); }
      float wh(vec2 p) {   // 물결 높이: 비틀린 잡음 네 겹, 겹마다 방향을 돌리고 다른 속도로 흐름
        vec2 q = p + vec2(wvn(p * 0.04 + uT * 0.03), wvn(p * 0.04 + 7.3 - uT * 0.02)) * 20.0;
        float h = 0.0, a = 0.5, k = 0.3;
        for (int i = 0; i < 4; i++) { h += a * wvn(q * k + vec2(uT * 0.3, uT * 0.2) * (1.0 + float(i) * 0.6)); k *= 2.13; a *= 0.5; q = mat2(0.8, -0.6, 0.6, 0.8) * q; }
        return h; }
      vec2 wgrad(vec2 p) { float e = 0.12;
        vec2 g = vec2(wh(p + vec2(e, 0.0)) - wh(p - vec2(e, 0.0)), wh(p + vec2(0.0, e)) - wh(p - vec2(0.0, e))) / (2.0 * e);
        return g * 0.16 * (0.35 + 1.1 * wvn(p * 0.015 + uT * 0.01)); }   // 잔잔한 곳·물결 이는 곳이 섞임`)
      .replace("#include <color_fragment>", `#include <color_fragment>
      // 물가 = vE 0.5 선 (칸 사이를 이어 매끈함, 화면 한 화소 폭으로 부드럽게). 얕은 색·얼음도 물가에서 안쪽으로 (점군이 수면을 찍은 곳이 많아 깊이는 안 씀)
      float ew = max(fwidth(vE), 0.03), ed = smoothstep(0.5 - ew, 0.5 + ew, vE);
      if (ed < 0.01) discard;
      float sh = smoothstep(0.5, 0.85, vE), ice = uIce * (1.0 - 0.75 * smoothstep(0.65, 1.0, vE));
      diffuseColor.rgb = mix(uShal, uDeep, sh);
      diffuseColor.a = mix(0.45, 0.93, sh) * ed;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.82, 0.86), ice); diffuseColor.a = mix(diffuseColor.a, 0.97 * ed, ice);`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
      { float fd = 1.0 / (1.0 + length(vViewPosition) / 350.0);   // 멀면 물결을 줄여 자글거림 막음
        vec2 g = wgrad(vWP) * fd * (1.0 - ice);
        normal = normalize(normal + (viewMatrix * vec4(-g.x, 0.0, -g.y, 0.0)).xyz); }`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
      { float fr = 0.03 + 0.97 * pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 5.0);
        diffuseColor.rgb *= 1.0 - fr * 0.8;
        totalEmissiveRadiance += uSky * fr * (1.0 - 0.8 * ice); }`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.45, ice);");
  };
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = true; m.name = "물"; m.renderOrder = 1; scene.add(m);
  WATER_U = { set(season, day, dusk) {
    wu.uDeep.value.copy(season === 1 ? srgb(0.06, 0.15, 0.12) : srgb(0.05, 0.12, 0.15));
    wu.uShal.value.copy(season === 1 ? srgb(0.22, 0.30, 0.20) : srgb(0.26, 0.28, 0.24));
    wu.uSky.value.copy(srgb(0.04, 0.06, 0.10).lerp(srgb(0.55, 0.68, 0.82), day).lerp(srgb(0.95, 0.66, 0.45), dusk * 0.7));
    wu.uIce.value = season === 3 ? 0.7 : 0;
  } };
  return m;
})();

// ───────────────────────── 구조물 (BIM)
const SV = meta.parts.reduce((a, p) => a + p.nv, 0);
const sPos = new Float32Array(structBuf, 0, SV * 3), sIdx = new Uint32Array(structBuf, SV * 12);
const structMeshes = [];
const KIND_TXT = { 교량: "교량", 갱구: "터널 갱구부", 터널: "터널 라이닝", 수로: "토공 수로" };
for (const p of meta.parts) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(sPos.slice(p.v0 * 3, (p.v0 + p.nv) * 3), 3));
  g.setIndex(new THREE.BufferAttribute(sIdx.slice(p.i0, p.i0 + p.ni), 1));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({
    color: srgb(...p.color), roughness: p.cls === "rail" ? 0.5 : 0.85, metalness: p.cls === "rail" ? 0.4 : 0,
    flatShading: true, side: THREE.DoubleSide,
  }));
  m.castShadow = p.kind !== "터널"; m.receiveShadow = true;
  m.userData = { name: p.name, kind: p.kind };
  scene.add(m); structMeshes.push(m);
}

const P = i => new THREE.Vector3(TRK.u[i], TRK.y[i], TRK.v[i]);
const RAIL_TOP = meta.sec ? meta.sec.rail.top / 1000 : 0.784;   // 레일 윗면 높이 (F.L 위 m): 6-1 784 mm, 옥정포천 550 mm
const HW = i => meta.double ? meta.hw[clamp(Math.round(i), 0, NT - 1)] : 0;   // 복선 반간격 m (선로 중심 → 각 궤도 중심)
// ───────────────────────── 터널 라이닝: BIM 단면 치수로 선형을 따라 매끈하게 (BIM을 그대로 줄이면 우글거림)
{
  const L = meta.lining || { rOut: 3.85, rIn: 3.45, yc: 3.76, yb: 0.97 }, SEG = 28;
  const ring = [];   // 바깥 (오른쪽 아래 → 아치 → 왼쪽 아래), 안쪽 (왼쪽 아래 → 아치 → 오른쪽 아래)
  ring.push([L.rOut, L.yb]); for (let k = 0; k <= SEG; k++) { const a = Math.PI * k / SEG; ring.push([Math.cos(a) * L.rOut, L.yc + Math.sin(a) * L.rOut]); } ring.push([-L.rOut, L.yb]);
  ring.push([-L.rIn, L.yb]); for (let k = 0; k <= SEG; k++) { const a = Math.PI * (1 - k / SEG); ring.push([Math.cos(a) * L.rIn, L.yc + Math.sin(a) * L.rIn]); } ring.push([L.rIn, L.yb]);
  const n = ring.length, linMat = new THREE.MeshStandardMaterial({ color: srgb(0.70, 0.70, 0.69), roughness: 0.85, side: THREE.DoubleSide });
  // 선로 점 찾기 (v는 선로를 따라 늘어남)
  const kOfV = v => { let lo = 0, hi = NT - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (TRK.v[m] < v) lo = m; else hi = m; } return Math.abs(TRK.v[lo] - v) < Math.abs(TRK.v[hi] - v) ? lo : hi; };
  // 갱문 BIM에서 지붕(F.L+6.5~9.5 m, 선로 중심 4.5 m 안)이 터널 밖으로 얼마나 나와 있는지 → 라이닝을 거기까지 늘려 틈(위가 뚫린 곳)을 막음
  const roofOut = new Int32Array(NT).fill(0);   // 선로 점별: 갱문 지붕이 있음 표시
  for (const sm of structMeshes) if (sm.userData.kind === "갱구") {
    const a = sm.geometry.attributes.position.array;
    for (let q = 0; q < a.length; q += 3) {
      const k = kOfV(a[q + 2]), dy = a[q + 1] - TRK.y[k];
      if (Math.abs(a[q] - TRK.u[k]) < 4.5 && dy > 6.5 && dy < 9.5) roofOut[k] = 1;
    }
  }
  // BIM 갱구부 라이닝(안쪽 반지름 약 5.1 m 관)이 터널 안쪽으로 들어온 길이 → 그 끝에서 매끈한 라이닝을 시작 (겹치면 관 속에 작은 관이 보였음)
  const tubeIn = new Uint8Array(NT);
  for (const sm of structMeshes) if (sm.userData.kind === "갱구") {
    const a = sm.geometry.attributes.position.array;
    for (let q = 0; q < a.length; q += 3) {
      const k = kOfV(a[q + 2]), dx = a[q] - TRK.u[k], dy = a[q + 1] - TRK.y[k] - L.yc;
      if (dy > 0.5) { const r = Math.hypot(dx, dy); if (r > 4.9 && r < 5.4) tubeIn[k] = 1; }
    }
  }
  const inward = (k, dir) => { let e = 0; for (let d = 0; d <= 25; d++) { const kk = k + dir * d; if (kk < 0 || kk >= NT) break; if (tubeIn[kk]) e = d; } return e; };
  const ringEnd = [];   // 굵기가 바뀌는 곳을 막는 링 (안 R 3.45 → 5.25 m)
  window.__LIN = [];
  let i = 0;
  // 개착 정거장 구간은 박스 구조물(BIM)이라 라이닝을 그리지 않음 (옥정포천 204 정거장)
  const noLin = k => meta.zones.some(z => z.kind === "S" && /정거장/.test(z.name) && meta.sta0 + k >= z.s0 && meta.sta0 + k <= z.s1)
    || (meta.boxT || []).some(([a, b]) => meta.sta0 + k >= a && meta.sta0 + k <= b);   // 강릉: 개착·비개착 박스 구간도 박스 BIM
  const isT = k => TRK.k[k] === "T" && !noLin(k);
  while (i < NT - 1) {
    if (!isT(i)) { i++; continue; }
    let j = i; while (j < NT - 1 && isT(j + 1)) j++;
    const eA = inward(i, 1), eB = inward(j, -1);
    const iA = Math.min(j, i + eA), jB = Math.max(iA, j - eB);
    window.__LIN.push([iA, jB, i, j]);
    if (eA) ringEnd.push(iA); if (eB) ringEnd.push(jB);
    const ids = []; for (let k = iA; k < jB; k += 3) ids.push(k); ids.push(jB);
    const pos = [], idx = [];
    ids.forEach((k, si) => {
      const k0 = Math.max(0, k - 2), k1 = Math.min(NT - 1, k + 2);
      const t = P(k1).sub(P(k0)); t.y = 0; t.normalize();
      const lat = new THREE.Vector3(-t.z, 0, t.x), c = P(k);
      for (const [x, y] of ring) pos.push(c.x + lat.x * x, c.y + y, c.z + lat.z * x);
      if (si) for (let e = 0; e < n; e++) { const a = (si - 1) * n + e, b = (si - 1) * n + (e + 1) % n, cc = si * n + (e + 1) % n, d = si * n + e; idx.push(a, b, cc, a, cc, d); }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const s = meta.sta0 + (i + j) / 2, zs = meta.zones.filter(z => z.kind === "T" && z.s1 > meta.sta0 + i && z.s0 < meta.sta0 + j), z = zs.length === 1 ? zs[0] : zs.length ? { name: "본선 터널" } : null;
    const m = new THREE.Mesh(g, linMat.clone()); m.receiveShadow = true;
    m.userData = { name: `${z ? z.name : "터널"} 라이닝`, kind: "터널" };
    scene.add(m); structMeshes.push(m);
    i = j + 1;
  }
  if (L.floor) {
    const w = L.rIn - 0.05, fl = [[-w, L.yb], [-3.6, L.yb], [-3.6, 0], [3.6, 0], [3.6, L.yb], [w, L.yb], [w, -0.3], [-w, -0.3]];
    for (const [a, b] of window.__LIN) {
      const pos = [], idx = [], n2 = fl.length, ids = []; for (let k = a; k < b; k += 3) ids.push(k); ids.push(b);
      ids.forEach((k, si) => { const k0 = Math.max(0, k - 2), k1 = Math.min(NT - 1, k + 2), t = P(k1).sub(P(k0)); t.y = 0; t.normalize(); const lat = new THREE.Vector3(-t.z, 0, t.x), c = P(k);
        for (const [x, y] of fl) pos.push(c.x + lat.x * x, c.y + y, c.z + lat.z * x);
        if (si) for (let e = 0; e < n2; e++) { const p = (si - 1) * n2 + e, q = (si - 1) * n2 + (e + 1) % n2, r = si * n2 + (e + 1) % n2, d = si * n2 + e; idx.push(p, q, r, p, r, d); } });
      const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
      const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: srgb(0.62, 0.61, 0.58), roughness: 0.9, side: THREE.DoubleSide })); m.receiveShadow = true;
      m.userData = { name: "터널 바닥 콘크리트·통로", kind: "터널" }; scene.add(m); structMeshes.push(m);
    }
  }
  // 링: 매끈한 라이닝 안쪽 단면(벽 아래 → 아치 → 벽 아래)과 같은 각도로 5.25 m까지
  const RB = 5.25, SEG2 = 28, inner = [], outer = [];
  inner.push([-L.rIn, L.yb]); outer.push([-RB, L.yb]);
  for (let k = 0; k <= SEG2; k++) { const a = Math.PI * (1 - k / SEG2); inner.push([Math.cos(a) * L.rIn, L.yc + Math.sin(a) * L.rIn]); outer.push([Math.cos(a) * RB, L.yc + Math.sin(a) * RB]); }
  inner.push([L.rIn, L.yb]); outer.push([RB, L.yb]);
  const rp = [], ri = [];
  for (const k of ringEnd) {
    const k0 = Math.max(0, k - 2), k1 = Math.min(NT - 1, k + 2), t = P(k1).sub(P(k0)); t.y = 0; t.normalize();
    const lat = new THREE.Vector3(-t.z, 0, t.x), c = P(k), b0 = rp.length / 3;
    for (const [x, y] of inner) rp.push(c.x + lat.x * x, c.y + y, c.z + lat.z * x);
    for (const [x, y] of outer) rp.push(c.x + lat.x * x, c.y + y, c.z + lat.z * x);
    const n = inner.length;
    for (let e = 0; e < n - 1; e++) ri.push(b0 + e, b0 + n + e, b0 + n + e + 1, b0 + e, b0 + n + e + 1, b0 + e + 1);
  }
  if (ri.length) {
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(rp, 3)); g.setIndex(ri); g.computeVertexNormals();
    const m = new THREE.Mesh(g, linMat.clone()); m.userData = { name: "터널 라이닝 (갱구부 연결)", kind: "터널" }; scene.add(m); structMeshes.push(m);
  }
}

// 갱구 앞 U자 옹벽 안: 계획지형이 선로보다 높게 덮고 있으면 노반 높이(F.L−0.1 m)로 낮춤 (갱구 밖 30 m, 선로 중심 4.2 m 안)
{
  let low = 0;
  for (const [a, b, p0, p1, g0, g1] of PORTAL_LIN()) for (const [k0, k1] of [...(g0 ? [[p0 - 30, a]] : []), ...(g1 ? [[b, p1 + 30]] : [])]) for (let k = Math.max(0, k0); k <= Math.min(NT - 1, k1); k++) {
    const i = Math.round((TRK.v[k] + hv) / step); if (i < 0 || i >= nv) continue;
    for (let j = 0; j < nu; j++) {
      if (Math.abs(-half + j * step - TRK.u[k]) > 4.2) continue;
      const q = i * nu + j, z = TRK.y[k] - 0.1;
      if (hPlan[q] > z) { hPlan[q] = z; low++; }
    }
  }
  S.portalLow = low;
  if (low) { NRM.plan = normalsOf(hPlan); if (S.plan) { const pa = tGeo.attributes.position.array; for (let q = 0; q < nu * nv; q++) pa[q * 3 + 1] = hPlan[q]; tGeo.attributes.position.needsUpdate = true; tGeo.attributes.normal.array.set(NRM.plan); tGeo.attributes.normal.needsUpdate = true; } }
}
// 갱구 되메우기: 갱문 앞면에서 터널 쪽으로 2 m 들어간 곳부터, 드러난 라이닝·갱구 BIM 부재 위를 흙으로 덮음
//  덮는 높이 = 라이닝 꼭대기(F.L+7.6 m)+1 m 또는 BIM 부재 윗면+0.3 m, 둘레는 1:1.5 비탈로 원래 계획지형에 붙임
{
  const tgt = new Float32Array(nu * nv).fill(-1e9), side = new Int8Array(nv);   // side: 덮어도 되는 줄(터널 쪽)
  const kOf = v => { let lo = 0, hi = NT - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (TRK.v[m] < v) lo = m; else hi = m; } return lo; };
  const put = (u, v, y) => { const i = Math.round((v + hv) / step), j = Math.round((u + half) / step); if (i < 0 || j < 0 || i >= nv || j >= nu) return; const q = i * nu + j; if (y > tgt[q]) tgt[q] = y; };
  const zonesT = PORTAL_LIN().map(([a, b, p0, p1, g0, g1]) => [...(g0 ? [[p0 + 2, p0 + 60]] : []), ...(g1 ? [[p1 - 60, p1 - 2]] : [])]).flat();
  const inZ = k => zonesT.some(([x, y]) => k >= x && k <= y);
  for (const [x, y] of zonesT) for (let k = Math.max(0, x); k <= Math.min(NT - 1, y); k++) {
    const i = Math.round((TRK.v[k] + hv) / step); if (i >= 0 && i < nv) side[i] = 1;
    for (let d = -6; d <= 6; d += 1) put(TRK.u[k] + d, TRK.v[k], TRK.y[k] + 8.6);
  }
  for (const sm of structMeshes) if (sm.userData.kind === "갱구") {
    const a = sm.geometry.attributes.position.array;
    for (let q = 0; q < a.length; q += 3) { const k = kOf(a[q + 2]); if (inZ(k) && Math.abs(a[q] - TRK.u[k]) < 25) put(a[q], a[q + 2], a[q + 1] + 0.3); }
  }
  for (let it = 0; it < 14; it++) {   // 2 m마다 1.33 m씩 낮아지는 비탈 (1:1.5)
    const nx = tgt.slice();
    for (let i = 1; i < nv - 1; i++) for (let j = 1; j < nu - 1; j++) {
      const q = i * nu + j, m = Math.max(tgt[q - 1], tgt[q + 1], tgt[q - nu], tgt[q + nu]) - 1.33;
      if (m > nx[q]) nx[q] = m;
    }
    tgt.set(nx);
  }
  let fill = 0;
  for (let i = 0; i < nv; i++) if (side[i]) for (let j = 0; j < nu; j++) { const q = i * nu + j; if (tgt[q] > hPlan[q]) { hPlan[q] = tgt[q]; fill++; } }
  S.portalFill = fill;
  if (fill) { NRM.plan = normalsOf(hPlan); if (S.plan) { const pa = tGeo.attributes.position.array; for (let q = 0; q < nu * nv; q++) pa[q * 3 + 1] = hPlan[q]; tGeo.attributes.position.needsUpdate = true; tGeo.attributes.normal.array.set(NRM.plan); tGeo.attributes.normal.needsUpdate = true; } }
}
tGeo.setIndex(new THREE.BufferAttribute(terrainIndex(hPlan), 1));   // 라이닝 범위가 정해진 뒤 갱구 구멍을 다시 냄

// ───────────────────────── 궤도 (콘크리트 도상·레일·침목) — 궤도 자료 선형·계획고로 만듦
function sweep(profile, mm, kinds, closed = true, every = 4, dx = 0, dz = 0) {
  const A = [];
  let i = 0;
  while (i < NT - 1) {
    if (!kinds.includes(TRK.k[i])) { i++; continue; }
    let j = i; while (j < NT - 1 && kinds.includes(TRK.k[j + 1])) j++;
    const ids = []; for (let k = i; k < j; k += every) ids.push(k); ids.push(Math.max(j, i + 1));
    const secs = ids.map(k => {
      const k0 = Math.max(0, k - 1), k1 = Math.min(NT - 1, k + 1);
      const t = P(k1).sub(P(k0)); t.y = 0; t.normalize();
      const lat = new THREE.Vector3(-t.z, 0, t.x), c = P(Math.min(k, NT - 1));
      const ox = typeof dx === "function" ? dx(Math.min(k, NT - 1)) : dx;
      return profile.map(([x, z]) => c.clone().addScaledVector(lat, (x + ox) * mm).add(new THREE.Vector3(0, (z + dz) * mm, 0)));
    });
    const n = profile.length, m = closed ? n : n - 1;
    for (let s = 0; s < secs.length - 1; s++) for (let e = 0; e < m; e++) {
      const a = secs[s][e], b = secs[s][(e + 1) % n], c = secs[s + 1][(e + 1) % n], d = secs[s + 1][e];
      A.push(a, b, c, a, c, d);
    }
    i = j + 1;
  }
  const g = new THREE.BufferGeometry().setFromPoints(A);
  g.computeVertexNormals();
  return g;
}
const trackGrp = new THREE.Group(); scene.add(trackGrp);
{
  const conc = new THREE.MeshStandardMaterial({ color: srgb(0.78, 0.77, 0.74), roughness: 0.9, side: THREE.DoubleSide, flatShading: true });
  const steel = new THREE.MeshStandardMaterial({ color: srgb(0.42, 0.40, 0.38), roughness: 0.35, metalness: 0.8, side: THREE.DoubleSide });
  const add = (g, m) => { const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; trackGrp.add(o); };
  // 복선: 선로마다 (진행 방향 오른쪽 +, 왼쪽 −) 반간격 HW(점마다) 만큼 옆으로. 단선은 가운데 하나
  const TS = meta.double ? [-1, 1] : [0];
  if (meta.double) {
    const sc = meta.sec, tcl = sc.tcl, sl0 = sc.sleeper, rl = sc.rail;
    SEC.railX = rl.x; SEC.railBase = rl.top - rl.h; SEC.sl = { x: sl0.x, w: sl0.w, d: 290, z0: sl0.z0, z1: sl0.z1, pitch: sl0.pitch };
    for (const t of TS) {
      const off = k => t * HW(k) * 1000;
      add(sweep(tcl, 0.001, "ETB", true, 4, off), conc);
      for (const sg of [-1, 1]) add(sweep(SEC.rail, 0.001, "ETB", true, 5, k => off(k) + sg * SEC.railX, SEC.railBase), steel);
    }
  } else {
    add(sweep(SEC.hsbE, 0.001, "E"), conc);
    add(sweep(SEC.tclE, 0.001, "ET"), conc);
    add(sweep(SEC.tclB, 0.001, "B"), conc);
    for (const sg of [-1, 1]) add(sweep(SEC.rail, 0.001, "ETB", true, 5, sg * SEC.railX, SEC.railBase), steel);
  }
  // 침목 (블록) 간격 pitch, 레일 양쪽, 선로마다
  const sl = SEC.sl, n = Math.floor((NT - 1) / (sl.pitch / 1000));
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(sl.w / 1000, (sl.z1 - sl.z0) / 1000, sl.d / 1000), conc, n * 2 * TS.length);
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(1, 1, 1);
  let c = 0;
  for (let k = 0; k < n; k++) {
    const s = k * sl.pitch / 1000, i = Math.min(NT - 2, Math.floor(s)), f = s - i;
    const p = P(i).lerp(P(i + 1), f), t = P(i + 1).sub(P(i)); t.y = 0; t.normalize();
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(t.x, t.z));
    const lat = new THREE.Vector3(-t.z, 0, t.x);
    for (const ts of TS) for (const sg of [-1, 1]) {
      M.compose(p.clone().addScaledVector(lat, ts * HW(i) + sg * sl.x / 1000).add(new THREE.Vector3(0, (sl.z0 + sl.z1) / 2000, 0)), q, sc);
      im.setMatrixAt(c++, M);
    }
  }
  im.count = c; im.castShadow = true; im.receiveShadow = true;
  trackGrp.add(im);
}

// ───────────────────────── 상자 옆면 (지형 높이 → 바닥). 터널이 옆면을 지나면 구멍
const wallMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide, emissive: srgb(0.16, 0.13, 0.10) });   // 그늘 쪽 옆면도 흙색이 보이게
const wallGrp = new THREE.Group(); scene.add(wallGrp);
function tunnelHole(zEnd, iTrack) {
  if (TRK.k[iTrack] !== "T") return null;
  const yF = TRK.y[iTrack], lin = structMeshes.filter(m => m.userData.kind === "터널");
  let hw = Infinity, crown = Infinity;
  for (const m of lin) {
    const a = m.geometry.attributes.position.array;
    for (let k = 0; k < a.length; k += 3) {
      const x = a[k], y = a[k + 1], z = a[k + 2];
      if (Math.abs(z - zEnd) > 6) continue;
      if (y > yF + 1.5 && y < yF + 3.5) hw = Math.min(hw, Math.abs(x - TRK.u[iTrack]));
      if (Math.abs(x - TRK.u[iTrack]) < 0.8 && y > yF + 3) crown = Math.min(crown, y);
    }
  }
  if (!isFinite(hw) || !isFinite(crown) || hw > 8) { hw = 4.6; crown = yF + 7.6; }
  const r = hw, yc = Math.max(yF + 1, crown - r), x0 = TRK.u[iTrack];
  const h = new THREE.Path();
  h.moveTo(x0 - r, yF - 0.2); h.lineTo(x0 + r, yF - 0.2); h.lineTo(x0 + r, yc);
  h.absarc(x0, yc, r, 0, Math.PI, false); h.lineTo(x0 - r, yF - 0.2);
  return h;
}
function buildWalls(h) {
  wallGrp.clear();
  const sides = [
    { n: nu, at: j => h[j], x: j => -half + j * step, place: o => { o.position.z = -hv; }, hole: () => tunnelHole(-hv, 0) },
    { n: nu, at: j => h[(nv - 1) * nu + j], x: j => -half + j * step, place: o => { o.position.z = hv; }, hole: () => tunnelHole(hv, NT - 1) },
    { n: nv, at: i => h[i * nu], x: i => -(-hv + i * step), place: o => { o.position.x = -half; o.rotation.y = Math.PI / 2; }, hole: () => null },
    { n: nv, at: i => h[i * nu + nu - 1], x: i => -(-hv + i * step), place: o => { o.position.x = half; o.rotation.y = Math.PI / 2; }, hole: () => null },
  ];
  for (const sd of sides) {
    const sh = new THREE.Shape();
    const xs = Array.from({ length: sd.n }, (_, k) => sd.x(k)), tops = Array.from({ length: sd.n }, (_, k) => sd.at(k));
    const lo = Math.min(xs[0], xs[sd.n - 1]), hi = Math.max(xs[0], xs[sd.n - 1]);
    sh.moveTo(lo, base); sh.lineTo(hi, base);
    const ord = xs[0] < xs[sd.n - 1] ? [...xs.keys()].reverse() : [...xs.keys()];
    for (const k of ord) sh.lineTo(xs[k], tops[k]);
    const hole = sd.hole(); if (hole) sh.holes.push(hole);
    const g = new THREE.ShapeGeometry(sh, 1);
    // 깊이에 따라 색 (겉흙 → 아래): 표현용이며 지층 조사 결과가 아님
    const p = g.attributes.position.array, col = new Float32Array(p.length);
    const topAt = x => { const f = (x - xs[0]) / (xs[sd.n - 1] - xs[0]) * (sd.n - 1), k = clamp(Math.floor(f), 0, sd.n - 2), t = f - k; return tops[k] * (1 - t) + tops[k + 1] * t; };
    const c0 = srgb(0.40, 0.31, 0.22), c1 = srgb(0.58, 0.49, 0.38), c2 = srgb(0.50, 0.47, 0.43), cc = new THREE.Color();
    for (let k = 0; k < p.length; k += 3) {
      const d = topAt(p[k]) - p[k + 1];
      if (d < 3) cc.lerpColors(c0, c1, d / 3); else cc.lerpColors(c1, c2, smooth(3, 40, d));
      col[k] = cc.r; col[k + 1] = cc.g; col[k + 2] = cc.b;
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    const o = new THREE.Mesh(g, wallMat); sd.place(o); o.receiveShadow = true;
    wallGrp.add(o);
  }
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 10, 6, L + 10), new THREE.MeshStandardMaterial({ color: srgb(0.24, 0.23, 0.22), roughness: 0.8 }));
  plinth.position.y = base - 3; plinth.receiveShadow = true;
  wallGrp.add(plinth);
}

// ───────────────────────── 건물 (브이월드 건축물정보 바닥 모양 + 높이). 한 덩어리로 합쳐 그림, 누르면 이름·높이
// 건물: 남산 모형처럼 벽에 층·창문, 옥상에 계단실·실외기를 그림. 지붕색은 위성영상(builder가 바닥 모양 안쪽 화소 중앙값을 c에 넣음)
//   벽 aW = (벽 가운데 기준 가로 m, 벽 길이, 바닥에서 높이, 0 벽 / 1 지붕 / 2 민무늬), aB = (층 높이, 지붕 높이, 무작위, 0 주택·1 공동주택·2 근생·업무·3 공장·창고)
const bldgMesh = (() => {
  if (!BLDG || !BLDG.length) return null;
  const P = [], CL = [], AW = [], AB = [], fb = [];
  const rnd = (i, k) => { const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };
  const WALL = [
    [[0.88, 0.84, 0.76], [0.74, 0.50, 0.40], [0.91, 0.90, 0.87], [0.74, 0.72, 0.68], [0.84, 0.75, 0.62]],
    [[0.92, 0.91, 0.88], [0.87, 0.84, 0.78], [0.82, 0.82, 0.82]],
    [[0.85, 0.84, 0.81], [0.74, 0.58, 0.48], [0.89, 0.86, 0.79], [0.66, 0.68, 0.71]],
    [[0.82, 0.84, 0.85], [0.88, 0.87, 0.82], [0.70, 0.75, 0.80], [0.79, 0.80, 0.77]],
  ];
  const ROOF0 = [[0.60, 0.36, 0.30], [0.58, 0.70, 0.64], [0.62, 0.64, 0.62], [0.42, 0.55, 0.68]];
  const kindOf = (b, area) => {
    const u = b.u || "";
    if (u === "02000") return 1;
    if (/^(17|18|19|21|22|Z)/.test(u)) return 3;
    if (u === "01000") return b.f >= 3 ? 1 : 0;
    if (u) return 2;
    if (area > 350 && b.h <= 12) return 3;
    return b.f >= 3 || b.h >= 9 ? 2 : 0;
  };
  const inPoly = (pts, x, y) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const a = pts[i], b = pts[j]; if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) c = !c; } return c; };
  let col = [1, 1, 1], ab = [3, 3, 0, 0];
  const V = (x, y, z, s, eL, zz, mode) => { P.push(x, y, z); CL.push(...col); AW.push(s, eL, zz, mode); AB.push(...ab); };
  const tri = (a, b, c) => { V(...a); V(...b); V(...c); };
  const quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };
  // 상자 (옥상 설비): 가운데 x,z, 축 e, 크기 a×b×h, 바닥 y
  const box = (x, z, e, a, b, y, h) => {
    const f = [e.x * a / 2, e.y * a / 2], g = [-e.y * b / 2, e.x * b / 2];
    const c = [[x - f[0] - g[0], z - f[1] - g[1]], [x + f[0] - g[0], z + f[1] - g[1]], [x + f[0] + g[0], z + f[1] + g[1]], [x - f[0] + g[0], z - f[1] + g[1]]];
    for (let k = 0; k < 4; k++) { const p = c[k], q = c[(k + 1) % 4]; quad([p[0], y, p[1], 0, 0, 0, 2], [q[0], y, q[1], 0, 0, 0, 2], [q[0], y + h, q[1], 0, 0, 0, 2], [p[0], y + h, p[1], 0, 0, 0, 2]); }
    quad([c[0][0], y + h, c[0][1], 0, 0, 0, 2], [c[3][0], y + h, c[3][1], 0, 0, 0, 2], [c[2][0], y + h, c[2][1], 0, 0, 0, 2], [c[1][0], y + h, c[1][1], 0, 0, 0, 2]);
  };
  for (let bi = 0; bi < BLDG.length; bi++) {
    const b = BLDG[bi], r = b.r, n = r.length / 2; if (n < 3 || (b.vw && meta.vw3d)) continue;   // 브이월드 사진 모델이 있는 건물은 상자를 그리지 않음
    const pts = []; for (let k = 0; k < n; k++) pts.push(new THREE.Vector2(r[k * 2], r[k * 2 + 1]));
    if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
    const area = Math.abs(THREE.ShapeUtils.area(pts)), kind = kindOf(b, area), f0 = P.length / 9;
    // 가장 작은 둘레 사각형 (박공지붕·옥상 설비 방향)
    let best = null;
    for (let k = 0; k < n; k++) {
      const d = pts[(k + 1) % n].clone().sub(pts[k]); if (d.length() < 0.5) continue; d.normalize();
      let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
      for (const p of pts) { const a = p.x * d.x + p.y * d.y, c = -p.x * d.y + p.y * d.x; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, c); b1 = Math.max(b1, c); }
      const ar = (a1 - a0) * (b1 - b0); if (!best || ar < best.ar) best = { ar, d, a0, a1, b0, b1 };
    }
    if (best && best.a1 - best.a0 < best.b1 - best.b0) {   // 긴 쪽을 d로
      const d = new THREE.Vector2(-best.d.y, best.d.x); best = { ar: best.ar, d, a0: best.b0, a1: best.b1, b0: -best.a1, b1: -best.a0 };
    }
    const fill = best ? area / best.ar : 0;
    const floors = b.f > 0 ? b.f : Math.max(1, Math.round(b.h / (kind === 3 ? 6 : 3.2)));
    const fh = kind === 3 && floors <= 2 ? b.h / floors : Math.min(6, Math.max(2.6, b.h / floors));
    const gable = best && ((kind === 0 && floors <= 2 && area > 25 && area < 320 && fill > 0.8) || (kind === 3 && fill > 0.85 && area < 5000));
    const par = gable ? 0 : kind === 0 ? 0.5 : 0.9;
    const wc = WALL[kind][Math.floor(rnd(bi, 1) * WALL[kind].length)];
    const y0 = b.b, y1 = b.b + 0.3 + b.h, zt = b.h + 0.3;
    ab = [fh, zt, rnd(bi, 2), kind];
    // 벽 (난간까지)
    col = wc;
    for (let k = 0; k < n; k++) {
      const a = pts[k], c = pts[(k + 1) % n], eL = a.distanceTo(c);
      quad([a.x, y0, a.y, -eL / 2, eL, 0, 0], [c.x, y0, c.y, eL / 2, eL, 0, 0], [c.x, y1 + par, c.y, eL / 2, eL, zt + par, 0], [a.x, y1 + par, a.y, -eL / 2, eL, zt + par, 0]);
    }
    // 지붕색: 위성영상 색을 쓰되 너무 어두우면(그림자·영상 흐림) 용도별 기본색 쪽으로
    let rc = ROOF0[kind];
    if (b.c) {
      const c = srgb(b.c[0] / 255, b.c[1] / 255, b.c[2] / 255), l = 0.3 * c.r + 0.6 * c.g + 0.1 * c.b;
      const k0 = srgb(...ROOF0[kind]), t = Math.min(1, Math.max(0, (l - 0.03) / 0.12));
      rc = null; col = [k0.r + (c.r * 1.25 - k0.r) * t, k0.g + (c.g * 1.25 - k0.g) * t, k0.b + (c.b * 1.25 - k0.b) * t];
    }
    if (rc) { const k0 = srgb(...rc); col = [k0.r, k0.g, k0.b]; }
    const roofCol = col;
    if (gable) {
      const { d, a0, a1, b0, b1 } = best, e = new THREE.Vector2(-d.y, d.x);
      const am = (a0 + a1) / 2, bm = (b0 + b1) / 2, A = (a1 - a0) / 2, B = (b1 - b0) / 2;
      const rise = Math.min(kind === 0 ? 3.2 : 2.5, B * (kind === 0 ? 0.5 : 0.14)), o = 0.4, sl = rise / B;
      const W = (a, c, y, m) => { const x = d.x * (am + a) + e.x * (bm + c), z = d.y * (am + a) + e.y * (bm + c); return [x, y, z, 0, 0, 0, m]; };
      quad(W(-A - o, -B - o, y1 - o * sl, 1), W(A + o, -B - o, y1 - o * sl, 1), W(A + o, 0, y1 + rise, 1), W(-A - o, 0, y1 + rise, 1));
      quad(W(A + o, B + o, y1 - o * sl, 1), W(-A - o, B + o, y1 - o * sl, 1), W(-A - o, 0, y1 + rise, 1), W(A + o, 0, y1 + rise, 1));
      col = wc;
      tri(W(-A, -B, y1, 2), W(-A, 0, y1 + rise, 2), W(-A, B, y1, 2));
      tri(W(A, B, y1, 2), W(A, 0, y1 + rise, 2), W(A, -B, y1, 2));
    } else {
      for (const [a, c, d] of THREE.ShapeUtils.triangulateShape(pts, [])) tri([pts[a].x, y1, pts[a].y, 0, 0, 0, 1], [pts[d].x, y1, pts[d].y, 0, 0, 0, 1], [pts[c].x, y1, pts[c].y, 0, 0, 0, 1]);
      // 옥상 설비: 계단실·물탱크·실외기 (바닥 모양 안쪽, 벽에서 띄워)
      if (best && kind !== 3 && (floors >= 2 || kind > 0) && area > 60) {
        const { d } = best; let tries = 0;
        const free = (x, z, m) => inPoly(pts, x, z) && inPoly(pts, x + m, z) && inPoly(pts, x - m, z) && inPoly(pts, x, z + m) && inPoly(pts, x, z - m);
        let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9; for (const p of pts) { minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x); minz = Math.min(minz, p.y); maxz = Math.max(maxz, p.y); }
        const want = [[3.0, 3.6, 2.7, wc]];
        if (kind === 1) want.push([2.4, 2.4, 1.8, [0.80, 0.82, 0.86]]);
        for (let q = 0; q < Math.min(6, Math.ceil(area / 120)); q++) want.push([1.0, 0.7, 0.9, [0.83, 0.84, 0.85]]);
        for (const [a, c, h, cc] of want) {
          if (a > 2 && area < 120) continue;
          while (tries++ < 40) {
            const x = minx + (maxx - minx) * rnd(bi, 10 + tries), z = minz + (maxz - minz) * rnd(bi, 60 + tries);
            if (!free(x, z, Math.max(a, c) / 2 + 0.6)) continue;
            const k0 = srgb(...cc); col = [k0.r, k0.g, k0.b]; box(x, z, d, a, c, y1, h); break;
          }
        }
      }
    }
    for (let f = f0; f < P.length / 9; f++) fb.push(bi);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(CL, 3));
  g.setAttribute("aW", new THREE.Float32BufferAttribute(AW, 4)); g.setAttribute("aB", new THREE.Float32BufferAttribute(AB, 4));
  g.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true, side: THREE.DoubleSide });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uNight = BU.uNight;
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute vec4 aW; attribute vec4 aB; varying vec4 vW; varying vec4 vB;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = aW; vB = aB;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec4 vW; varying vec4 vB; uniform float uNight;")
      .replace("#include <color_fragment>", `#include <color_fragment>
      vec3 bEm = vec3(0.0);
      {
        float eL = vW.y, z = vW.z, fh = vB.x, top = vB.y, kind = vB.w;
        float s = vW.x + eL * 0.5, fz = z / fh, lv = floor(fz), fy = fract(fz);
        float bw = kind < 0.5 ? 2.7 : kind < 1.5 ? 3.0 : kind < 2.5 ? 3.6 : 6.0;
        float nb = max(1.0, floor(eL / bw + 0.3)), bwa = eL / nb, bx = fract(s / bwa), bi = floor(s / bwa);
        float fzw = fwidth(fz), bxw = fwidth(bx) + 1e-4, fyw = fwidth(fy) + 1e-4;
        float det = 1.0 - smoothstep(0.08, 0.2, fzw);   // 멀어 창이 화소보다 작으면 섞인 색으로
        vec3 wc = diffuseColor.rgb, c = wc;
        if (vW.w < 0.5) {
          if (z > top - 0.3) { c = wc * 1.04; if (z > top + 0.4) c = wc * 0.78; }    // 난간과 머리 띠
          else if (z < 0.5) c = wc * 0.7;                                           // 바닥 띠
          else if (eL > 1.8) {
            if (kind > 2.5) {   // 공장·창고: 골강판, 위쪽 띠창, 가운데 셔터
              c = wc * (0.93 + 0.07 * smoothstep(0.35, 0.65, abs(fract(s / 0.6) - 0.5) * 2.0) * det);
              float strip = step(0.08, bx) * step(bx, 0.92) * step(top - 1.6, z) * step(z, top - 0.8);
              float door = (abs(bi - floor(nb * 0.5)) < 0.5 && eL > 9.0) ? step(0.15, bx) * step(bx, 0.85) * step(z, min(4.5, top * 0.7)) : 0.0;
              c = mix(c, vec3(0.17, 0.21, 0.27), strip * det);
              c = mix(c, wc * 0.72 * (0.92 + 0.08 * step(0.5, fract(z / 0.22))), door);
              bEm = vec3(1.0, 0.85, 0.6) * strip * det * uNight * 0.35;
            } else {
              vec2 lo = vec2(0.26, 0.36), hi = vec2(0.74, 0.8);
              if (kind > 1.5 && lv < 0.5) { lo = vec2(0.06, 0.1); hi = vec2(0.94, 0.9); }     // 1층 가게 유리
              else if (kind > 0.5 && kind < 1.5) { lo = vec2(0.08, 0.3); hi = vec2(0.92, 0.86); }
              else if (kind > 1.5) { lo = vec2(0.12, 0.32); hi = vec2(0.88, 0.84); }
              float win = smoothstep(lo.x - bxw, lo.x + bxw, bx) * (1.0 - smoothstep(hi.x - bxw, hi.x + bxw, bx))
                        * smoothstep(lo.y - fyw, lo.y + fyw, fy) * (1.0 - smoothstep(hi.y - fyw, hi.y + fyw, fy));
              float frame = win * (1.0 - smoothstep(lo.x + 0.05 - bxw, lo.x + 0.05 + bxw, bx) * (1.0 - smoothstep(hi.x - 0.05 - bxw, hi.x - 0.05 + bxw, bx))
                        * smoothstep(lo.y + 0.04 - fyw, lo.y + 0.04 + fyw, fy) * (1.0 - smoothstep(hi.y - 0.04 - fyw, hi.y - 0.04 + fyw, fy)));
              float rr = fract(sin(dot(vec3(bi, lv, vB.z * 91.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
              vec3 glass = mix(vec3(0.12, 0.16, 0.21), vec3(0.45, 0.53, 0.6), fy * 0.55 + rr * 0.18);
              float slab = kind > 0.5 ? 1.0 - smoothstep(0.025, 0.025 + fyw * 1.5, fy) : 0.0;
              c = mix(c, c * 0.8, slab * det);
              c = mix(c, mix(glass, vec3(0.86, 0.87, 0.88), frame), win * det);
              c = mix(c, mix(wc, vec3(0.3, 0.35, 0.42), 0.3), 1.0 - det);
              bEm = vec3(1.0, 0.8, 0.5) * mix(0.22, win * (1.0 - frame) * step(0.5, rr), det) * uNight * 0.85;   // 멀면 반쯤 켜진 고른 빛
            }
          }
          diffuseColor.rgb = c;
        }
      }`)
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += bEm;");
  };
  const m = new THREE.Mesh(g, mat);
  m.castShadow = m.receiveShadow = true; m.userData = { name: "건물", kind: "건물", fb: Uint32Array.from(fb) }; m.name = "건물"; scene.add(m);
  return m;
})();

// ───────────────────────── 브이월드 3D 건물·교량 (LoD4, 벽면·지붕 사진). tools/diorama_vw3d_okj.py
const vwMesh = await (async () => {
  if (!meta.vw3d) return null;
  let J, buf;
  try { [J, buf] = await Promise.all([fetch(BASE + "vw3d.json" + VQ).then(r => r.json()), getBuf("vw3d.bin")]); } catch { return null; }
  const pos = new Float32Array(buf, 0, J.nv * 3), uv = new Float32Array(buf, J.nv * 12, J.nv * 2), src = new Uint32Array(buf, J.nv * 20, J.ni);
  const ind = new Uint32Array(J.ni), mats = [], tl = new THREE.TextureLoader(), g = new THREE.BufferGeometry();
  const kl = new KTX2Loader().setTranscoderPath("./vendor/ktx2/").detectSupport(renderer);
  const plain = new THREE.MeshStandardMaterial({ color: srgb(0.78, 0.77, 0.74), roughness: 0.9, side: THREE.DoubleSide });
  for (const sg of J.segs) {
    for (let k = 0; k < sg.ni; k++) ind[sg.i0 + k] = src[sg.i0 + k] + sg.v0;
    let mi = 0;
    if (sg.t) {
      const mm = new THREE.MeshStandardMaterial({ color: srgb(0.78, 0.77, 0.74), roughness: 0.9, side: THREE.DoubleSide });
      if (sg.t.endsWith(".ktx2")) kl.load(BASE + sg.t + VQ, tx => { tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 4; mm.map = tx; mm.color.set(0xffffff); mm.needsUpdate = true; });
      else { const tx = tl.load(BASE + sg.t + VQ); tx.colorSpace = THREE.SRGBColorSpace; tx.flipY = false; mm.map = tx; mm.color.set(0xffffff); }
      mats.push(mm); mi = mats.length;
    }
    g.addGroup(sg.i0, sg.ni, mi);
  }
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(ind, 1)); g.computeVertexNormals();
  const m = new THREE.Mesh(g, [plain, ...mats]);
  m.castShadow = m.receiveShadow = true; m.name = "브이월드 건물·교량"; m.userData = { name: "브이월드 3D 모델", kind: "건물", segs: J.segs };
  scene.add(m);
  return m;
})();

// ───────────────────────── 도로 (수치지도 또는 OpenStreetMap, tools/diorama_city_okj.py): 아스팔트·차선·중앙선·횡단보도·보도. 교차점 둘레는 차선을 지움
const ROADS = meta.roads ? await fetch(BASE + "roads.json" + VQ).then(r => r.json()).catch(() => []) : [];
const hBil = (u, v) => {
  const x = clamp((u + half) / step, 0, nu - 1.001), z = clamp((v + hv) / step, 0, nv - 1.001), j = Math.floor(x), i = Math.floor(z), fx = x - j, fz = z - i;
  const h = hPlan, a = h[i * nu + j], b = h[i * nu + j + 1], c = h[(i + 1) * nu + j], d = h[(i + 1) * nu + j + 1];
  return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz;
};
const roadMesh = (() => {
  if (!ROADS.length) return null;
  const P = [], R = [], Q = [], I = [], fr = [];
  for (let ri = 0; ri < ROADS.length; ri++) {
    const r = ROADS[ri], p = r.p, n = p.length / 4; if (n < 2) continue;
    // 띠 하나 = 가로 위치 la..lb (m, 왼쪽 +), 높이 offA/offB 를 길 따라 이음. part 0 차도, 1 보도, 2 연석 면(세운 면)
    const off0 = 0.18 + (7 - r.k) * 0.025, CURB = 0.15;
    const strip = (la, lb, oa, ob, part) => {
      let s = 0;
      for (let i = 0; i < n; i++) {
        const u = p[i * 4], v = p[i * 4 + 1], yc = p[i * 4 + 2], jd = p[i * 4 + 3];
        const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
        let tx = p[b * 4] - p[a * 4], tz = p[b * 4 + 1] - p[a * 4 + 1]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
        if (i) s += Math.hypot(u - p[i * 4 - 4], v - p[i * 4 - 3]);
        const nx = -tz, nz = tx, bridge = yc > hBil(u, v) + 1.5;
        for (const [l, o] of [[la, oa], [lb, ob]]) {
          const x = u + nx * l, z = v + nz * l;
          const y = bridge ? yc : Math.max(hBil(x, z), yc - 0.5);
          P.push(x, y + o, z); R.push(-l, s, jd, part); Q.push(r.w, r.ln, r.ow, r.k);
        }
        const v0 = P.length / 3 - 2;
        if (i) { I.push(v0 - 2, v0 - 1, v0, v0 - 1, v0 + 1, v0); fr.push(ri, ri); }
      }
    };
    const hw = r.w / 2;
    strip(-hw, hw, off0, off0, 0);
    if (r.sw > 0) for (const sg of [-1, 1]) {
      const li = sg * hw, lo = sg * (hw + r.sw);
      strip(Math.min(lo, li), Math.max(lo, li), off0 + CURB, off0 + CURB, 1);   // 보도 (차도보다 15 cm 높음). 왼쪽→오른쪽 순서라야 앞면
      strip(li, li + 0.0001 * sg, off0, off0 + CURB, 2);        // 연석 세운 면
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("aR", new THREE.Float32BufferAttribute(R, 4)); g.setAttribute("aQ", new THREE.Float32BufferAttribute(Q, 4));
  g.setIndex(I); g.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });   // 연석 세운 면은 양쪽에서 보임
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute vec4 aR; attribute vec4 aQ; varying vec4 vR; varying vec4 vQ;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvR = aR; vQ = aQ;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>
      varying vec4 vR; varying vec4 vQ;
      float band(float x, float a, float b, float w) { return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
      {
        float lat = vR.x, s = vR.y, jd = vR.z, w = vQ.x, ln = vQ.y, ow = vQ.z, k = vQ.w, hw = w * 0.5, al = abs(lat);
        float fl = fwidth(lat) + 1e-4, fsw = fwidth(s) + 1e-4;
        float det = 1.0 - smoothstep(0.12, 0.45, fl);
        float nz = fract(sin(dot(floor(vec2(lat, s) * 3.0), vec2(12.9898, 78.233))) * 43758.5453);
        vec3 c;
        if (vR.w > 1.5) {   // 연석 세운 면: 밝은 콘크리트
          c = vec3(0.74, 0.73, 0.7);
        } else if (vR.w > 0.5) {   // 보도: 0.6 m 블록, 차도 쪽 연석
          c = vec3(0.64, 0.62, 0.58) * (0.96 + 0.05 * nz);
          float joint = max(1.0 - smoothstep(0.0, 0.04 + fsw, abs(fract(s / 0.6) - 0.5) - 0.46), 1.0 - smoothstep(0.0, 0.04 + fl, abs(fract(lat / 0.6) - 0.5) - 0.46));
          c *= 1.0 - 0.1 * joint * det;
          if (al < hw + 0.25) c = vec3(0.8, 0.79, 0.76);
        } else {
          c = (k > 6.5 ? vec3(0.44, 0.39, 0.31) : vec3(0.2, 0.205, 0.215)) * (0.92 + 0.12 * nz);
          if (k < 6.5) {
            float white = 0.0, yellow = 0.0, jf = smoothstep(hw * 1.2 + 1.0, hw * 1.2 + 2.0, jd);
            if (k < 4.5) white += band(al, hw - 0.45, hw - 0.3, fl);                    // 길 가장자리 선
            float lw = (w - (k < 4.5 ? 1.0 : 0.3)) / ln, dash = step(fract(s / 15.0), 0.4);
            bool med = ow < 0.5 && k < 2.5 && w >= 18.0;                                // 폭 18 m 넘는 양방향 큰길: 중앙분리대 1.4 m
            if (ow < 0.5 && ln >= 2.0 && k < 5.5) {
              if (med) { if (al < 0.7) { c = al < 0.55 ? vec3(0.3, 0.42, 0.22) * (0.9 + 0.2 * nz) : vec3(0.76, 0.75, 0.72); } yellow += band(al, 0.75, 0.9, fl); }
              else if (k < 4.5) yellow += band(al, 0.1, 0.25, fl);                     // 중앙선 (황색 실선 두 줄)
              else yellow += band(al, -1.0, 0.075, fl) * step(fract(s / 8.0), 0.5);    // 마을길: 황색 점선
              float nd = floor(ln * 0.5);
              for (int i = 1; i < 4; i++) { float fi = float(i); if (fi >= nd) break; white += band(al, fi * lw - 0.07, fi * lw + 0.07, fl) * dash; }
            } else if (ow > 0.5 && ln >= 2.0) {
              for (int i = 1; i < 5; i++) { float fi = float(i); if (fi >= ln) break; float x = -ln * lw * 0.5 + fi * lw; white += band(lat, x - 0.07, x + 0.07, fl) * dash; }
            }
            white *= jf; yellow *= jf;
            if (k < 5.5 && w >= 5.0) {   // 교차점 앞 횡단보도 (0.45 m 띠)
              float z0 = hw * 1.2 + 0.6;
              white = max(white, band(jd, z0, z0 + 3.5, fsw) * step(0.5, fract(lat / 0.9)) * step(al, hw - 0.4));
            }
            c = mix(c, vec3(0.86, 0.86, 0.84), clamp(white, 0.0, 1.0) * det);
            c = mix(c, vec3(0.9, 0.66, 0.15), clamp(yellow, 0.0, 1.0) * det);
          }
        }
        diffuseColor.rgb = c;
      }`);
  };
  // 도로 노면 사진 (브이월드 3D 지도처럼 항공사진, tools/diorama_roadphoto_okj.py): 길이 방향 몇 장으로 나눈 사진을
  // 삼각형 가운데가 들어가는 장마다 재질을 따로 둠. 사진이 없으면 위에서 그린 차선 그대로
  let mats = mat, frO = fr;
  const RI = new URLSearchParams(location.search).get("rp") === "0" ? null : meta.roadimg;   // ?rp=0 이면 사진 없이 그린 도로
  if (RI && RI.tiles && RI.tiles.length) {
    const tl = new THREE.TextureLoader(), T = RI.tiles, nt = T.length, nTri = I.length / 3;
    const bins = T.map(() => []), frB = T.map(() => []);
    for (let t = 0; t < nTri; t++) {
      const vz = (P[I[t * 3] * 3 + 2] + P[I[t * 3 + 1] * 3 + 2] + P[I[t * 3 + 2] * 3 + 2]) / 3;
      let k = 0; while (k < nt - 1 && vz > (T[k].v1 + T[k + 1].v0) / 2) k++;
      bins[k].push(I[t * 3], I[t * 3 + 1], I[t * 3 + 2]); frB[k].push(fr[t]);
    }
    const I2 = [].concat(...bins); frO = [].concat(...frB);
    g.setIndex(I2); g.clearGroups();
    let o = 0; mats = [];
    T.forEach((tt, k) => {
      g.addGroup(o, bins[k].length, k); o += bins[k].length;
      const tx = tl.load(BASE + tt.f + VQ); tx.colorSpace = THREE.SRGBColorSpace; tx.flipY = false; tx.anisotropy = renderer.capabilities.getMaxAnisotropy();
      const mm = mat.clone(), uRT = { value: tx };
      mm.userData.swap = orig => {   // 원지형 보기: 차를 지우기 전 원본 사진 (처음 누를 때 받음)
        if (orig && tt.fo && !mm.userData.txo) { const t2 = tl.load(BASE + tt.fo + VQ); t2.colorSpace = THREE.SRGBColorSpace; t2.flipY = false; t2.anisotropy = tx.anisotropy; mm.userData.txo = t2; }
        uRT.value = orig && mm.userData.txo ? mm.userData.txo : tx;
      };
      mm.onBeforeCompile = sh => {
        mat.onBeforeCompile(sh);
        sh.uniforms.uRT = uRT; sh.uniforms.uRB = { value: new THREE.Vector3(half, tt.v0, tt.v1) };
        sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vRW;")
          .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRW = position.xz;");
        sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nuniform sampler2D uRT; uniform vec3 uRB; varying vec2 vRW;")
          .replace("diffuseColor.rgb = c;", `vec2 ruv = vec2((vRW.x + uRB.x) / (2.0 * uRB.x), (vRW.y - uRB.y) / (uRB.z - uRB.y));
        vec3 ph = texture2D(uRT, ruv).rgb;
        // 사진 노면. 사진이 회색 단색(사진 없는 곳)이면 그린 것
        float isGrey = step(length(ph - vec3(0.105, 0.105, 0.1)), 0.012);
        vec3 pc = ph * 1.08;
        if (vR.w > 1.5) pc = mix(pc, vec3(0.7, 0.69, 0.66), 0.5);   // 연석 세운 면만 밝게. 윗면은 사진 그대로 (그린 연석선이 사진 속 경계와 어긋났음)
        diffuseColor.rgb = mix(pc, c, isGrey);`);
      };
      mm.customProgramCacheKey = () => "roadphoto";
      mats.push(mm);
    });
  }
  const m = new THREE.Mesh(g, mats);
  m.receiveShadow = true; m.name = "도로"; m.userData = { name: "도로", kind: "도로", fr: Uint32Array.from(frO) }; scene.add(m);
  return m;
})();

// ───────────────────────── 토지 이용 (tools/diorama_landuse_okj.py): 비닐하우스·담장·논두렁
//   비닐하우스: 정사영상 흰 줄무늬에서 찾은 동 [u, v, 길이 방향 각, 길이, 폭]. 옆 1.2 m + 반원 지붕, 반투명 비닐, 1 m 간격 활대
//   담장: 수치지도 담장 선에 높이 1.5 m · 두께 0.2 m. 논두렁: 논 둘레에 폭 0.8 m · 높이 0.3 m
const LAND = await (async () => {
  if (!meta.landuse) return null;
  const J = await fetch(BASE + "landuse.json" + VQ).then(r => r.json()).catch(() => null); if (!J) return null;
  const grp = new THREE.Group(); grp.name = "토지 이용"; scene.add(grp);
  const mk = (P, I, A) => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); if (A) g.setAttribute("aS", new THREE.Float32BufferAttribute(A, 1)); g.setIndex(I); g.computeVertexNormals(); return g; };
  // 비닐하우스
  const GP = [], GI = [], GS = [], FP = [], FI = [];
  const prof = w => { const r = w / 2, side = 1.2, top = w >= 7 ? 3.3 : 2.9, pts = [[-r, 0], [-r, side]]; for (let k = 1; k < 10; k++) { const a = Math.PI * k / 10; pts.push([-r * Math.cos(a), side + (top - side) * Math.sin(a)]); } pts.push([r, side], [r, 0]); return pts; };
  for (const [u, v, an, ln, wd] of J.gh) {
    const tx = Math.cos(an), tz = Math.sin(an), nx = -tz, nz = tx, pr = prof(wd);
    const y0 = Math.min(hBil(u - tx * ln / 2, v - tz * ln / 2), hBil(u + tx * ln / 2, v + tz * ln / 2), hBil(u, v)) + 0.05;
    const nS = Math.max(2, Math.round(ln / 4) + 1), b0 = GP.length / 3;
    for (let k = 0; k < nS; k++) {
      const a = -ln / 2 + ln * k / (nS - 1);
      for (const [x, y] of pr) { GP.push(u + tx * a + nx * x, y0 + y, v + tz * a + nz * x); GS.push(a); }
      if (k) { const o = b0 + (k - 1) * pr.length, o2 = o + pr.length; for (let q = 0; q < pr.length - 1; q++) GI.push(o + q, o2 + q, o + q + 1, o + q + 1, o2 + q, o2 + q + 1); }
    }
    for (const a of [-ln / 2, ln / 2]) {   // 양 끝 막음 (부채꼴)
      const c0 = FP.length / 3; FP.push(u + tx * a, y0 + 1.2, v + tz * a);
      for (const [x, y] of pr) FP.push(u + tx * a + nx * x, y0 + y, v + tz * a + nz * x);
      for (let q = 0; q < pr.length - 1; q++) FI.push(c0, c0 + 1 + q, c0 + 2 + q);
    }
  }
  const ghMat = new THREE.MeshStandardMaterial({ color: srgb(0.95, 0.97, 0.97), emissive: srgb(0.12, 0.13, 0.13), roughness: 0.3, metalness: 0, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false });
  ghMat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute float aS; varying float vS;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvS = aS;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vS;")
      .replace("#include <color_fragment>", `#include <color_fragment>
      { float fw = fwidth(vS) + 1e-4, rib = 1.0 - smoothstep(0.0, 0.05 + fw, abs(fract(vS) - 0.5) - 0.42);   // 1 m 간격 활대
        diffuseColor.rgb *= 1.0 - 0.28 * rib * (1.0 - smoothstep(0.2, 0.5, fw)); }`);
  };
  const ghEnd = new THREE.MeshStandardMaterial({ color: srgb(0.88, 0.9, 0.9), roughness: 0.35, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false });
  if (GI.length) {
    const m1 = new THREE.Mesh(mk(GP, GI, GS), ghMat), m2 = new THREE.Mesh(mk(FP, FI), ghEnd);
    for (const m of [m1, m2]) { m.castShadow = true; m.receiveShadow = true; m.renderOrder = 2; m.userData = { name: "비닐하우스", kind: "하우스" }; grp.add(m); }
  }
  // 담장
  const WP = [], WI = [];
  const quad = (a, b, c, d) => { const o = WP.length / 3; WP.push(...a, ...b, ...c, ...d); WI.push(o, o + 1, o + 2, o, o + 2, o + 3); };
  for (const f of J.wall) {
    for (let i = 0; i + 3 < f.length; i += 2) {
      const u0 = f[i], v0 = f[i + 1], u1 = f[i + 2], v1 = f[i + 3], L_ = Math.hypot(u1 - u0, v1 - v0); if (L_ < 0.05) continue;
      const nx = -(v1 - v0) / L_ * 0.1, nz = (u1 - u0) / L_ * 0.1, h0 = hBil(u0, v0) - 0.1, h1 = hBil(u1, v1) - 0.1, H = 1.6;
      quad([u0 + nx, h0, v0 + nz], [u1 + nx, h1, v1 + nz], [u1 + nx, h1 + H, v1 + nz], [u0 + nx, h0 + H, v0 + nz]);
      quad([u1 - nx, h1, v1 - nz], [u0 - nx, h0, v0 - nz], [u0 - nx, h0 + H, v0 - nz], [u1 - nx, h1 + H, v1 - nz]);
      quad([u0 + nx, h0 + H, v0 + nz], [u1 + nx, h1 + H, v1 + nz], [u1 - nx, h1 + H, v1 - nz], [u0 - nx, h0 + H, v0 - nz]);
    }
  }
  if (WI.length) { const m = new THREE.Mesh(mk(WP, WI), new THREE.MeshStandardMaterial({ color: srgb(0.7, 0.68, 0.64), roughness: 0.95, side: THREE.DoubleSide })); m.castShadow = m.receiveShadow = true; m.userData = { name: "담장", kind: "담장" }; grp.add(m); }
  // 논두렁 (단면 삼각형)
  const LP = [], LI = [];
  for (const f of J.levee) {
    const n = f.length / 2; if (n < 2) continue; const b0 = LP.length / 3;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); let tx = f[b * 2] - f[a * 2], tz = f[b * 2 + 1] - f[a * 2 + 1]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const u = f[i * 2], v = f[i * 2 + 1], y = hBil(u, v);
      LP.push(u - tz * 0.4, y - 0.05, v + tx * 0.4, u, y + 0.3, v, u + tz * 0.4, y - 0.05, v - tx * 0.4);
      if (i) { const o = b0 + (i - 1) * 3, o2 = o + 3; LI.push(o, o2, o + 1, o + 1, o2, o2 + 1, o + 1, o2 + 1, o + 2, o + 2, o2 + 1, o2 + 2); }
    }
  }
  const lvMat = new THREE.MeshStandardMaterial({ color: srgb(0.42, 0.47, 0.3), roughness: 1, side: THREE.DoubleSide });
  if (LI.length) { const m = new THREE.Mesh(mk(LP, LI), lvMat); m.receiveShadow = true; m.userData = { name: "논두렁", kind: "논" }; grp.add(m); }
  const LV_C = [[0.47, 0.44, 0.32], [0.4, 0.48, 0.28], [0.56, 0.52, 0.34], [0.8, 0.82, 0.84]];
  return { grp, season: i => lvMat.color.copy(srgb(...LV_C[i])), n: J.gh.length };
})();

// ───────────────────────── 차 (tools/diorama_roadphoto_okj.py 가 노면 사진에서 찾은 자리·방향·색, 사진에서는 지움)
//   형상: 승용·SUV·트럭·버스 옆모습을 둥근 모서리로 뽑아냄 + 유리창·바퀴·전조등·미등 (밤에 켜짐)
//   차선: 도로 폭·차로 수로 차로 중심을 정하고(그린 차선과 같은 규칙), 찾은 차를 진행 방향 쪽 가장 가까운 차로에 붙임
//   주행: 길이 120 m 넘는 폭 6 m 이상 도로의 차로 위 차는 그 차로를 따라 달림 (도로 등급별 속도, 같은 차로는 같은 속도라 겹치지 않음)
//         가장자리(연석 0.8 m 안)·골목 차는 주차로 보고 세워 둠. 도로 끝에 닿으면 작아지며 사라졌다가 시작점에서 다시 나옴
const CARS3D = await (async () => {
  if (!meta.cars || !ROADS.length) return null;
  const C = await fetch(BASE + "cars.json" + VQ).then(r => r.json()).catch(() => null); if (!C || !C.length) return null;
  // ── 형상
  const extr = (pts, depth, bev, sm) => {
    for (let k = 0; k < (sm || 0); k++) { const R = []; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; R.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]); } pts = R; }   // 모서리 둥글게
    const sh = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.ExtrudeGeometry(sh, bev ? { depth, bevelEnabled: true, bevelThickness: bev, bevelSize: bev * 0.7, bevelSegments: 3, steps: 1, curveSegments: 4 } : { depth, bevelEnabled: false });
    g.translate(0, 0, -depth / 2); return g;
  };
  const boxG = (x0, x1, y0, y1, z0, z1) => { const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0); g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); return g; };
  const mergeG = (gs, cols) => {   // 위치·법선(+색) 합치기
    const P = [], N = [], Cc = [];
    gs.forEach((g, k) => { const ng = g.index ? g.toNonIndexed() : g; P.push(...ng.attributes.position.array); N.push(...ng.attributes.normal.array); if (cols) for (let i = 0; i < ng.attributes.position.count; i++) Cc.push(...cols[k]); });
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
    if (cols) g.setAttribute("color", new THREE.Float32BufferAttribute(Cc, 3)); return g;
  };
  const wheels = (xs, r, W) => mergeG(xs.flatMap(x => [-1, 1].map(sd => { const g = new THREE.CylinderGeometry(r, r, 0.24, 16); g.rotateX(Math.PI / 2); g.translate(x, r, sd * (W / 2 - 0.15)); return g; })));
  const lamps = (L, W, y, h, rearY) => {   // 앞 전조등(흰색)·뒤 미등(빨강)
    const gs = [], cs = [];
    for (const sd of [-1, 1]) {
      gs.push(boxG(L / 2 - 0.02, L / 2 + 0.06, y, y + h, sd * (W / 2 - 0.42) - 0.17, sd * (W / 2 - 0.42) + 0.17)); cs.push([1, 0.97, 0.88]);
      gs.push(boxG(-L / 2 - 0.06, -L / 2 + 0.02, rearY, rearY + h, sd * (W / 2 - 0.35) - 0.17, sd * (W / 2 - 0.35) + 0.17)); cs.push([0.85, 0.06, 0.05]);
    }
    return mergeG(gs, cs);
  };
  const TYPES = [
    { n: "승용차", L: 4.6, W: 1.82,
      body: extr([[-2.3, 0.3], [2.25, 0.3], [2.3, 0.6], [2.18, 0.8], [1.05, 0.9], [0.42, 1.38], [-0.78, 1.42], [-1.78, 1.0], [-2.25, 0.95], [-2.32, 0.62]], 1.7, 0.06, 2),
      glass: extr([[1.12, 0.9], [0.5, 1.33], [-0.76, 1.36], [-1.72, 1.0], [-1.2, 0.95], [0.6, 0.95]], 1.9, 0, 1), wh: wheels([1.42, -1.38], 0.32, 1.82), lp: lamps(4.6, 1.82, 0.66, 0.12, 0.74) },
    { n: "SUV·승합", L: 4.8, W: 1.92,
      body: extr([[-2.4, 0.36], [2.35, 0.36], [2.42, 0.72], [2.3, 0.94], [1.25, 1.02], [0.75, 1.7], [-2.22, 1.76], [-2.4, 1.56], [-2.43, 0.7]], 1.8, 0.06, 2),
      glass: extr([[1.32, 1.02], [0.82, 1.64], [-2.12, 1.68], [-2.46, 1.46], [-2.46, 1.14], [1.0, 1.1]], 2.0, 0, 1), wh: wheels([1.5, -1.45], 0.36, 1.92), lp: lamps(4.8, 1.92, 0.78, 0.14, 0.95) },
    { n: "트럭", L: 7.5, W: 2.3,
      body: mergeG([extr([[2.0, 0.55], [3.72, 0.55], [3.75, 2.45], [3.5, 2.7], [2.0, 2.7]], 2.18, 0.06), boxG(-3.75, 1.9, 1.0, 3.0, -1.15, 1.15)]),
      glass: extr([[3.82, 1.55], [3.82, 2.42], [3.55, 2.62], [2.45, 2.62], [2.45, 1.55]], 2.34), wh: mergeG([wheels([2.7, -1.5, -2.6], 0.46, 2.3), boxG(-3.6, 3.6, 0.4, 1.0, -0.6, 0.6)]), lp: lamps(7.5, 2.3, 0.75, 0.16, 0.75) },
    { n: "버스", L: 11, W: 2.5,
      body: extr([[-5.45, 0.35], [5.45, 0.35], [5.5, 2.9], [5.25, 3.2], [-5.35, 3.2], [-5.45, 2.9]], 2.38, 0.06, 1),
      glass: extr([[5.6, 1.0], [5.6, 2.85], [-5.3, 2.85], [-5.3, 1.4], [4.6, 1.4], [4.6, 1.0]], 2.54), wh: wheels([3.7, -2.9], 0.5, 2.5), lp: lamps(11, 2.5, 0.65, 0.16, 0.9) },
  ];
  const mBody = new THREE.MeshPhysicalMaterial({ roughness: 0.32, metalness: 0.15, clearcoat: 0.8, clearcoatRoughness: 0.15 });
  const mGlass = new THREE.MeshStandardMaterial({ color: srgb(0.09, 0.12, 0.15), roughness: 0.06, metalness: 0.7 });
  const mTyre = new THREE.MeshStandardMaterial({ color: srgb(0.08, 0.08, 0.08), roughness: 0.85 });
  const mShadow = (() => {   // 차 밑 접지 그림자 (가운데 진하고 가장자리 흐림)
    const cv = document.createElement("canvas"); cv.width = 64; cv.height = 32; const x = cv.getContext("2d");
    const g = x.createRadialGradient(32, 16, 4, 32, 16, 30); g.addColorStop(0, "rgba(0,0,0,0.75)"); g.addColorStop(0.55, "rgba(0,0,0,0.5)"); g.addColorStop(1, "rgba(0,0,0,0)");
    x.setTransform(1, 0, 0, 0.5, 0, 8); x.fillStyle = g; x.fillRect(0, -16, 64, 64);
    const tx = new THREE.CanvasTexture(cv);
    return new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: tx, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  })();
  const mLamp = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(0.6, 0.6, 0.6) });
  // ── 도로 선 (길이 s, 높이) 미리 계산
  const RD = ROADS.map(r => {
    const p = r.p, n = p.length / 4, S_ = new Float32Array(n), Y = new Float32Array(n), B = new Uint8Array(n), off = 0.18 + (7 - r.k) * 0.025;
    for (let i = 0; i < n; i++) {
      if (i) S_[i] = S_[i - 1] + Math.hypot(p[i * 4] - p[i * 4 - 4], p[i * 4 + 1] - p[i * 4 - 3]);
      const u = p[i * 4], v = p[i * 4 + 1], yc = p[i * 4 + 2]; B[i] = yc > hBil(u, v) + 1.5 ? 1 : 0; Y[i] = yc;
    }
    return { r, p, n, S: S_, Y, B, off, len: S_[n - 1] };
  });
  const at = (R, s) => {   // 도로 R의 길이 s 지점: 중심 u, v, 높이, 접선
    const { p, S: S_, n } = R; s = clamp(s, 0, R.len);
    let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S_[m] <= s) lo = m; else hi = m; }
    const f = (s - S_[lo]) / Math.max(1e-6, S_[hi] - S_[lo]);
    let tx = p[hi * 4] - p[lo * 4], tz = p[hi * 4 + 1] - p[lo * 4 + 1]; const tl = Math.hypot(tx, tz) || 1;
    return { u: p[lo * 4] + (p[hi * 4] - p[lo * 4]) * f, v: p[lo * 4 + 1] + (p[hi * 4 + 1] - p[lo * 4 + 1]) * f, yc: R.Y[lo] + (R.Y[hi] - R.Y[lo]) * f, br: R.B[lo] || R.B[hi], tx: tx / tl, tz: tz / tl };
  };
  const place = (R, s, lat) => {   // 차로 위 한 점 (그린 도로 띠와 같은 높이 규칙)
    const q = at(R, s), nx = -q.tz, nz = q.tx, x = q.u + nx * lat, z = q.v + nz * lat;
    const y = (q.br ? q.yc : Math.max(hBil(x, z), q.yc - 0.5)) + R.off;
    return { x, y, z, tx: q.tx, tz: q.tz };
  };
  // 차로 중심 (그린 차선과 같은 규칙: 차로 폭 = (도로 폭 − 가장자리) / 차로 수, 큰길 중앙분리대 1.4 m)
  const lanes = r => {
    const w = r.w, ln = Math.max(1, r.ln), lw = (w - (r.k < 4.5 ? 1.0 : 0.3)) / ln, med = !r.ow && r.k < 2.5 && w >= 18 ? 0.7 : 0;
    if (r.ow) return { lw, c: Array.from({ length: ln }, (_, i) => -ln * lw / 2 + (i + 0.5) * lw) };
    const nd = Math.max(1, Math.floor(ln / 2)); return { lw, c: Array.from({ length: nd }, (_, i) => med + (i + 0.5) * lw) };   // 진행 방향 오른쪽 (lat > 0), 반대 방향은 부호만 바꿈
  };
  // 가까운 도로 찾기: 2 m 마다 점, 10 m 칸으로 묶음
  const grid = new Map(), key = (u, v) => Math.floor(u / 10) + "," + Math.floor(v / 10);
  RD.forEach((R, ri) => { for (let s = 0; s <= R.len; s += 2) { const q = at(R, s), k = key(q.u, q.v); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(ri, s); } });
  const nearest = (u, v, yc) => {   // yc: 찾은 차 높이. 높이가 2 m 넘게 다른 도로(위 고가·아래 길)는 고르지 않음
    let best = null, bd = 1e9; const gu = Math.floor(u / 10), gv = Math.floor(v / 10);
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) { const L_ = grid.get((gu + a) + "," + (gv + b)); if (!L_) continue; for (let i = 0; i < L_.length; i += 2) { const q = at(RD[L_[i]], L_[i + 1]), d = Math.hypot(q.u - u, q.v - v); if (d < bd && Math.abs(q.yc - yc) < 2) { bd = d; best = [L_[i], L_[i + 1]]; } } }
    if (!best) return null;
    let [ri, s] = best; const R = RD[ri];
    for (const ds of [1, 0.5, 0.25]) for (const sg of [-1, 1]) { const q0 = at(R, s), q1 = at(R, s + sg * ds); if (Math.hypot(q1.u - u, q1.v - v) < Math.hypot(q0.u - u, q0.v - v)) s = clamp(s + sg * ds, 0, R.len); }
    const q = at(R, s); return { ri, s, lat: (u - q.u) * -q.tz + (v - q.v) * q.tx, ang: Math.atan2(q.tz, q.tx) };
  };
  // ── 차 나누기: 달리는 차 / 서 있는 차
  //   1) 찾은 차를 높이가 맞는 가장 가까운 도로에 붙임
  //   2) 차로 중심은 사진 속 차들이 실제로 선 가로 위치를 도로·방향별로 묶어 정함 (사진 차로와 맞춤). 차가 없는 차로는 규칙(차로 수·폭)으로 채움
  //   3) 차로 띠 안 차는 그 차로를 달리고, 띠 밖(가장자리·골목)은 서 있음. 달리는 차로를 막는 서 있는 차는 뺌
  const SPD = k => (k <= 2 ? 50 : k <= 4 ? 40 : 30) / 3.6;
  const typeOf = (c, i) => c[4] >= 9.5 ? 3 : c[4] >= 6.5 ? 2 : c[4] >= 4.95 ? 1 : ((i * 2654435761) >>> 0) % 10 < 3 ? 1 : 0;
  const HALF_W = [0.95, 1.0, 1.2, 1.3];
  const pre = [];
  C.forEach((c, i) => { const nr = nearest(c[0], c[1], c[2]); if (nr) pre.push({ c, i, nr, sd: Math.cos(c[3] - nr.ang) >= 0 ? 1 : -1 }); });
  // 양방향 도로: 중심선 어느 쪽이 어느 방향인지 (사진 차 방향 다수결, 우측 통행)
  let agree = 0, tot = 0; for (const p of pre) if (!RD[p.nr.ri].r.ow && Math.abs(p.nr.lat) > 1) { tot++; if (p.sd === Math.sign(p.nr.lat)) agree++; }
  const RH = agree >= tot / 2 ? 1 : -1;
  const movable = R => R.r.w >= 6 && R.len >= 120 && R.r.k < 6.5;
  const LANES = new Map();   // "ri:side" → 차로 중심 lat 목록
  const laneSet = (ri, side) => {
    const key = ri + ":" + side; if (LANES.has(key)) return LANES.get(key);
    const R = RD[ri], rd = R.r, hw = rd.w / 2, L_ = lanes(rd), lim = hw - 1.1, inner = rd.ow ? -lim : (!rd.ow && rd.k < 2.5 && rd.w >= 18 ? 1.7 : 1.2);
    const lats = pre.filter(p => p.nr.ri === ri && (rd.ow || Math.sign(p.nr.lat) === side) && Math.abs(p.nr.lat) <= hw - 0.8).map(p => p.nr.lat).sort((a, b) => a - b);
    let cl = []; for (const x of lats) { const g = cl[cl.length - 1]; if (g && x - g.m < 1.8) { g.s += x; g.n++; g.m = g.s / g.n; } else cl.push({ s: x, n: 1, m: x }); }
    for (let k = 0; k + 1 < cl.length;) { if (cl[k + 1].m - cl[k].m < 2.7) { const a = cl[k], b = cl[k + 1]; a.s += b.s; a.n += b.n; a.m = a.s / a.n; cl.splice(k + 1, 1); } else k++; }
    const sg = rd.ow ? 1 : side;
    let cs = cl.map(g => g.m);
    for (const r0 of L_.c) { const x = sg * r0; if (cs.every(c0 => Math.abs(c0 - x) > 2.4)) cs.push(x); }   // 사진에 차가 없는 차로
    cs = cs.map(x => rd.ow ? clamp(x, -lim, lim) : side * clamp(Math.abs(x), inner, Math.max(inner, lim))).sort((a, b) => a - b);
    const out = []; for (const x of cs) if (!out.length || x - out[out.length - 1] >= 2.6) out.push(x);
    LANES.set(key, out); return out;
  };
  // 사진 차선 (tools/diorama_lanes_okj.py): 도로마다 40 m 구간별 차로 중심. 상하행 경계는 노란 중앙선, 못 찾으면 도로 중심선에 가장 가까운 차로 사이
  const chunkAt = (R, s) => {
    const L_ = R.r.lcs; if (!L_ || !L_.length) return null;
    let lo = 0, hi = L_.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L_[m][0] <= s) lo = m; else hi = m; }
    const k = Math.abs(L_[lo][0] - s) <= Math.abs(L_[hi][0] - s) ? lo : hi; return Math.abs(L_[k][0] - s) <= 30 ? L_[k] : null;
  };
  const divOf = ch => { if (ch[2] !== null && ch[2] !== undefined) return ch[2]; const c = ch[1]; let d = 0, bd = 1e9; for (let k = 0; k + 1 < c.length; k++) { const m = (c[k] + c[k + 1]) / 2; if (Math.abs(m) < bd) { bd = Math.abs(m); d = m; } } return c.length > 1 ? d : 0; };
  const lanesAt = (R, ch, side) => { const lim = R.r.w / 2 - 0.9; const c = ch[1].filter(x => Math.abs(x) <= lim); if (R.r.ow) return c; const d = divOf(ch); return c.filter(x => side > 0 ? x > d : x < d); };   // 도로 폭 밖 차선은 안 씀
  // 차로 순번: 구간마다 상하행 경계에서 바깥쪽으로 1, 2, 3… 차로 (일방은 왼쪽부터). 그 도로·방향의 차로 수(가장 흔한 값)와 다른 구간은 잘못 잡은 것으로 보고 건너뜀
  //   차는 순번을 기억하고, 가로 위치는 앞뒤 구간의 같은 순번 차로 중심을 이어서 씀 (수치지도 중심선이 사진 도로와 어긋나도 사진 차로를 따라감)
  for (const R of RD) {
    if (!R.r.lcs || !movable(R)) continue;
    const lim = R.r.w / 2 - 0.9, S_ = { 1: [], "-1": [] };
    for (const ch of R.r.lcs) {
      const c = ch[1].filter(x => Math.abs(x) <= lim); if (!c.length) continue;
      if (R.r.ow) { S_[1].push([ch[0], [...c].sort((a, b) => a - b)]); continue; }
      const d = divOf(ch);
      S_[1].push([ch[0], c.filter(x => x > d).sort((a, b) => a - b)]); S_[-1].push([ch[0], c.filter(x => x < d).sort((a, b) => b - a)]);
    }
    R.LN = {};
    for (const sd of [1, -1]) {
      const L_ = S_[sd]; if (!L_.length) continue;
      const cnt = {}; for (const [, c] of L_) if (c.length) cnt[c.length] = (cnt[c.length] || 0) + 1;
      const n = +Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0]; if (!n) continue;
      const ok = L_.filter(([, c]) => c.length === n); if (ok.length < 2 && L_.length > 3) continue;
      R.LN[sd] = { n, ch: ok };
    }
  }
  const latAt = (R, sd, o, s) => {   // 도로 R, 방향 쪽 sd, 순번 o 차로의 길이 s 지점 가로 위치
    const L_ = R.LN[sd].ch; if (s <= L_[0][0]) return L_[0][1][o]; if (s >= L_[L_.length - 1][0]) return L_[L_.length - 1][1][o];
    let lo = 0, hi = L_.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L_[m][0] <= s) lo = m; else hi = m; }
    const f = (s - L_[lo][0]) / (L_[hi][0] - L_[lo][0]); return L_[lo][1][o] + (L_[hi][1][o] - L_[lo][1][o]) * f;
  };
  const cars = [], taken = new Map();
  for (const { c, i, nr, sd } of pre) {
    const [u, v, yc, an, ln, wd, r, g, b] = c, t = typeOf(c, i), R = RD[nr.ri], rd = R.r, hw = rd.w / 2;
    const yg = hBil(u, v), y0 = (yc > yg + 1.5 ? yc : Math.max(yg, yc - 0.5)) + R.off;
    const car = { id: cars.length, t, col: [r, g, b], ln: t >= 2 ? clamp(ln, 6, 12) : clamp(ln, 4.2, 5.1), wd: HALF_W[t] * 2, R, s: nr.s, lat: nr.lat, dir: 1, v: 0, u0: u, v0: v, an0: an, y0 };
    const LN = movable(R) && R.LN && (R.LN[1] || R.LN[-1]) ? R.LN : null;
    let bo = null, bsd = 0, bd = 1.5;
    if (LN) for (const s_ of [1, -1]) { if (!LN[s_]) continue; for (let o = 0; o < LN[s_].n; o++) { const d = Math.abs(latAt(R, s_, o, nr.s) - nr.lat); if (d < bd) { bd = d; bo = o; bsd = s_; } } }
    if (bo !== null) {   // 사진 차선 차로 1.5 m 안: 그 차로(순번)를 따라 달림
      car.dir = rd.ow ? sd : bsd * RH; car.side = bsd; car.o = bo; car.lat = latAt(R, bsd, bo, nr.s);
      const kk = "o" + nr.ri + ":" + bsd + ":" + bo, arr = taken.get(kk) || [];
      if (arr.some(s0 => Math.abs(s0 - car.s) < 8)) continue;
      arr.push(car.s); taken.set(kk, arr);
      car.v = SPD(rd.k) * (0.9 + 0.2 * (((i * 2246822519) >>> 0) % 100) / 100); car.cv = car.v;
    } else if (movable(R) && !LN && Math.abs(nr.lat) <= hw - 0.8) {   // 사진 차선 없는 도로: 사진 차 위치 묶음·차로 수 규칙
      const side = rd.ow ? 1 : (Math.sign(nr.lat) || 1), Ls = laneSet(nr.ri, side);
      let li = 0, bd = 1e9; Ls.forEach((x, k) => { const d = Math.abs(x - nr.lat); if (d < bd) { bd = d; li = k; } });
      if (bd < 1.4) {
        car.dir = rd.ow ? sd : side * RH; car.lat = car.latT = Ls[li]; car.lane = li; car.side = side;
        const kk = nr.ri + ":" + car.dir + ":" + car.lat.toFixed(2), arr = taken.get(kk) || [];
        if (arr.some(s0 => Math.abs(s0 - car.s) < 8)) continue;           // 같은 차로 8 m 안 겹침 빼기
        arr.push(car.s); taken.set(kk, arr);
        car.v = SPD(rd.k) * (0.9 + 0.2 * (((i * 2246822519) >>> 0) % 100) / 100); car.cv = car.v;   // 차마다 ±10 %
      }
    }
    cars.push(car);
  }
  // 달리는 차로 위(차로 중심 2.6 m 안)에 걸친 서 있는 차, 달리는 도로 차도 안(가장자리 1 m 안쪽)에 남은 서 있는 차는 뺌 (사진에서 차로에 서 있던 차) (지나가는 차와 부딪힘)
  const R_lcs = R => R.r.lcs && R.r.lcs.length;
  const lg = new Map(), lk = (x, z) => Math.floor(x / 6) + "," + Math.floor(z / 6);
  for (const [key, Ls] of LANES) { const ri = +key.split(":")[0], R = RD[ri]; if (!cars.some(c => c.v && c.R === R)) continue; for (const x of Ls) for (let s = 0; s <= R.len; s += 1.5) { const q = place(R, s, x), k = lk(q.x, q.z); if (!lg.has(k)) lg.set(k, []); lg.get(k).push(q.x, q.z); } }
  { const seen = new Set(); for (const c of cars) if (c.v && c.o !== undefined) { const k0 = RD.indexOf(c.R) + ":" + c.side + ":" + c.o; if (seen.has(k0)) continue; seen.add(k0); for (let s = 0; s <= c.R.len; s += 1.5) { const q = place(c.R, s, latAt(c.R, c.side, c.o, s)), k = lk(q.x, q.z); if (!lg.has(k)) lg.set(k, []); lg.get(k).push(q.x, q.z); } } }
  let dropP = 0;
  for (let k = cars.length - 1; k >= 0; k--) {
    const c = cars[k]; if (c.v) continue;
    let hit = movable(c.R) && cars.some(d => d.v && d.R === c.R) && Math.abs(c.lat) <= c.R.r.w / 2 - 1.0; const gx = Math.floor(c.u0 / 6), gz = Math.floor(c.v0 / 6);
    for (let a = -1; a <= 1 && !hit; a++) for (let b = -1; b <= 1 && !hit; b++) { const L_ = lg.get((gx + a) + "," + (gz + b)); if (L_) for (let j = 0; j < L_.length; j += 2) if (Math.hypot(L_[j] - c.u0, L_[j + 1] - c.v0) < 2.6) { hit = true; break; } }
    if (hit) { cars.splice(k, 1); dropP++; }
  }
  // 서 있는 차끼리 겹침(사진에서 두 번 잡힌 차) 하나 뺌
  const pk = new Map();
  for (let k = cars.length - 1; k >= 0; k--) {
    const c = cars[k]; if (c.v) continue;
    const hx = Math.cos(c.an0), hz = Math.sin(c.an0), gx = Math.floor(c.u0 / 8), gz = Math.floor(c.v0 / 8);
    let hit = false;
    for (let a = -1; a <= 1 && !hit; a++) for (let b = -1; b <= 1 && !hit; b++) for (const d of pk.get((gx + a) + "," + (gz + b)) || []) {
      const rx = d.u0 - c.u0, rz = d.v0 - c.v0;
      if (Math.abs(rx * hx + rz * hz) < (c.ln + d.ln) / 2 - 0.2 && Math.abs(-rx * hz + rz * hx) < (c.wd + d.wd) / 2 - 0.1) { hit = true; break; }
    }
    if (hit) { cars.splice(k, 1); dropP++; continue; }
    const key = gx + "," + gz; if (!pk.has(key)) pk.set(key, []); pk.get(key).push(c);
  }
  const MT = new Map(); cars.forEach((c, k) => { c.id = k; if (c.v) { const key = RD.indexOf(c.R) + ":" + (c.side || 0) + ":" + (c.o !== undefined ? c.o : c.lat.toFixed(1)); if (!MT.has(key)) MT.set(key, []); MT.get(key).push(c); c.mates = MT.get(key); } });
  // 일방 도로(상·하행 따로 그린 길): 한 차로 줄·한 도로 안 방향은 다수결 하나로 (마주 보고 막히는 것 막음)
  const vote = new Map();
  for (const c of cars) if (c.v && c.R.r.ow) vote.set(c.mates, (vote.get(c.mates) || 0) + c.dir);
  for (const c of cars) if (c.v && c.R.r.ow) c.dir = vote.get(c.mates) >= 0 ? 1 : -1;
  // ── 인스턴스
  const grp = new THREE.Group(); grp.name = "차";
  const IM = TYPES.map((T, k) => {
    const list = cars.filter(c => c.t === k); if (!list.length) return null;
    const mk = (g, m) => { const im = new THREE.InstancedMesh(g, m, list.length); im.castShadow = true; im.receiveShadow = true; im.userData = { name: T.n, kind: "차" }; im.frustumCulled = false; grp.add(im); return im; };
    const sg = new THREE.PlaneGeometry(T.L + 0.7, T.W + 0.6); sg.rotateX(-Math.PI / 2); sg.translate(0, 0.04, 0);
    const meshes = [mk(T.body, mBody), mk(T.glass, mGlass), mk(T.wh, mTyre), mk(T.lp, mLamp), mk(sg, mShadow)];
    meshes[3].castShadow = false; meshes[4].castShadow = false; meshes[4].receiveShadow = false; meshes[4].renderOrder = 1;
    const col = new THREE.Color();
    list.forEach((c, i) => { c.i = i; meshes[0].setColorAt(i, col.setRGB(c.col[0] / 255, c.col[1] / 255, c.col[2] / 255, THREE.SRGBColorSpace)); });
    return { T, list, meshes };
  });
  const o = new THREE.Object3D();
  const put = (im, c, x, y, z, ang, f) => {
    const T = im.T, sx = c.t >= 2 ? clamp(c.ln / T.L, 0.75, 1.3) : clamp(c.ln / T.L, 0.92, 1.1), sz = c.wd / T.W;
    o.position.set(x, y, z); o.rotation.set(0, -ang, 0); o.scale.set(sx * f, f, sz * f); o.updateMatrix();
    for (const m of im.meshes) m.setMatrixAt(c.i, o.matrix);
  };
  // 앞차 따라가기: 앞 32 m 안, 옆으로 두 차 폭 안에 같은 쪽으로 가는 차(또는 서 있는 차)가 있으면 설 수 있는 속도로 줄이거나 섬. 교차로 신호는 없음
  const hash = new Map(), hk = (x, z) => Math.floor(x / 10) + "," + Math.floor(z / 10);
  const ahead = (c, d) => { const rx = d.x - c.x, rz = d.z - c.z, a = rx * c.hx + rz * c.hz, l = Math.abs(-rx * c.hz + rz * c.hx); return a > 0 && a < 32 && l < (c.wd + d.wd) / 2 + 0.3 ? a - (c.ln + d.ln) / 2 : null; };
  const gapOf = c => {
    let g = 1e9; const gx = Math.floor(c.x / 10), gz = Math.floor(c.z / 10);
    for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) { const L_ = hash.get((gx + a) + "," + (gz + b)); if (L_) for (const d of L_) {
      if (d === c || d.f < 0.05) continue;
      if (d.v && c.hx * d.hx + c.hz * d.hz < 0.7) continue;   // 가로지르는·마주 오는 차에는 서지 않음 (신호가 없어 교차로에서 서로 막힘)
      const gp = ahead(c, d); if (gp === null || gp < -3) continue;   // 깊이 겹친 것(처음부터 겹쳐 놓인 것)만 무시
      if (d.v && d.id < c.id && ahead(d, c) !== null) continue;          // 서로 막음: 번호 작은 차 d 가 비켜 줌
      if (gp < g) g = gp;
    } }
    return g;
  };
  const update = dt => {
    hash.clear();
    for (const im of IM) if (im) for (const c of im.list) if (c.x !== undefined) { const k = hk(c.x, c.z); if (!hash.has(k)) hash.set(k, []); hash.get(k).push(c); }
    for (const im of IM) {
      if (!im) continue;
      for (const c of im.list) {
        if (!c.v && c._done) continue;
        let x, y, z, ang, f = 1;
        if (c.v) {
          if (dt > 0 && c.x !== undefined) {
            const g = gapOf(c), tgt = Math.min(c.v, g < 2 ? 0 : Math.sqrt(2 * 6 * (g - 2)));   // 남은 거리(앞차와 2 m 띄움)에서 6 m/s² 로 설 수 있는 속도
            c.cv = tgt < c.cv ? tgt : Math.min(tgt, c.cv + 2.5 * dt);
          }
          c.s += c.dir * c.cv * dt;
          if (c.s > c.R.len || c.s < 0) {   // 도로 끝: 시작점 10 m 안에 같은 줄 차가 없을 때만 다시 나옴, 있으면 끝에 숨어 기다림
            const s2 = c.s > c.R.len ? c.s - c.R.len : c.s + c.R.len, mates = c.mates;
            if (mates && mates.some(d => d !== c && d.dir === c.dir && Math.abs(d.s - s2) < 10)) c.s = c.s > c.R.len ? c.R.len : 0;
            else c.s = s2;
          }
          if (c.o !== undefined) c.lat = latAt(c.R, c.side, c.o, c.s);
          const q = place(c.R, c.s, c.lat); x = q.x; y = q.y; z = q.z; ang = Math.atan2(q.tz, q.tx) + (c.dir < 0 ? Math.PI : 0);
          f = clamp(Math.min(c.s, c.R.len - c.s) / 6, 0.001, 1);          // 도로 끝 6 m: 작아지며 사라짐
        } else {   // 서 있는 차: 찾은 자리·방향 그대로
          x = c.u0; z = c.v0; y = c.y0; ang = c.an0; c._done = true;
        }
        c.x = x; c.z = z; c.hx = Math.cos(ang); c.hz = Math.sin(ang); c.f = f;
        put(im, c, x, y, z, ang, f);
      }
      for (const m of im.meshes) m.instanceMatrix.needsUpdate = true;
    }
  };
  // 점검: 겹친 차 쌍, 도로 폭 밖으로 나간 달리는 차
  const stats = () => {
    let ov = 0, off = 0; const pairs = [];
    for (const L_ of hash.values()) for (let a = 0; a < L_.length; a++) for (let b = a + 1; b < L_.length; b++) {
      const c = L_[a], d = L_[b]; if (c.f < 0.5 || d.f < 0.5) continue;
      const rx = d.x - c.x, rz = d.z - c.z, al = Math.abs(rx * c.hx + rz * c.hz), la = Math.abs(-rx * c.hz + rz * c.hx);
      if (al < (c.ln + d.ln) / 2 - 0.3 && la < (c.wd + d.wd) / 2 - 0.2) { ov++; if (pairs.length < 20) pairs.push([+c.x.toFixed(1), +c.z.toFixed(1), c.id, d.id, !!c.v, !!d.v]); }
    }
    for (const c of cars) if (c.v && Math.abs(c.lat) + c.wd / 2 > c.R.r.w / 2 + 0.1) off++;
    return { ov, off, pairs, dropP, stop: cars.filter(c => c.v && c.cv < 0.5).length, lcsMove: cars.filter(c => c.v && c.o !== undefined).length };
  };
  update(0); update(0);
  scene.add(grp);
  const nMove = cars.filter(c => c.v).length;
  return { grp, cars, stats, n: cars.length, nMove, tick: dt => { if (grp.visible && S.carRun !== false) update(dt); }, night: k => mLamp.color.setScalar(0.6 + 1.6 * k) };
})();

// ───────────────────────── 나무 (점군에서 찾은 위치·높이·수관폭). 형상은 trees.js
const TREES = makeTrees(scene, treeA, srgb);
const layoutTrees = () => TREES.update(camera.position, S, true);

// ───────────────────────── 열차 (고속열차 형태 단순 모형, 로고·문구 없음). 차량 좌표 x 앞, y 왼쪽, z 위
const PROF0 = [[-1.28, 0.62], [1.28, 0.62], [1.42, 0.78], [1.48, 1.05], [1.50, 1.6], [1.50, 2.6], [1.48, 3.2], [1.40, 3.5], [1.25, 3.78], [1.0, 3.93], [0.6, 4.02], [0, 4.05], [-0.6, 4.02], [-1.0, 3.93], [-1.25, 3.78], [-1.40, 3.5], [-1.48, 3.2], [-1.50, 2.6], [-1.50, 1.6], [-1.48, 1.05], [-1.42, 0.78]];
const chaikin = (Q, n) => { for (let k = 0; k < n; k++) { const R = []; for (let i = 0; i < Q.length; i++) { const a = Q[i], b = Q[(i + 1) % Q.length]; R.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]); } Q = R; } return Q; };
const PROF = chaikin(PROF0, 2), NOSE = 11;
const secAt = (x, t) => { const ws = Math.max(0.04, Math.sqrt(Math.max(0, 1 - Math.pow(t, 2.6))) * (1 - 0.35 * t)), hs = 1 - 0.82 * Math.pow(t, 1.35); return PROF.map(([y, z]) => [x, y * ws, 0.62 + (z - 0.62) * hs]); };
function carGeoms(Lc, noseF, noseB) {
  const body = [], win = [], blue = [], dark = [];
  const q = (A, a, b, c, d) => A.push(a, b, c, a, c, d);
  const h = Lc / 2, xs = [];
  const NT2 = Array.from({ length: 19 }, (_, i) => 1 - Math.pow(1 - i / 18, 1.6));
  if (noseB) for (const t of [...NT2].reverse()) xs.push([-h + NOSE - NOSE * t, t]); else xs.push([-h, 0]);
  if (noseF) for (const t of NT2) xs.push([h - NOSE + NOSE * t, t]); else xs.push([h, 0]);
  const secs = xs.map(([x, t]) => secAt(x, t));
  for (let k = 0; k < secs.length - 1; k++) for (let i = 0; i < PROF.length; i++) { const j = (i + 1) % PROF.length; q(body, secs[k][i], secs[k + 1][i], secs[k + 1][j], secs[k][j]); }
  const pane = (A, x0, x1, z0, z1) => { for (const sg of [1, -1]) { const y = sg * 1.515; q(A, [x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]); } };
  const wx0 = noseB ? -h + NOSE + 0.8 : -h + 2.4, wx1 = noseF ? h - NOSE - 0.6 : h - 2.4;
  for (let x = wx0; x + 1.05 <= wx1; x += 1.45) pane(win, x, x + 1.05, 2.62, 3.22);
  pane(blue, noseB ? -h + NOSE * 0.6 : -h + 0.1, noseF ? h - NOSE * 0.6 : h - 0.1, 1.25, 1.6);
  // 앞창: 코 윗면 쪽 어두운 면
  for (const [isF, on] of [[1, noseF], [-1, noseB]]) if (on) {
    const xa = isF * (h - NOSE * 0.42), xb = isF * (h - NOSE * 0.12), ta = 1 - (h - Math.abs(xa)) / NOSE, tb = 1 - (h - Math.abs(xb)) / NOSE;
    const A = secAt(xa, ta), B = secAt(xb, tb);
    for (let i = 0; i < PROF.length; i++) { const j = (i + 1) % PROF.length; if (A[i][2] > 2.9 && A[j][2] > 2.9) q(dark, A[i].map((v, k) => k === 2 ? v + 0.01 : v), B[i].map((v, k) => k === 2 ? v + 0.01 : v), B[j].map((v, k) => k === 2 ? v + 0.01 : v), A[j].map((v, k) => k === 2 ? v + 0.01 : v)); }
  }
  // 대차
  for (const xb of [-h + 3, h - 3]) for (const [x0, x1, y0, y1, z0, z1] of [[xb - 1.5, xb + 1.5, -1.2, 1.2, 0.15, 0.7]]) {
    const v = (x, y, z) => [x, y, z];
    q(dark, v(x0, y0, z1), v(x1, y0, z1), v(x1, y0, z0), v(x0, y0, z0)); q(dark, v(x0, y1, z0), v(x1, y1, z0), v(x1, y1, z1), v(x0, y1, z1));
    q(dark, v(x0, y0, z0), v(x1, y0, z0), v(x1, y1, z0), v(x0, y1, z0)); q(dark, v(x0, y0, z0), v(x0, y1, z0), v(x0, y1, z1), v(x0, y0, z1)); q(dark, v(x1, y1, z0), v(x1, y0, z0), v(x1, y0, z1), v(x1, y1, z1));
  }
  const mk = A => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(A.flat()), 3)); g.computeVertexNormals(); return g; };
  return { body: mk(body), win: mk(win), blue: mk(blue), dark: mk(dark) };
}
const clip = [new THREE.Plane(new THREE.Vector3(0, 0, 1), hv), new THREE.Plane(new THREE.Vector3(0, 0, -1), hv)];
const TMAT = {
  body: new THREE.MeshStandardMaterial({ color: srgb(0.93, 0.93, 0.92), roughness: 0.35, metalness: 0.1, clippingPlanes: clip, side: THREE.DoubleSide }),
  win: new THREE.MeshStandardMaterial({ color: srgb(0.10, 0.13, 0.17), roughness: 0.2, emissive: srgb(1, 0.85, 0.6), emissiveIntensity: 0, clippingPlanes: clip, side: THREE.DoubleSide }),
  blue: new THREE.MeshStandardMaterial({ color: srgb(0.10, 0.30, 0.62), roughness: 0.4, clippingPlanes: clip, side: THREE.DoubleSide }),
  dark: new THREE.MeshStandardMaterial({ color: srgb(0.12, 0.12, 0.13), roughness: 0.5, clippingPlanes: clip, side: THREE.DoubleSide }),
};
// 전동차 (7호선 형태 단순 모형): 상자 모양 스테인리스 차체, 한쪽 문 4개, 올리브 띠, 앞면 큰 창. 차량 19.5 m
const METRO = !!(meta.veh && meta.veh.kind === "metro");
const PROFM = chaikin([[-1.42, 0.95], [1.42, 0.95], [1.56, 1.1], [1.58, 1.4], [1.58, 3.05], [1.53, 3.45], [1.32, 3.66], [0.9, 3.76], [0, 3.8], [-0.9, 3.76], [-1.32, 3.66], [-1.53, 3.45], [-1.58, 3.05], [-1.58, 1.4], [-1.56, 1.1]], 1);
function metroGeoms(Lc, cabF, cabB) {
  const body = [], win = [], blue = [], dark = [], h = Lc / 2;
  const q = (A, a, b, c, d) => A.push(a, b, c, a, c, d);
  const sa = PROFM.map(([y, z]) => [-h, y, z]), sb = PROFM.map(([y, z]) => [h, y, z]), n = PROFM.length;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; q(body, sa[i], sb[i], sb[j], sa[j]); }
  for (const [S2, x] of [[sa, -h], [sb, h]]) { const c = [x, 0, 2.3]; for (let i = 0; i < n; i++) { const j = (i + 1) % n; x > 0 ? body.push(c, S2[i], S2[j]) : body.push(c, S2[j], S2[i]); } }
  const side = (A, x0, x1, z0, z1, k = 1.59) => { for (const sg of [1, -1]) { const y = sg * k; q(A, [x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]); } };
  const DOORS = [-0.36, -0.12, 0.12, 0.36].map(k => k * Lc);
  const xs = [-h + (cabB ? 2.2 : 0.8), ...DOORS.flatMap(c => [c - 0.75, c + 0.75]), h - (cabF ? 2.2 : 0.8)];
  for (let k = 0; k + 1 < xs.length; k += 2) { const a = xs[k] + 0.3, b = xs[k + 1] - 0.3; if (b - a > 0.6) side(win, a, b, 1.95, 3.0); }
  for (const c of DOORS) { side(dark, c - 0.66, c + 0.66, 1.0, 3.15, 1.585); side(win, c - 0.55, c - 0.06, 2.0, 2.95, 1.595); side(win, c + 0.06, c + 0.55, 2.0, 2.95, 1.595); }
  side(blue, -h + 0.05, h - 0.05, 1.5, 1.82); side(blue, -h + 0.05, h - 0.05, 3.25, 3.36);
  for (const [isF, on] of [[1, cabF], [-1, cabB]]) if (on) {   // 운전실 앞면: 큰 앞창 · 행선 표시 · 띠 · 전조등
    const fx = isF * (h + 0.02), fq = (A, y0, y1, z0, z1) => isF > 0 ? q(A, [fx, y0, z0], [fx, y1, z0], [fx, y1, z1], [fx, y0, z1]) : q(A, [fx, y1, z0], [fx, y0, z0], [fx, y0, z1], [fx, y1, z1]);
    fq(win, -1.25, 1.25, 2.15, 3.42); fq(dark, -0.7, 0.7, 3.47, 3.72); fq(blue, -1.5, 1.5, 1.5, 1.82);
    for (const sg of [1, -1]) fq(win, sg * 1.05 - 0.18, sg * 1.05 + 0.18, 1.05, 1.3);
    side(win, isF * h - (isF > 0 ? 1.9 : -0.5), isF * h - (isF > 0 ? 0.5 : -1.9), 2.15, 3.05);
  }
  for (const xb of [-h + 3, h - 3]) {   // 대차
    const v = (x, y, z) => [x, y, z], x0 = xb - 1.5, x1 = xb + 1.5, y0 = -1.15, y1 = 1.15, z0 = 0.2, z1 = 0.92;
    q(dark, v(x0, y0, z1), v(x1, y0, z1), v(x1, y0, z0), v(x0, y0, z0)); q(dark, v(x0, y1, z0), v(x1, y1, z0), v(x1, y1, z1), v(x0, y1, z1));
    q(dark, v(x0, y0, z0), v(x1, y0, z0), v(x1, y1, z0), v(x0, y1, z0));
  }
  const mk = A => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(A.flat()), 3)); g.computeVertexNormals(); return g; };
  return { body: mk(body), win: mk(win), blue: mk(blue), dark: mk(dark) };
}
if (METRO) { TMAT.body.color.copy(srgb(0.84, 0.86, 0.88)); TMAT.body.metalness = 0.45; TMAT.body.roughness = 0.32; TMAT.blue.color.copy(srgb(0.42, 0.48, 0.07)); }
const CARS = METRO ? Array(meta.veh.def.cars || 8).fill(19.5) : [22, 18.7, 18.7, 18.7, 18.7, 18.7, 18.7, 22], GAP = METRO ? 0.6 : 0.9;
const TRAIN_LEN = CARS.reduce((a, b) => a + b, 0) + GAP * (CARS.length - 1);
const train = new THREE.Group(); scene.add(train);
const carObjs = CARS.map((Lc, i) => {
  const g = METRO ? metroGeoms(Lc, i === 0, i === CARS.length - 1) : carGeoms(Lc, i === 0, i === CARS.length - 1), o = new THREE.Group();
  for (const k of ["body", "win", "blue", "dark"]) { const m = new THREE.Mesh(g[k], TMAT[k]); m.castShadow = k === "body"; m.receiveShadow = true; o.add(m); }
  o.matrixAutoUpdate = false; train.add(o);
  return { o, Lc };
});
function trackPt(s) {   // 궤도 시작에서 s m 지점 (범위 밖은 끝 방향으로 늘림). 복선이면 열차가 달리는 진행 방향 왼쪽 선로 중심
  const i = clamp(Math.floor(s), 0, NT - 2), f = s - i, a = P(i), b = P(i + 1);
  const p = a.clone().lerp(b, f);
  if (meta.double) { const t = b.sub(a); t.y = 0; t.normalize(); p.x += t.z * HW(i); p.z += -t.x * HW(i); }   // 왼쪽 = (t.z, 0, −t.x)
  return p;
}
const _f = new THREE.Vector3(), _l = new THREE.Vector3(), _u = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), _M = new THREE.Matrix4();
function placeTrain() {
  let s = S.trainS;
  for (const c of carObjs) {
    const sf = s, sb = s - c.Lc, a = trackPt(sf), b = trackPt(sb);
    _f.subVectors(a, b).normalize(); _l.crossVectors(UP, _f).normalize(); _u.crossVectors(_f, _l);
    const mid = a.add(b).multiplyScalar(0.5); mid.y += RAIL_TOP;
    _M.makeBasis(_f, _l, _u).setPosition(mid);
    c.o.matrix.copy(_M); c.o.matrixWorldNeedsUpdate = true;
    s -= c.Lc + GAP;
  }
}
const trainHead = () => { const p = trackPt(S.trainS); p.y += 3; return p; };

// ───────────────────────── 해 위치 (위도·경도, 계절 대표일, 한국 표준시)
const [LON, LAT] = meta.lonlat, AX = meta.axis, AC = [-AX[1], AX[0]];
function sunDir(day, minute) {
  const decl = 23.44 * Math.sin(2 * Math.PI * (284 + day) / 365) * D2R;
  const B = 2 * Math.PI * (day - 81) / 364, eot = 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B);
  const solar = minute / 60 + (4 * (LON - 135) + eot) / 60, H = 15 * (solar - 12) * D2R, phi = LAT * D2R;
  const el = Math.asin(Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(decl) * Math.cos(phi)) + Math.PI;
  const e = Math.sin(az) * Math.cos(el), n = Math.cos(az) * Math.cos(el);
  return { el: el / D2R, v: new THREE.Vector3(AC[0] * e + AC[1] * n, Math.sin(el), AX[0] * e + AX[1] * n).normalize() };
}
const C_DAY = srgb(0.91, 0.90, 0.87), C_DUSK = srgb(0.84, 0.74, 0.66), C_NIGHT = srgb(0.08, 0.10, 0.15);
// 그림자 범위: 6.8 km 상자 전체를 한 장에 담으면 흐려지므로, 보는 곳 둘레만 (가까이 볼수록 좁고 선명하게)
function fitShadow(force) {
  if (!S.sunV) return;
  const tg = controls.target, dist = camera.position.distanceTo(tg), r = Math.min(3600, Math.max(250, dist * 1.3));
  if (!force && S._sh && S._sh.r === r && S._sh.t.distanceTo(tg) < r * 0.15) return;
  S._sh = { r, t: tg.clone() };
  const c = sun.shadow.camera; c.left = c.bottom = -r; c.right = c.top = r; c.updateProjectionMatrix();
  sun.target.position.set(tg.x, (base + 150) / 2, tg.z);
  sun.position.copy(sun.target.position).addScaledVector(S.sunV, 4000);
}
function applyLight() {
  const se = SEASONS[S.season], sd = sunDir(se.day, S.minute), day = smooth(-5, 10, sd.el), dusk = smooth(-6, 2, sd.el) * (1 - smooth(4, 16, sd.el));
  S.sunV = (sd.v.y > 0 ? sd.v : new THREE.Vector3(0, 1, 0)).clone(); fitShadow(true);
  sun.intensity = 3.2 * smooth(-1, 8, sd.el);
  sun.color.setRGB(1, 0.78 + 0.22 * smooth(2, 25, sd.el), 0.6 + 0.4 * smooth(2, 30, sd.el));
  hemi.intensity = 0.18 + 0.85 * day;
  hemi.color.copy(srgb(0.36, 0.42, 0.58)).lerp(srgb(0.87, 0.91, 0.95), day);
  moon.intensity = 0.55 * (1 - day);
  const bg = C_NIGHT.clone().lerp(C_DAY, day).lerp(C_DUSK, dusk * 0.6);
  scene.background = bg;
  ATM.light(m => sunDir(se.day, m), sd, day, dusk, bg, S.season, S.minute);
  if (WATER_U) WATER_U.set(S.season, day, dusk);
  document.body.classList.toggle("night", day < 0.35);
  TMAT.win.emissiveIntensity = day < 0.5 ? 1.4 * (1 - day * 2) : 0;
  BU.uNight.value = 1 - smooth(0.15, 0.6, day);
  U.uTint.value.set(...se.tint); U.uSat.value = se.sat; U.uSnow.value = se.snow;
  U.uPad.value.set(...LU_C.pad[S.season]); U.uFld.value.set(...LU_C.fld[S.season]);
  if (S.orig) { U.uPad.value.w = 0; U.uFld.value.w = 0; }
  if (LAND) LAND.season(S.season);
  if (CARS3D) CARS3D.night(clamp(1 - day / 0.35, 0, 1));
  const hh = Math.floor(S.minute / 60), mm = S.minute % 60;
  $("clock").textContent = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  $("tslider").value = S.minute;
}

// ───────────────────────── 이름 표시
const LABELS = [];
for (const z of meta.zones) {
  const inBox = s => s >= meta.sta0 && s <= meta.sta1;
  const iAt = s => clamp(Math.round(s - meta.sta0), 0, NT - 1);
  if (z.kind === "B") { const s = (z.s0 + z.s1) / 2, i = iAt(s); LABELS.push({ t: z.name, sub: `L=${fmt(z.s1 - z.s0, 0)} m`, p: new THREE.Vector3(TRK.u[i], TRK.y[i] + 14, TRK.v[i]), kind: "B", z, s }); }
  if (z.kind === "S" && inBox((z.s0 + z.s1) / 2)) { const s = (z.s0 + z.s1) / 2, i = iAt(s), gi = clamp(Math.round((TRK.v[i] + hv) / step), 0, nv - 1), gj = clamp(Math.round((TRK.u[i] + half) / step), 0, nu - 1);
    LABELS.push({ t: z.name, sub: `${staTxt(z.s0)} · L=${fmt(z.s1 - z.s0, 0)} m`, p: new THREE.Vector3(TRK.u[i], Math.max(TRK.y[i] + 14, hNow[gi * nu + gj] + 12), TRK.v[i]), kind: "B", z, s }); }
  if (z.kind === "T") for (const [s, w] of [[z.s0, "시점"], [z.s1, "종점"]]) if (inBox(s) && isPortal(iAt(s))) { const i = iAt(s); LABELS.push({ t: `${z.name} ${w}`, sub: staTxt(s), p: new THREE.Vector3(TRK.u[i], TRK.y[i] + 22, TRK.v[i]), kind: w, z, s }); }
}
for (const l of LABELS) { l.el = document.createElement("div"); l.el.className = "lab"; l.el.innerHTML = `${l.t}<span class="num">${l.sub}</span>`; $("labels").appendChild(l.el); }
const _v = new THREE.Vector3();
function drawLabels() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  for (const l of LABELS) {
    _v.copy(l.p).project(camera);
    const ok = S.label && !(SIM && SIM.cam === "cab") && _v.z < 1 && Math.abs(_v.x) < 1.05 && Math.abs(_v.y) < 1.05 && camera.position.distanceTo(l.p) < 4500;
    l.el.style.display = ok ? "" : "none";
    if (ok) { l.el.style.left = `${(_v.x + 1) / 2 * w}px`; l.el.style.top = `${(1 - _v.y) / 2 * h}px`; }
  }
}

// ───────────────────────── 시점
const midY = (base + Math.max(...TRK.y)) / 2;
const ZK = Math.max(1, meta.L / 2150);   // 상자 길이에 맞춰 전경 거리
const VIEWS = [{ t: "전경", tg: [0, midY, 0], off: [1900 * ZK, 1750 * ZK, 1650 * ZK] }];
// 위치 시점은 모두 같은 쪽(선로 진행 방향 왼쪽 뒤)에서 봄 → 버튼을 차례로 눌러도 카메라가 좌우·앞뒤로 뒤집히지 않고 한 방향으로 감
//  (전에는 뷰마다 땅이 낮은 쪽을 골라 좌우가 바뀌고, 터널 종점은 반대편에서 봐서 왔다 갔다 했음)
{
  const hv = meta.L / 2, gAt = (u, v) => { const j = clamp(Math.round((u + meta.half) / meta.step), 0, meta.nu - 1), i = clamp(Math.round((v + hv) / meta.step), 0, meta.nv - 1); return Math.max(hNow[i * meta.nu + j], hPlan[i * meta.nu + j]); };
  for (const l of LABELS) {
    const i = clamp(Math.round(l.s - meta.sta0), 0, NT - 1), y = TRK.y[i], v = TRK.v[i], u = TRK.u[i];
    const a = clamp(i - 40, 0, NT - 1), b = clamp(i + 40, 0, NT - 1);
    const f = new THREE.Vector3(TRK.u[b] - TRK.u[a], 0, TRK.v[b] - TRK.v[a]).normalize(), sd = new THREE.Vector3(f.z, 0, -f.x);   // sd: 진행 방향 왼쪽 (three.js에서 +z를 볼 때 +x가 왼쪽)
    const B = l.kind === "B" ? 70 : l.kind === "시점" ? 120 : 20, R = l.kind === "B" ? 170 : l.kind === "시점" ? 70 : 120;   // 뒤로 B m, 옆으로 R m
    const tg = [u, y + (l.kind === "B" ? -10 : 4), v], off = f.clone().multiplyScalar(-B).addScaledVector(sd, R);
    // 산·나무 속에 들지 않게: 카메라 자리와 선로 사이 땅(나무 포함)보다 45 m 위
    const UG = l.z && l.z.kind === "S";   // 땅속 정거장·환기구·작업구: 지표 위 높이에서 비스듬히 내려다봄 (지하 보기와 함께)
    if (UG) { off.copy(f.clone().multiplyScalar(-150).addScaledVector(sd, 230)); tg[1] = y + 6; }
    let g = -1e9; for (let k = 0.3; k <= 1.001; k += 0.35) g = Math.max(g, gAt(tg[0] + off.x * k, tg[2] + off.z * k));
    off.y = Math.max(l.kind === "B" ? 45 : 40, g + (UG ? 130 : 45) - tg[1]);
    VIEWS.push({ t: l.kind === "B" ? l.z.name : l.t, tg, off: [off.x, off.y, off.z] });
  }
}
VIEWS.sort((a, b) => (a.t === "전경" ? -1e9 : a.tg[2]) - (b.t === "전경" ? -1e9 : b.tg[2]));
VIEWS.push({ t: "위에서", tg: [0, midY, 0], off: [-40, 2700, 0] });
VIEWS.push({ t: "열차 따라가기", follow: true });
let tween = null;
function goView(vw) {
  if (SIM) simEnd();   // 시뮬 중 위치 버튼을 누르면 시뮬을 끝내고 그 자리로
  for (const b of $("views").children) b.classList.toggle("on", b.textContent === vw.t);
  if (vw.follow) {
    S.follow = true; S.run = true; $("tr-run").classList.add("on");
    if (S.trainS > NT - 50 || S.trainS < 0) S.trainS = 60;
    const h = trainHead(), back = trackPt(Math.max(0, S.trainS - 60));
    const dir = h.clone().sub(back).setY(0).normalize();
    const to = h.clone().addScaledVector(dir, -70).add(new THREE.Vector3(-dir.z * 35, 28, dir.x * 35));
    tween = { t0: performance.now(), d: 900, p0: camera.position.clone(), q0: controls.target.clone(), p1: to, q1: h, follow: true };
    return;
  }
  S.follow = false;
  const tg = new THREE.Vector3(...vw.tg), p1 = tg.clone().add(new THREE.Vector3(...vw.off));
  tween = { t0: performance.now(), d: 1100, p0: camera.position.clone(), q0: controls.target.clone(), p1, q1: tg };
}
for (const vw of VIEWS) { const b = document.createElement("button"); b.textContent = vw.t; b.onclick = () => goView(vw); $("views").appendChild(b); }

// ───────────────────────── 켜기·끄기
function setPlan(on) {
  if (!on && SIM) simEnd();   // 완공 모습을 끄면 열차가 없으니 시뮬도 끝냄
  S.plan = on; $("t-plan").classList.toggle("on", on);
  const h = on ? hPlan : hNow, pos = tGeo.attributes.position.array;
  for (let k = 0; k < nu * nv; k++) pos[k * 3 + 1] = h[k];
  tGeo.attributes.position.needsUpdate = true;
  tGeo.setIndex(new THREE.BufferAttribute(terrainIndex(h), 1));
  tGeo.attributes.normal.array.set(on ? NRM.plan : NRM.now); tGeo.attributes.normal.needsUpdate = true;
  for (const m of structMeshes) m.visible = on;
  trackGrp.visible = on; train.visible = on;
  if (CUTFILL) CUTFILL.mesh.visible = on && !S.under;
  buildWalls(h); layoutTrees();
  if (CUT) CUT.refresh();   // 자른 면 흙 높이도 바뀐 지형으로
}
function setUnder(on) {
  S.under = on; $("t-under").classList.toggle("on", on);
  if (CUTFILL) CUTFILL.mesh.visible = S.plan && !on;
  tMat.transparent = on; tMat.opacity = on ? 0.32 : 1; tMat.depthWrite = !on; tMat.needsUpdate = true;
  wallMat.transparent = on; wallMat.opacity = on ? 0.35 : 1; wallMat.depthWrite = !on; wallMat.needsUpdate = true;
  // 지하 보기 중에는 나무를 숨기고 라이닝을 밝은 색으로 (나무가 지형 위를 덮어 라이닝이 안 보였음)
  for (const m of TREES.meshes) m.visible = S.tree && !on;
  if (roadMesh) roadMesh.visible = !on;
  if (vwMesh) for (const mm of vwMesh.material) { mm.transparent = on; mm.opacity = on ? 0.22 : 1; mm.depthWrite = !on; mm.needsUpdate = true; }
  if (bldgMesh) { const bm = bldgMesh.material; bm.transparent = on; bm.opacity = on ? 0.22 : 1; bm.depthWrite = !on; bm.needsUpdate = true; }
  for (const m of structMeshes) if (m.userData.kind === "터널") { m.material.emissive.copy(on ? srgb(0.35, 0.30, 0.18) : srgb(0, 0, 0)); m.renderOrder = on ? 2 : 0;
    m.material.transparent = on; m.material.opacity = on ? 0.45 : 1; m.material.depthWrite = !on; m.material.needsUpdate = true; }
}
function setSeason(i) { S.season = i; for (const b of document.querySelectorAll("#time [data-s]")) b.classList.toggle("on", +b.dataset.s === i); applyLight(); layoutTrees(); }
$("t-plan").onclick = () => setPlan(!S.plan);
$("t-under").onclick = () => { if (SIM) SIM.under0 = !S.under; setUnder(!S.under); };   // 시뮬 중에 누르면 끝난 뒤에도 그 상태
$("t-tree").onclick = () => { S.tree = !S.tree; $("t-tree").classList.toggle("on", S.tree); for (const m of TREES.meshes) m.visible = S.tree && !S.under; };
$("t-label").onclick = () => { S.label = !S.label; $("t-label").classList.toggle("on", S.label); };
// 원지형 보기 (이전 버전): 지도 사진 그대로. 노면 사진은 차 지우기 전 원본, 이번에 넣은 3D 차·하우스·담장·논두렁·논밭 계절 색은 끔
// 차 켜기·끄기 (3D 차가 있는 현장만). 끄는 동안에도 차는 계속 달려서 다시 켜면 그 자리
if (CARS3D && $("t-car")) {
  S.car = true; $("t-car").hidden = false;
  $("t-car").onclick = () => { S.car = !S.car; $("t-car").classList.toggle("on", S.car); CARS3D.grp.visible = S.car && !S.orig; };
}
if (LAND || CARS3D) {
  $("t-orig").hidden = false;
  $("t-orig").onclick = () => {
    S.orig = !S.orig; $("t-orig").classList.toggle("on", S.orig);
    if (LAND) LAND.grp.visible = !S.orig;
    if (CARS3D) CARS3D.grp.visible = S.car !== false && !S.orig;
    if (roadMesh && Array.isArray(roadMesh.material)) for (const mm of roadMesh.material) mm.userData.swap && mm.userData.swap(S.orig);
    applyLight();
  };
}
for (const b of document.querySelectorAll("#time [data-s]")) b.onclick = () => setSeason(+b.dataset.s);
$("tslider").oninput = e => { S.minute = +e.target.value; applyLight(); };
const togglePlay = () => { S.play = !S.play; $("t-play").classList.toggle("on", S.play); $("t-play").textContent = S.play ? "멈춤" : "재생"; };
$("t-play").onclick = togglePlay;
const toggleRun = () => { if (SIM) { $("sim-pause").click(); return; } S.run = !S.run; $("tr-run").classList.toggle("on", S.run); };
$("tr-run").onclick = toggleRun;
$("tr-spd").onclick = () => { S.spd = S.spd === 1 ? 2 : S.spd === 2 ? 4 : 1; $("tr-spd").textContent = `${S.spd}×`; };
$("compass").onclick = () => {   // 북쪽이 화면 위로 오게 카메라를 돌림
  const off = camera.position.clone().sub(controls.target), r = Math.hypot(off.x, off.z), nb = new THREE.Vector3(meta.north[0], 0, meta.north[1]).normalize();
  const to = controls.target.clone().add(new THREE.Vector3(-nb.x * r, off.y, -nb.z * r));
  tween = { t0: performance.now(), d: 800, p0: camera.position.clone(), q0: controls.target.clone(), p1: to, q1: controls.target.clone() };
};
addEventListener("keydown", e => {
  if (e.target.tagName === "INPUT") return;
  if (e.code === "Space") { e.preventDefault(); if (SIM) $("sim-pause").click(); else toggleRun(); }
  else if (e.key === "Escape" && SIM) { simEnd(); }
  else if (e.key === "t" || e.key === "T") togglePlay();
  else if (e.key === "Escape") { S.follow = false; for (const b of $("views").children) b.classList.remove("on"); }
});
canvas.addEventListener("pointerdown", e => { if (e.button === 2) S.follow = false; });

// 화면 저장
$("b-snap").onclick = () => {
  renderer.render(scene, camera);
  canvas.toBlob(b => { const a = document.createElement("a"); a.href = URL.createObjectURL(b); const d = new Date();
    a.download = `구간모형_${SITE}_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}_${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }, "image/png");
};

// 누르면 위치·부재 정보, 두 번 누르면 그 지점으로
const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
let down = null;
canvas.addEventListener("pointerdown", e => { down = [e.clientX, e.clientY]; });
function pick(e) {
  const r = canvas.getBoundingClientRect();
  mouse.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const objs = [...(S.plan ? structMeshes.filter(m => S.under || m.userData.kind !== "터널") : []), ...(S.under ? [] : [terrain, ...(bldgMesh ? [bldgMesh] : []), ...(roadMesh ? [roadMesh] : []), ...(vwMesh ? [vwMesh] : []), ...(LAND ? LAND.grp.children : []), ...(CARS3D ? CARS3D.grp.children : [])])];
  const hs = ray.intersectObjects(objs.filter(o => { for (let q = o; q; q = q.parent) if (!q.visible) return false; return true; }), false);   // 레이어로 끈 것은 누르지 않음
  return CUT && CUT.on ? hs.find(h => CUT.plane.distanceToPoint(h.point) >= -0.05) : hs[0];   // 잘려 나간 쪽은 누르지 않음
}
canvas.addEventListener("click", e => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
  const hit = pick(e), tip = $("tip");
  if (!hit) { tip.style.display = "none"; return; }
  const p = hit.point, sta = staAt(p.z), i = clamp(Math.round(sta - meta.sta0), 0, NT - 1), off = p.x - TRK.u[i];
  const side = Math.abs(off) < 0.5 ? "선로 중심" : `중심에서 ${off > 0 ? "오른쪽" : "왼쪽"} ${fmt(Math.abs(off), 1)} m`;
  const el = p.y + meta.Y0;
  let h = "";
  if (hit.object === terrain) h = `<b>${S.plan && !meta.planSame ? "계획 지형" : meta.groundTxt ? meta.groundTxt : meta.planSame ? "지형 (SRTM 30 m)" : "드론 점군 지형"}</b><br>EL ${fmt(el, 2)} m`;
  else if (hit.object === vwMesh) { const sg = vwMesh.userData.segs.find(q => hit.face.a >= q.v0 && hit.face.a < q.v0 + q.nv); h = `<b>${sg ? sg.k : "건물"}</b> <span style="color:#5f5a52">브이월드 3D 모델</span><br>EL ${fmt(hit.point.y + meta.Y0, 1)} m`; }
  else if (hit.object === roadMesh) { const r = ROADS[roadMesh.userData.fr[hit.faceIndex]]; h = `<b>${r.nm || "도로"}</b> <span style="color:#5f5a52">${meta.roadimg ? "수치지도 · 정사영상 2024" : "OSM"}</span><br>차도 폭 약 ${fmt(r.w, 1)} m · ${r.ln}차로${r.ow ? " · 일방" : ""}${r.sw ? ` · 보도 ${fmt(r.sw, 1)} m` : ""}`; }
  else if (hit.object.userData.kind === "하우스") h = `<b>비닐하우스</b> <span style="color:#5f5a52">정사영상 2024에서 찾음 · 동 폭·길이 추정</span><br>바닥 EL ${fmt(el, 1)} m`;
  else if (hit.object.userData.kind === "담장") h = `<b>담장</b> <span style="color:#5f5a52">수치지도 2024 · 높이 1.6 m 가정</span>`;
  else if (hit.object.userData.kind === "논") h = `<b>논두렁</b> <span style="color:#5f5a52">수치지도 2024 경지 경계</span>`;
  else if (hit.object.userData.kind === "차") h = `<b>차</b> <span style="color:#5f5a52">정사영상 2024 노면에서 찾은 자리 · 단순 모형</span>`;
  else if (hit.object === bldgMesh) { const b = BLDG[bldgMesh.userData.fb[hit.faceIndex]]; h = `<b>${b.n || "건물"}</b> <span style="color:#5f5a52">${b.u || ""}</span><br>높이 ${fmt(b.h, 1)} m${b.f ? ` · 지상 ${b.f}층` : ""}<br>지붕 EL ${fmt(b.b + 0.3 + b.h + meta.Y0, 1)} m`; }
  else h = `<b>${hit.object.userData.name}</b> <span style="color:#5f5a52">${KIND_TXT[hit.object.userData.kind] || hit.object.userData.kind || ""}</span><br>EL ${fmt(el, 2)} m (BIM 가표고 −100 m 적용)`;
  h += `<br><span class="num">${staTxt(sta)} 부근 · ${side}</span><br>F.L ${fmt(TRK.y[i] + meta.Y0, 2)} m (실제 EL)`;
  tip.innerHTML = h; tip.style.display = "block";
  tip.style.left = `${Math.min(e.clientX + 14, innerWidth - 310)}px`; tip.style.top = `${Math.min(e.clientY + 14, innerHeight - 110)}px`;
});
canvas.addEventListener("dblclick", e => {
  const hit = pick(e); if (!hit) return;
  S.follow = false;
  const off = camera.position.clone().sub(controls.target), d = Math.max(60, off.length() * 0.4);
  tween = { t0: performance.now(), d: 900, p0: camera.position.clone(), q0: controls.target.clone(), p1: hit.point.clone().add(off.normalize().multiplyScalar(d)), q1: hit.point.clone() };
});

// ───────────────────────── 단면 자르기: 면 고르기(횡단·종단·수평·누른 면) → 자르기 → 막대·손잡이·[ ] 키로 옮기기
//   자른 면의 흙은 지형 높이로 채워 그림(횡단·종단·수평). 구조물·건물은 속이 빈 채로 잘림. 흙 색은 표현용이며 지층 조사 결과가 아님
var CUT = null;
CUT = (() => {
  const st = { on: false, mode: "횡단", n0: new THREE.Vector3(0, 0, 1), d: 0, flip: false, picking: false, lo: -hv, hi: hv, poly: [] };
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const ACC = srgb(0.48, 0.23, 0.18);
  const capMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide, emissive: srgb(0.16, 0.13, 0.10), polygonOffset: true, polygonOffsetFactor: -1 });
  const cap = new THREE.Mesh(new THREE.BufferGeometry(), capMat); cap.visible = false; cap.receiveShadow = true; scene.add(cap);
  const fillMat = new THREE.MeshBasicMaterial({ color: ACC, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false });
  const lineMat = new THREE.LineBasicMaterial({ color: ACC });
  fillMat.userData.noAtm = lineMat.userData.noAtm = true;
  const fill = new THREE.Mesh(new THREE.BufferGeometry(), fillMat); fill.renderOrder = 6; fill.visible = false; scene.add(fill);
  const outline = new THREE.LineLoop(new THREE.BufferGeometry(), lineMat); outline.renderOrder = 6; outline.visible = false; scene.add(outline);
  const hMat = new THREE.MeshBasicMaterial({ color: ACC, depthTest: false }); hMat.userData.noAtm = true;
  const handle = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), hMat); handle.renderOrder = 7; handle.visible = false; scene.add(handle);
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.6, 16), hMat); arrow.renderOrder = 7; handle.add(arrow);

  // 화면 요소 (index.html을 고치지 않고 여기서 만듦: 현장별 게시본 index가 달라도 같이 들어감)
  const css = document.createElement("style");
  css.textContent = `#cut { left: calc(12px + var(--togw, 96px) + 8px); top: var(--togtop, 78px); padding: 6px; width: 236px; display: flex; flex-direction: column; gap: 5px; }
  #cut[hidden] { display: none; } #cut .row { display: flex; gap: 2px; flex-wrap: wrap; align-items: center; } #cut input { width: 100%; accent-color: var(--acc); }
  #cut .val { flex: 1; font-weight: 600; } #cut .hint { color: var(--sub); font-size: 11.5px; line-height: 1.4; }`;
  document.head.appendChild(css);
  const btn = document.createElement("button"); btn.id = "t-cut"; btn.textContent = "단면 자르기"; btn.title = "면을 골라 모형을 자르고 속을 봅니다";
  $("tog").appendChild(btn);
  const box = document.createElement("div"); box.id = "cut"; box.className = "pn"; box.hidden = true;
  box.innerHTML = `<div class="row"><button data-m="횡단" class="on" title="선로를 가로질러 자름 (상자 축에 직각)">횡단</button><button data-m="종단" title="선로 방향으로 세로로 자름">종단</button><button data-m="수평" title="높이(EL)로 수평으로 자름">수평</button><button data-m="면" title="누른 면과 같은 방향으로 자름">면 고르기</button></div>
  <input id="cut-r" type="range" min="0" max="2000" value="1000" aria-label="자른 면 옮기기">
  <div class="row"><span class="val num" id="cut-v"></span><button id="cut-flip" title="반대쪽을 남김">반대쪽</button></div>
  <div class="hint" id="cut-h"></div>`;
  document.body.appendChild(box);
  const HINT = "막대나 빨간 손잡이를 끌어 옮깁니다. [ ] 키 2 m씩, Shift는 10 m씩";

  const center = new THREE.Vector3(0, (base + Math.max(...TRK.y)) / 2, 0);
  const yTop = () => { let m = -1e9; const h = S.plan ? hPlan : hNow; for (let k = 0; k < h.length; k += 7) if (h[k] > m) m = h[k]; return Math.max(m, ...TRK.y) + 60; };
  const hAt = (u, v) => {   // 지금 보이는 지형 높이 (완공 모습이면 계획 지형)
    const h = S.plan ? hPlan : hNow, x = clamp((u + half) / step, 0, nu - 1.001), z = clamp((v + hv) / step, 0, nv - 1.001), j = Math.floor(x), i = Math.floor(z), fx = x - j, fz = z - i;
    return (h[i * nu + j] * (1 - fx) + h[i * nu + j + 1] * fx) * (1 - fz) + (h[(i + 1) * nu + j] * (1 - fx) + h[(i + 1) * nu + j + 1] * fx) * fz;
  };
  function boxPoly(n, d) {   // 상자(지형 위 60 m까지)와 면이 만나는 다각형
    const yt = yTop(), xs = [-half, half], ys = [base, yt], zs = [-hv, hv], P = [];
    const C8 = []; for (const x of xs) for (const y of ys) for (const z of zs) C8.push(new THREE.Vector3(x, y, z));
    const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
    for (const [a, b] of E) { const da = n.dot(C8[a]) - d, db = n.dot(C8[b]) - d; if ((da <= 0 && db >= 0) || (da >= 0 && db <= 0)) { if (Math.abs(da - db) < 1e-9) continue; P.push(C8[a].clone().lerp(C8[b], da / (da - db))); } }
    if (P.length < 3) return [];
    const c = P.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / P.length);
    const t1 = new THREE.Vector3().crossVectors(n, Math.abs(n.y) < 0.9 ? UP : new THREE.Vector3(1, 0, 0)).normalize(), t2 = new THREE.Vector3().crossVectors(n, t1);
    P.sort((a, b) => Math.atan2(b.clone().sub(c).dot(t2), b.clone().sub(c).dot(t1)) - Math.atan2(a.clone().sub(c).dot(t2), a.clone().sub(c).dot(t1)));
    return P;
  }
  function range() {   // 면을 옮길 수 있는 범위 (상자 모서리를 법선에 투영)
    const yt = yTop(); let lo = 1e9, hi = -1e9;
    for (const x of [-half, half]) for (const y of [base, yt]) for (const z of [-hv, hv]) { const s = st.n0.dot(new THREE.Vector3(x, y, z)); lo = Math.min(lo, s); hi = Math.max(hi, s); }
    st.lo = lo + 0.5; st.hi = hi - 0.5;
  }
  // 속이 빈 땅속 구조물(정거장·개착·환기구·작업구): 칸마다 구조물 바닥~지붕 높이. 자른 면에 흙을 채우지 않음
  const HOLLOW = /정거장|개착|환기구|작업구/, vLo = new Float32Array(nu * nv).fill(NaN), vHi = new Float32Array(nu * nv).fill(NaN);
  let nVoid = 0;
  for (const m of structMeshes) {
    if (!HOLLOW.test(m.userData.kind || "")) continue;
    const P = m.geometry.attributes.position.array, I = m.geometry.index.array;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3, ax = P[a], az = P[a + 2], bx = P[b], bz = P[b + 2], cx = P[c], cz = P[c + 2];
      const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(den) < 1e-6) continue;   // 세로 벽은 넘김
      const y0 = Math.min(P[a + 1], P[b + 1], P[c + 1]), y1 = Math.max(P[a + 1], P[b + 1], P[c + 1]);
      const j0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) + half) / step)), j1 = Math.min(nu - 1, Math.floor((Math.max(ax, bx, cx) + half) / step));
      const i0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) + hv) / step)), i1 = Math.min(nv - 1, Math.floor((Math.max(az, bz, cz) + hv) / step));
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const x = -half + j * step, z = -hv + i * step, l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / den, l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / den;
        if (l1 < -1e-4 || l2 < -1e-4 || l1 + l2 > 1.0001) continue;
        const k = i * nu + j; if (isNaN(vLo[k])) { vLo[k] = y0; vHi[k] = y1; nVoid++; } else { vLo[k] = Math.min(vLo[k], y0); vHi[k] = Math.max(vHi[k], y1); }
      }
    }
  }
  const voidAt = (u, v) => {   // 그 자리 빈 구간 [바닥, 지붕] (완공 모습일 때만)
    if (!nVoid || !S.plan) return null;
    const j = Math.round((u + half) / step), i = Math.round((v + hv) / step); if (j < 0 || i < 0 || j >= nu || i >= nv) return null;
    const k = i * nu + j; return isNaN(vLo[k]) ? null : [vLo[k], vHi[k]];
  };
  function soil(d) { const c0 = srgb(0.40, 0.31, 0.22), c1 = srgb(0.58, 0.49, 0.38), c2 = srgb(0.50, 0.47, 0.43), cc = new THREE.Color(); if (d < 3) cc.lerpColors(c0, c1, Math.max(0, d) / 3); else cc.lerpColors(c1, c2, smooth(3, 40, d)); return cc; }
  function buildCap() {
    const n = st.n0, P = [], Cc = [], off = (st.flip ? -1 : 1) * 0.03;
    const push = (x, y, z, dep) => { P.push(x + n.x * off, y + n.y * off, z + n.z * off); const c = soil(dep); Cc.push(c.r, c.g, c.b); };
    if (Math.abs(n.y) < 0.02) {   // 세로 면: 지형 높이 → 바닥
      const nh = new THREE.Vector3(n.x, 0, n.z).normalize(), t = new THREE.Vector3(-nh.z, 0, nh.x), p0 = nh.clone().multiplyScalar(st.d / Math.hypot(n.x, n.z));
      let t0 = 1e9, t1 = -1e9; for (const q of st.poly) { const s = q.clone().sub(p0).dot(t); t0 = Math.min(t0, s); t1 = Math.max(t1, s); }
      const K = Math.max(2, Math.ceil((t1 - t0) / step));
      for (let k = 0; k < K; k++) {
        const sa = t0 + (t1 - t0) * k / K, sb = t0 + (t1 - t0) * (k + 1) / K, a = p0.clone().addScaledVector(t, sa), b = p0.clone().addScaledVector(t, sb);
        const ha = hAt(a.x, a.z), hb = hAt(b.x, b.z);
        const band = (ta, tb, ba, bb) => {   // 위 ta·tb ~ 아래 ba·bb 를 깊이 방향 4칸으로 (흙 색이 깊이에 따라 바뀌게)
          if (ta - ba < 0.01 && tb - bb < 0.01) return;
          for (let r = 0; r < 4; r++) {
            const f0 = [0, 0.04, 0.25, 0.6][r], f1 = [0.04, 0.25, 0.6, 1][r];
            const a0 = ta - (ta - ba) * f0, a1 = ta - (ta - ba) * f1, b0 = tb - (tb - bb) * f0, b1 = tb - (tb - bb) * f1;
            push(a.x, a0, a.z, ha - a0); push(a.x, a1, a.z, ha - a1); push(b.x, b1, b.z, hb - b1);
            push(a.x, a0, a.z, ha - a0); push(b.x, b1, b.z, hb - b1); push(b.x, b0, b.z, hb - b0);
          }
        };
        const vd = voidAt((a.x + b.x) / 2, (a.z + b.z) / 2);
        if (!vd) band(ha, hb, base, base);
        else {   // 정거장 속은 비움: 지표~지붕 위, 바닥 아래~상자 바닥만 흙
          band(ha, hb, Math.min(ha, vd[1]), Math.min(hb, vd[1]));
          band(Math.min(ha, vd[0]), Math.min(hb, vd[0]), base, base);
        }
      }
    } else if (Math.abs(n.y) > 0.98) {   // 수평 면: 그 높이보다 땅이 높은 칸
      const y = st.d / n.y, h = S.plan ? hPlan : hNow, s2 = 2;
      for (let i = 0; i < nv - s2; i += s2) for (let j = 0; j < nu - s2; j += s2) {
        const hc = h[(i + 1) * nu + j + 1]; if (!(hc > y)) continue;
        const vd = voidAt(-half + (j + 1) * step, -hv + (i + 1) * step); if (vd && y > vd[0] && y < vd[1]) continue;   // 정거장 속은 비움
        const u0 = -half + j * step, u1 = u0 + s2 * step, v0 = -hv + i * step, v1 = v0 + s2 * step, dep = hc - y;
        push(u0, y, v0, dep); push(u1, y, v0, dep); push(u1, y, v1, dep); push(u0, y, v0, dep); push(u1, y, v1, dep); push(u0, y, v1, dep);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(Cc, 3)); g.computeVertexNormals();
    cap.geometry.dispose(); cap.geometry = g; cap.visible = st.on && P.length > 0;
  }
  function label() {
    const n = st.n0;
    if (st.mode === "횡단") return `${staTxt(staAt(st.d))} 부근 횡단`;
    if (st.mode === "종단") { const i = clamp(Math.round(staAt(st.vRef) - meta.sta0), 0, NT - 1), u = st.d - TRK.u[i]; return `선로 축에서 ${u >= 0 ? "오른쪽" : "왼쪽"} ${fmt(Math.abs(u), 0)} m 종단`; }
    if (st.mode === "수평") return `EL ${fmt(st.d / n.y + meta.Y0, 1)} m 수평`;
    return `고른 면에서 ${fmt(st.d - st.d0, 1)} m`;
  }
  function apply() {
    const n = st.flip ? st.n0.clone().negate() : st.n0.clone();
    plane.normal.copy(n); plane.constant = st.flip ? st.d : -st.d;
    renderer.clippingPlanes = st.on ? [plane] : [];
    st.poly = boxPoly(st.n0, st.d);
    const off = n.clone().multiplyScalar(0.06), pts = st.poly.map(p => p.clone().add(off));
    outline.geometry.dispose(); outline.geometry = new THREE.BufferGeometry().setFromPoints(pts);
    const fi = []; for (let k = 1; k < pts.length - 1; k++) fi.push(pts[0], pts[k], pts[k + 1]);
    fill.geometry.dispose(); fill.geometry = new THREE.BufferGeometry().setFromPoints(fi);
    const c = pts.length ? pts.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length) : center.clone();
    handle.position.copy(c); handle.quaternion.setFromUnitVectors(UP, n); arrow.position.set(0, 1.6, 0);
    outline.visible = fill.visible = handle.visible = st.on && pts.length > 0;
    buildCap();
    $("cut-v").textContent = label();
    $("cut-r").value = String(Math.round((st.d - st.lo) / Math.max(1e-6, st.hi - st.lo) * 2000));
  }
  function setMode(m, n0, p) {
    st.mode = m; st.picking = false;
    for (const b of box.querySelectorAll("[data-m]")) b.classList.toggle("on", b.dataset.m === m);
    st.n0.copy(n0).normalize();
    range();
    const ref = p || controls.target;
    st.d = clamp(st.n0.dot(ref), st.lo, st.hi); st.d0 = st.d; st.vRef = ref.z;
    st.flip = st.n0.dot(camera.position.clone().sub(ref)) > 0;   // 카메라 쪽을 잘라 내고 먼 쪽을 남김
    $("cut-h").textContent = HINT;
    apply();
  }
  function setOn(on) {
    st.on = on; btn.classList.toggle("on", on); box.hidden = !on;
    box.style.setProperty("--togw", `${$("tog").offsetWidth}px`);
    if (on) setMode(st.mode === "면" ? "횡단" : st.mode, st.mode === "종단" ? new THREE.Vector3(1, 0, 0) : st.mode === "수평" ? UP.clone() : new THREE.Vector3(0, 0, 1));
    else { renderer.clippingPlanes = []; cap.visible = outline.visible = fill.visible = handle.visible = false; st.picking = false; }
  }
  btn.onclick = () => setOn(!st.on);
  for (const b of box.querySelectorAll("[data-m]")) b.onclick = () => {
    const m = b.dataset.m;
    if (m === "면") { st.picking = true; for (const x of box.querySelectorAll("[data-m]")) x.classList.toggle("on", x === b); $("cut-h").textContent = "자를 면을 누르세요. 지형·구조물·건물 어느 면이든 됩니다"; return; }
    setMode(m, m === "횡단" ? new THREE.Vector3(0, 0, 1) : m === "종단" ? new THREE.Vector3(1, 0, 0) : UP.clone());
  };
  $("cut-r").oninput = e => { st.d = st.lo + (st.hi - st.lo) * (+e.target.value) / 2000; apply(); };
  $("cut-flip").onclick = () => { st.flip = !st.flip; apply(); };
  const nudge = dd => { st.d = clamp(st.d + dd, st.lo, st.hi); apply(); };
  addEventListener("keydown", e => {
    if (!st.on || e.target.tagName === "INPUT") return;
    const k = e.shiftKey ? 10 : 2, toward = st.flip ? 1 : -1;   // ] = 남긴 쪽으로 더 들어감
    if (e.key === "]" || e.key === "}") nudge(-toward * k); else if (e.key === "[" || e.key === "{") nudge(toward * k);
  });
  // 면 고르기: 누른 면의 방향으로 그 자리를 자름 (축 가까우면 축에 맞춤)
  canvas.addEventListener("click", e => {
    if (!st.on || !st.picking) return;
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
    const hit = pick(e); if (!hit || !hit.face) return;
    e.stopImmediatePropagation();
    const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
    for (const a of [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]) if (Math.abs(n.dot(a)) > 0.996) n.copy(a).multiplyScalar(Math.sign(n.dot(a)));
    setMode("면", n, hit.point);
  }, true);
  // 손잡이 끌기: 화면에서 법선 방향으로 끈 만큼 면을 옮김
  let drag = null;
  canvas.addEventListener("pointerdown", e => {
    if (!st.on || !handle.visible) return;
    const r = canvas.getBoundingClientRect();
    mouse.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(mouse, camera);
    if (!ray.intersectObjects([handle, arrow], false).length) return;
    const n = plane.normal, p0 = handle.position.clone(), a = p0.clone().project(camera), b = p0.clone().addScaledVector(n, 10).project(camera);
    const sx = (b.x - a.x) * r.width / 2, sy = -(b.y - a.y) * r.height / 2, l2 = sx * sx + sy * sy;
    if (l2 < 1) return;
    drag = { x: e.clientX, y: e.clientY, sx, sy, l2, d0: st.d, sg: st.flip ? -1 : 1 };
    controls.enabled = false; canvas.setPointerCapture(e.pointerId); e.stopImmediatePropagation();
  }, true);
  canvas.addEventListener("pointermove", e => {
    if (!drag) return;
    const k = ((e.clientX - drag.x) * drag.sx + (e.clientY - drag.y) * drag.sy) / drag.l2 * 10;   // 손잡이 방향(남긴 쪽 법선)으로 m
    st.d = clamp(drag.d0 + drag.sg * k, st.lo, st.hi); apply();
  });
  const endDrag = () => { if (drag) { drag = null; controls.enabled = true; } };
  canvas.addEventListener("pointerup", endDrag); canvas.addEventListener("pointercancel", endDrag);
  // 손잡이 크기: 카메라 거리의 1.2 %
  (function tick() { if (handle.visible) handle.scale.setScalar(Math.max(0.6, camera.position.distanceTo(handle.position) * 0.012)); requestAnimationFrame(tick); })();
  return { get on() { return st.on; }, plane, refresh: () => { if (st.on) apply(); } };
})();

// ───────────────────────── 토공 깎기·쌓기: 완공 지형과 현재 지형이 0.5 m 넘게 다른 칸을 색으로 (쌓기 황토색, 깎기 붉은 갈색)
//   지형 메시를 같이 쓰고 반투명으로 얹음. 레이어에서 끄면 바닥 영상(드론·위성)만 보임. meta.cutfill이 true인 현장만 처음부터 켬
const CUTFILL = (() => {
  if (meta.planSame) return null;
  const data = new Uint8Array(nu * nv * 4); let nF = 0, nC = 0;
  for (let i = 0; i < nv; i++) for (let j = 0; j < nu; j++) {
    const q = i * nu + j, d = hPlan[q] - hNow[q];
    if (!Number.isFinite(d) || Math.abs(d) < 0.5) continue;
    const r = (nv - 1 - i) * nu + j, c = d > 0 ? [222, 176, 58] : [196, 78, 46];   // uv v = 1 - i/(nv-1) → 텍스처 줄은 뒤집힘
    data.set([c[0], c[1], c[2], Math.round(Math.min(0.6, 0.32 + Math.abs(d) / 30) * 255)], r * 4);
    if (d > 0) nF++; else nC++;
  }
  if (!nF && !nC) return null;
  const tex = new THREE.DataTexture(data, nu, nv); tex.colorSpace = THREE.SRGBColorSpace; tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
  const mat = new THREE.MeshLambertMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const mesh = new THREE.Mesh(tGeo, mat); mesh.name = "토공 깎기·쌓기"; mesh.renderOrder = 2; mesh.visible = S.plan && !S.under;
  scene.add(mesh);
  return { mesh, fillM2: nF * step * step, cutM2: nC * step * step };
})();

// ───────────────────────── 바닥 영상 바꿔 보기: 드론 정사영상 ↔ 브이월드 위성영상 (meta.drone 이 있는 현장만)
const IMG = (() => {
  if (!meta.drone) return null;
  const b = document.createElement("button"); b.id = "t-img"; b.textContent = "브이월드 영상"; b.title = "바닥 영상을 드론 정사영상과 브이월드 위성영상 사이에서 바꿉니다";
  $("tog").appendChild(b);
  const st = { sat: false, drone: ortho, satTex: null };
  const [y, m, d] = meta.drone.date.split("-");
  const label = () => { const el = $("ttl-drone"); if (el) el.textContent = st.sat ? "브이월드 위성영상 (촬영일 미상)" : `드론 영상 ${y}.${m}.${d} 촬영`; };
  b.onclick = async () => {
    if (!st.sat && !st.satTex) {
      b.disabled = true; b.textContent = "불러오는 중";
      try {
        st.satTex = await new THREE.TextureLoader().loadAsync(BASE + "ortho_sat.jpg" + VQ);
        st.satTex.colorSpace = THREE.SRGBColorSpace; st.satTex.anisotropy = ortho.anisotropy;
      } catch (e) { b.disabled = false; b.textContent = "브이월드 영상"; b.title = "브이월드 영상 파일을 못 불러왔습니다"; return; }
      b.disabled = false;
    }
    st.sat = !st.sat;
    tMat.map = st.sat ? st.satTex : st.drone; tMat.needsUpdate = true;
    b.classList.toggle("on", st.sat); b.textContent = "브이월드 영상"; label();
  };
  return st;
})();

// ───────────────────────── 레이어: 구조물별·지형·건물·도로·물·선로를 켜고 끔
//   다른 기능(완공 모습·지하 보기·열차 운행)이 정한 보이기는 그대로 두고, 레이어를 끄면 그 위에서 한 번 더 숨김
const LAYER = (() => {
  const on = {}, rows = [];
  const hook = (o, key) => {   // o.visible 을 "기능이 정한 값 && 레이어 켬" 으로 바꿈
    if (!o) return; let v = o.visible;
    Object.defineProperty(o, "visible", { get: () => v && on[key] !== false, set: x => { v = x; }, configurable: true });
  };
  const add = (key, label, objs, sub) => { if (!objs.filter(Boolean).length) return; on[key] = true; for (const o of objs) hook(o, key); rows.push({ key, label, sub }); };
  const byName = new Map();
  for (const m of structMeshes) { const k = m.userData.name; if (!byName.has(k)) byName.set(k, []); byName.get(k).push(m); }
  for (const [k, ms] of byName) { const sub = KIND_TXT[ms[0].userData.kind] || ms[0].userData.kind || ""; add("s:" + k, k, ms, k.includes(sub) || k.includes(ms[0].userData.kind) ? "" : sub); }
  add("track", "선로·열차", [trackGrp, train], "");
  add("terrain", "지형", [terrain], "");
  if (CUTFILL) { add("cutfill", "토공 깎기·쌓기", [CUTFILL.mesh], ""); if (!meta.cutfill) on.cutfill = false; }
  add("water", "물", [water], "");
  add("bldg", "건물", [bldgMesh, vwMesh], "");
  add("road", "도로", [roadMesh], "");
  add("land", "비닐하우스·담장·논두렁", [LAND && LAND.grp], "");

  const css = document.createElement("style");
  css.textContent = `#lay { left: 12px; padding: 6px 8px; width: 236px; max-height: 46vh; overflow: auto; display: flex; flex-direction: column; gap: 2px; }
  #lay label { display: flex; align-items: center; gap: 6px; font-size: 12.5px; padding: 2px 0; cursor: pointer; word-break: keep-all; }
  #lay label small { color: var(--sub); font-size: 11px; margin-left: auto; white-space: nowrap; }
  #lay[hidden] { display: none; } #lay .row { display: flex; gap: 4px; margin-bottom: 3px; } #lay .row button { flex: 1; }`;
  document.head.appendChild(css);
  const btn = document.createElement("button"); btn.id = "t-lay"; btn.textContent = "레이어"; btn.title = "구조물·지형·건물 등을 하나씩 켜고 끕니다";
  $("tog").appendChild(btn);
  const box = document.createElement("div"); box.id = "lay"; box.className = "pn"; box.hidden = true;
  box.innerHTML = `<div class="row"><button data-a="1">모두 켜기</button><button data-a="0">모두 끄기</button></div>` +
    rows.map(r => `<label><input type="checkbox" data-k="${r.key}"${on[r.key] !== false ? " checked" : ""}>${r.label}${r.sub ? `<small>${r.sub}</small>` : ""}</label>`).join("");
  document.body.appendChild(box);
  const place = () => { const t = $("tog").getBoundingClientRect(); box.style.top = Math.round(t.bottom + 8) + "px"; };
  const set = (k, v) => { on[k] = v; const cb = box.querySelector(`input[data-k="${CSS.escape(k)}"]`); if (cb) cb.checked = v; };
  box.addEventListener("change", e => { const k = e.target.dataset.k; if (k) set(k, e.target.checked); });
  box.querySelectorAll("[data-a]").forEach(b => b.onclick = () => { for (const r of rows) set(r.key, b.dataset.a === "1"); });
  btn.onclick = () => { box.hidden = !box.hidden; btn.classList.toggle("on", !box.hidden); if (!box.hidden) place(); };
  addEventListener("resize", () => { if (!box.hidden) place(); });
  if (meta.layOpen) requestAnimationFrame(() => btn.onclick());   // 현장 기본: 레이어 목록을 연 채로 시작 (진접)
  return { on, rows };
})();

// 제작 기준
function infoHtml() {
  const z = meta.zones.map(z => `<tr><td>${{ T: "터널", B: "교량", E: "토공", S: /정거장/.test(z.name) ? "정거장" : /환기구/.test(z.name) ? "환기구" : /작업구/.test(z.name) ? "작업구" : "구조물" }[z.kind] || ""}</td><td>${z.name} <span class="num">${staTxt(z.s0)} ~ ${staTxt(z.s1)}</span></td></tr>`).join("");
  return `<h2>${meta.title} ${staTxt(meta.sta0)} ~ ${staTxt(meta.sta1)}</h2>
  <p>선로를 따라 길이 ${fmt(L, 0)} m, 폭 ${fmt(half * 2, 0)} m를 잘라 만든 모형입니다. ${meta.double ? `선로는 복선이며 ${VEHS}는 시점(${staTxt(meta.sta0)})에서 종점 쪽으로 진행 방향 왼쪽 선로를 달립니다.` : `선로는 단선이며 열차는 시점(${staTxt(meta.sta0)})에서 종점 쪽으로 달립니다.`}${meta.ground && meta.ground.cover ? ` 전 구간 땅속이며 선로 위 흙 두께는 ${fmt(meta.ground.cover[0], 0)} ~ ${fmt(meta.ground.cover[1], 0)} m입니다(SRTM 지형 기준).` : ""}</p>
  <table>${z}</table>
  <h3>자료</h3>
  <table>${meta.planSame ? `
    <tr><td>지형</td><td>${meta.src.ground}. EL ${fmt(meta.ground.min, 0)} ~ ${fmt(meta.ground.max, 0)} m</td></tr>
    <tr><td>영상</td><td>${meta.src.ortho}. 계절 색은 영상에 색을 입힌 것</td></tr>
    <tr><td>건물</td><td>${fmt(meta.bldg || 0, 0)}동. ${meta.src.bldg}. 바닥은 둘레 지형 가장 낮은 곳</td></tr>
    <tr><td>나무</td><td>${fmt(meta.trees, 0)}그루. ${meta.src.trees}</td></tr>
    ${meta.water ? `<tr><td>물</td><td>${meta.water.src}, ${fmt(meta.water.m2, 0)} m². 잔물결·하늘 비침은 그림 효과, 겨울은 물가부터 얼음. 실제 물길·수위와 다를 수 있음</td></tr>` : ""}
    <tr><td>안개·빛줄기</td><td>골짜기 바닥에서 약 30 m 안에 안개. 해 뜬 뒤 45분에 가장 짙고 2~3시간 뒤 걷힘(가을 가장 짙음). 빛줄기는 해 높이 2~30°에서만. 그림 효과이며 기상 자료가 아님</td></tr>
    ${meta.vw3d ? `<tr><td>3D 모델</td><td>${meta.src.vw3d}. 삼각형 ${fmt(meta.vw3d.tri, 0)}개, 사진 ${fmt(meta.vw3d.img, 0)}장. 모델이 없는 건물 ${fmt((meta.bldg || 0) - meta.vw3d.bldgVw, 0)}동은 건축물정보 바닥 모양으로 그림</td></tr>` : ""}
    ${meta.roads ? `<tr><td>도로</td><td>${fmt(meta.roads.km, 1)} km. ${meta.src.roads}</td></tr>` : ""}
    <tr><td>구조물</td><td>${meta.src.bim.join(", ")}. Revit 모델을 0.2~0.3 m 격자로 줄임. 가시설(흙막이·버팀보)은 공사 중 임시라 뺌</td></tr>
    <tr><td>터널 라이닝</td><td>${meta.lining.src}. 선형·계획고를 따라 3 m 간격으로 이어 그리고 바닥·통로를 붙임</td></tr>
    <tr><td>궤도</td><td>${meta.src.track}. ${meta.sec ? meta.sec.src : ""}</td></tr>
    <tr><td>높이</td><td>BIM은 가표고(실제 EL + 100 m) → 100 m 내려 궤도·지형(실제 EL)과 맞춤</td></tr>
    <tr><td>해</td><td>위도 ${fmt(LAT, 3)}°, 경도 ${fmt(LON, 3)}°, 계절 대표일(3/20·6/21·9/23·12/22), 한국 표준시</td></tr>
  </table>` : `
    <tr><td>지형</td><td>${meta.tool ? `${meta.src.ground}. EL ${fmt(meta.ground.min, 0)} ~ ${fmt(meta.ground.max, 0)} m` : `${meta.src.ground}, σ 2.4 m로 잔물결을 고름. 점군이 없는 칸 ${meta.ground.filledPct}%는 둘레 높이를 부드럽게 평균해 채움. 그 가운데 드론 촬영 범위 밖 ${meta.ground.nodataPct ?? 0}%(주로 시점부 양옆)는 흐린 색으로 칠했고 나무가 없음. EL ${fmt(meta.ground.min, 0)} ~ ${fmt(meta.ground.max, 0)} m`}</td></tr>
    <tr><td>도로</td><td>${meta.src.roads || "없음"}. 국도·지방도는 아스팔트색과 차선, 마을길은 콘크리트색, 농로는 흙색으로 칠함</td></tr>
    <tr><td>계획 지형</td><td>${meta.src.plan}. 현재 지형과 ${meta.tool ? "0.5" : "1"} m 넘게 다른 곳만 깎기·쌓기로 봄. 터널 구간 위 산은 현재 지형 그대로</td></tr>
    <tr><td>영상</td><td>${meta.src.ortho}. 계절 색은 영상에 색을 입힌 것</td></tr>
    ${meta.landuse ? `<tr><td>논·밭·하우스</td><td>논 ${fmt(meta.landuse.paddy, 0)}필지 · 밭 ${fmt(meta.landuse.field, 0)}필지 (계절마다 색 바꿈), 논두렁 ${fmt(meta.landuse.leveeKm, 1)} km, 담장 ${fmt(meta.landuse.wallKm, 1)} km, 비닐하우스 ${fmt(meta.landuse.gh, 0)}동 (${fmt(meta.landuse.ghM2, 0)} m²). ${meta.landuse.src}. 어두운 색 하우스 일부는 못 찾음</td></tr>` : ""}
    ${meta.cars ? `<tr><td>차</td><td>${fmt(CARS3D ? CARS3D.n : meta.cars.n, 0)}대 (달리는 차 ${fmt(CARS3D ? CARS3D.nMove : 0, 0)}대). ${meta.cars.src}. 차로는 노면 사진의 흰 차선을 40 m 구간마다 찾아 정하고(중앙선에서 몇 번째 차로인지로 이어 감), 차선을 못 찾은 도로는 차로 수·폭으로 정함. 사진에서 차로 위에 있던 차가 그 차로를 따라 달리고(큰길 50, 중로 40, 그 밖 30 km/h, 차마다 ±10 %), 앞차와 2 m 넘게 띄워 섬. 교차로 신호는 없어 가로지르는 차끼리 잠깐 겹칠 수 있음. 가장자리·골목 차는 주차로 세워 두고, 달리는 차로에 걸친 서 있는 차는 뺌. 밤에는 전조등·미등</td></tr>` : ""}
    <tr><td>나무</td><td>${fmt(meta.trees, 0)}그루. ${meta.src.trees}. 침엽·활엽은 높이와 수관폭 비율로 나눈 추정. 카메라에서 280 m 안(최대 5,000그루)은 가지·잎 다발로 자세히, 900 m 안은 잎 다발 수를 줄이고, 그 밖은 더 줄인 같은 모양. 겨울 활엽수는 잎 없는 가지. 완공 모습에서는 깎기·쌓기·구조물 자리 나무를 뺌</td></tr>
    <tr><td>구조물</td><td>${meta.src.bim.join(", ")}. Revit 모델을 0.2~0.25 m 격자로 줄임. 강연선·배수관 등 속 부재는 뺌</td></tr>
    <tr><td>터널 라이닝</td><td>${meta.lining ? meta.lining.src : ""}. 이 단면을 선형·계획고를 따라 3 m 간격으로 이어 그림 (BIM 라이닝을 줄이면 단면이 우글거려 쓰지 않음). 갱구부는 BIM. 갱구에서 지형이 이 단면 안에 들어오는 칸은 비워 터널 입구를 뚫음</td></tr>
    <tr><td>물</td><td>${meta.water ? meta.water.src + ", " + fmt(meta.water.m2, 0) + " m²" : "없음"}. 잔물결·하늘 비침은 그림 효과, 겨울은 물가부터 얼음. 실제 물길과 다를 수 있음</td></tr>
    <tr><td>안개·빛줄기</td><td>골짜기 바닥에서 약 30 m 안에 안개. 해 뜬 뒤 45분에 가장 짙고 2~3시간 뒤 걷힘(가을 가장 짙음). 빛줄기는 해 높이 2~30°에서만. 그림 효과이며 기상 자료가 아님</td></tr>
    <tr><td>궤도</td><td>${meta.src.track}. 표준횡단면도 단면(콘크리트 도상, 레일 ±753.5 mm, 레일 윗면 F.L + 784 mm)</td></tr>
    <tr><td>높이</td><td>BIM·계획고는 가표고(실제 EL + 100 m) → 모두 100 m 내려 ${meta.tool ? "궤도(실제 EL)" : "점군 지형(실제 EL)"}과 맞춤</td></tr>
    <tr><td>해</td><td>위도 ${fmt(LAT, 3)}°, 경도 ${fmt(LON, 3)}°, 계절 대표일(3/20·6/21·9/23·12/22), 한국 표준시</td></tr>
  </table>`}
  <h3>보기</h3>
  <ul>
    <li>완공 모습: 끄면 ${meta.planSame ? "지형·건물만" : meta.tool ? "공사 전 지형만" : "드론 점군 지형만"} 보입니다.</li>
    <li>지하 보기: 지형을 비춰 터널 라이닝과 열차를 봅니다.</li>${LAND || CARS3D ? `
    <li>원지형 보기: 이전 버전 화면. 지도 사진 그대로 보고(노면 사진 속 차 포함), 3D 차·비닐하우스·담장·논두렁·논밭 계절 색을 끕니다.</li>` : ""}
    <li>지형·부재를 누르면 EL·측점·선로 중심에서 떨어진 거리가 나옵니다.</li>
    <li>스페이스바 열차 운행, T 하루 재생, Esc 따라가기 끝.</li>
    <li>옆면 흙색은 깊이에 따라 칠한 표현이며 지층 조사 결과가 아닙니다.</li>
  </ul>
  <p class="warn">참고용 자료입니다. 설계도서·측량·현장 확인과 대조해 활용하세요. ${METRO ? meta.veh.name + " 형태" : "고속열차 형태"}의 단순 모형이며 실제 차량 치수·도색과 다를 수 있습니다.</p>
  <p style="color:#5f5a52;font-size:11px">자료 만든 날 ${meta.built} · ${meta.tool || (meta.planSame ? "tools/diorama_build_okj.py" : "tools/diorama_build.py")}</p>
  <p id="visit-n" class="num" style="color:#5f5a52;font-size:11px"></p>`;
}
$("info").innerHTML = infoHtml();

// 방문자 수: 깃허브 게시본(*.github.io)에서 연 것만 셈. 같은 브라우저는 하루 1번 (2026-12-18부터)
//   abacus.jasoncameron.dev (가입 없는 무료 숫자 세기, 오픈소스). 보내는 것은 현장 이름뿐이며 서비스 쪽에 접속 IP는 남음
//   숫자 보기: https://abacus.jasoncameron.dev/get/dnwn321-diorama/v-<현장id>  (6개월 넘게 아무도 안 열면 숫자가 지워짐)
(() => {
  const API = "https://abacus.jasoncameron.dev", NS = "dnwn321-diorama", KEY = "v-" + SITE.replace(/[^A-Za-z0-9_.-]/g, "_");
  const live = /\.github\.io$/.test(location.hostname), today = new Date().toLocaleDateString("sv"), lk = "dio-visit-" + SITE;
  if (!live) return;   // 이 PC·배포판에서 연 것은 세지도 묻지도 않음
  let hit = true; try { hit = localStorage.getItem(lk) !== today; } catch (e) { }
  fetch(`${API}/${hit ? "hit" : "get"}/${NS}/${KEY}`).then(r => r.json()).then(j => {
    if (typeof j.value !== "number") return;
    if (hit) try { localStorage.setItem(lk, today); } catch (e) { }
    const el = $("visit-n"); if (el) el.textContent = `방문 ${fmt(j.value, 0)}회 (2026-12-18부터, 같은 브라우저는 하루 1번만 셈)`;
  }).catch(() => { });
})();
$("b-info").onclick = () => { const o = $("info").style.display === "block"; $("info").style.display = o ? "none" : "block"; $("b-info").classList.toggle("on", !o); };

// ───────────────────────── 크기·눈금·나침반
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener("resize", resize); resize();
function drawScale() {
  const d = camera.position.distanceTo(controls.target), mpp = 2 * d * Math.tan(camera.fov * D2R / 2) / canvas.clientHeight;
  const nice = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find(n => n / mpp >= 60) || 1000;
  $("scale-t").textContent = nice >= 1000 ? `${nice / 1000} km` : `${nice} m`;
  $("scale-i").style.width = `${Math.round(nice / mpp)}px`;
  const nb = new THREE.Vector3(meta.north[0], 0, meta.north[1]).normalize(), a = controls.target.clone(), b = a.clone().addScaledVector(nb, 50);
  a.project(camera); b.project(camera);
  const ang = Math.atan2(b.x - a.x, (b.y - a.y) * (canvas.clientHeight / canvas.clientWidth));
  $("needle").setAttribute("transform", `rotate(${ang / D2R})`);
}

// ───────────────────────── 주행 시뮬레이션 (시공플랫폼 drive3d.js와 같은 방식)
//  시점: 추적(옆 뒤) · 항공(위) · 운전실(앞을 봄). 구조물 앞 45 m에서 서서 이름·측점·연장 자막과 음성, 6 s 뒤 다시 출발
//  가속 2.5 m/s², 감속 2.2 m/s² (정차 지점까지 남은 거리로 속도 제한)
const SIM_CAM = { chase: "추적", air: "항공", cab: "운전실" };
const staSay = s => { const v = Math.round(s), km = Math.floor(v / 1000), m = v - km * 1000; return m ? `${km}킬로 ${m}미터` : `${km}킬로`; };
function simStops() {
  const out = [];
  for (const z of meta.zones) {
    const iS = z.s0 - meta.sta0; if (iS < 120 || iS > NT - 5) continue;   // 시작 바로 앞 구조물은 정차 없이
    if (z.kind === "T" && !isPortal(Math.round(iS))) continue;            // 땅속에서 이어지는 터널 구간은 정차 없이
    const L = Math.round(z.s1 - z.s0), form = (z.name.match(/\(([^)]+)\)/) || [])[1], nm = z.name.replace(/\s*\([^)]*\)/, "");
    const sk = /정거장/.test(z.name) ? "정거장" : /환기구/.test(z.name) ? "환기구" : /작업구/.test(z.name) ? "작업구" : "구조물";
    const kind = z.kind === "B" ? (form ? `${form}교` : "교량") : z.kind === "S" ? (form ? `${form} ${sk}` : sk) : "터널";
    // 정거장은 승강장 안에 서고(앞머리 = 정거장 끝 − 2 m), 나머지는 45 m 앞에서
    const stopS = z.kind === "S" && sk === "정거장" ? Math.min(NT - 2, z.s1 - meta.sta0 - 2) : iS - 45;
    out.push({ z, name: z.name, kind, stopS, L,
      sub: `${staTxt(z.s0)} ~ ${staTxt(z.s1)} · 연장 ${fmt(L, 0)} m ${kind}`,
      text: `${nm}입니다. ${staSay(z.s0)}부터 ${staSay(z.s1)}까지, 연장 ${L}미터 ${kind}입니다.` });
  }
  return out;
}
let SIM = null;
const simEl = id => $(id);
// 소리: 안내 음성 = 미리 만든 mp3 (voice.json, 플랫폼 grand 목소리와 같은 설정). 없는 문장은 브라우저 음성
//       배경음악 = 플랫폼 '웅장' 곡, 말하는 동안 55%로 줄임
const AU = { map: null, cur: null, bgm: null, fade: 0, vol: 0.2 };
fetch(BASE + "voice.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : {}).then(j => { AU.map = j; }).catch(() => { AU.map = {}; });
function bgmTo(to, sec) {
  const a = AU.bgm; if (!a) return; cancelAnimationFrame(AU.fade);
  const v0 = a.volume, t0 = performance.now();
  const f = now => { const k = Math.min(1, (now - t0) / 1000 / Math.max(0.05, sec)); a.volume = Math.max(0, Math.min(1, v0 + (to - v0) * k)); if (k < 1) AU.fade = requestAnimationFrame(f); else if (to === 0) a.pause(); };
  AU.fade = requestAnimationFrame(f);
}
function bgmStart() {
  if (!SIM || !SIM.music) return;
  if (!AU.bgm) { AU.bgm = new Audio("./audio/bgm_epic.ogg"); AU.bgm.loop = true; }
  AU.bgm.volume = 0; AU.bgm.play().catch(() => { }); bgmTo(AU.vol, 2.5);
}
function voiceStop() { try { speechSynthesis.cancel(); } catch { } if (AU.cur) { AU.cur.pause(); AU.cur = null; } }
function say(text) {
  if (!SIM || !SIM.voice) return;
  voiceStop();
  const duck = () => { if (AU.bgm && !AU.bgm.paused) bgmTo(AU.vol * 0.55, 0.4); }, back = () => { if (SIM && SIM.music && AU.bgm && !AU.bgm.paused) bgmTo(AU.vol, 0.8); };
  const f = AU.map && AU.map[text];
  if (f) { const a = new Audio(BASE + f); AU.cur = a; a.onended = () => { if (AU.cur === a) { AU.cur = null; back(); } }; duck(); a.play().catch(() => { AU.cur = null; back(); }); return; }
  if (!window.speechSynthesis) return;
  try { const u = new SpeechSynthesisUtterance(text); u.lang = "ko-KR"; u.rate = 1.05; u.onend = back;
    const v = speechSynthesis.getVoices().find(v => /ko/i.test(v.lang)); if (v) u.voice = v; duck(); speechSynthesis.speak(u); } catch { }
}
function simStart() {
  if (!S.plan) setPlan(true);
  S.run = false; $("tr-run").classList.remove("on"); S.follow = false;
  SIM = { s: TRAIN_LEN + 20, v: 0, state: "run", cam: SIM && SIM.cam || "chase", paused: false, voice: SIM ? SIM.voice : true, music: SIM ? SIM.music : true, stops: simStops(), done: new Set(), hold: 0, cur: null, side: null, under: false, under0: S.under };
  S.trainS = SIM.s; placeTrain();
  $("sim").classList.add("on"); $("tr-sim").classList.add("on");
  simCam(SIM.cam, true); simUI();
  bgmStart();
  say(`${meta.say || "남부내륙철도 6공구 1"}, ${staSay(meta.sta0)}부터 ${staSay(meta.sta1)}까지 주행합니다.`);
}
function simEnd(msg) {
  if (!SIM) return;
  if (S.under !== SIM.under0) setUnder(SIM.under0);
  SIM = null; voiceStop(); bgmTo(0, 1.2); sun.visible = true;
  $("sim").classList.remove("on"); $("tr-sim").classList.remove("on"); $("cab").classList.remove("on"); $("simcap").classList.remove("on");
  controls.enabled = true; camera.fov = 32; camera.near = 1; camera.updateProjectionMatrix();
  $("simhud").textContent = msg || "";
  if (msg) setTimeout(() => { if (!SIM) $("simhud").textContent = ""; }, 4000);
}
function simCam(c, jump) {
  SIM.cam = c; SIM.side = null;
  for (const b of document.querySelectorAll("#sim [data-cam]")) b.classList.toggle("on", b.dataset.cam === c);
  const cab = c === "cab";
  $("cab").classList.toggle("on", cab); controls.enabled = !cab;
  camera.fov = cab ? 58 : 32; camera.near = cab ? 0.25 : 1; camera.updateProjectionMatrix();   // 운전실: 라이닝이 1 m 안에 들어 잘려 보였음
  if (jump) { const q = poseOf(); tween = { t0: performance.now(), d: cab ? 700 : 1300, p0: camera.position.clone(), q0: controls.target.clone(), p1: q.pos, q1: q.tg }; }
}
function simPose(dt) {   // 시점별 카메라 자리 (부드럽게 따라감)
  const q = poseOf();
  if (SIM.cam === "cab") { camera.position.copy(q.pos); controls.target.copy(q.tg); camera.lookAt(q.tg); return; }
  const k = 1 - Math.exp(-4 * dt);
  camera.position.lerp(q.pos, k); controls.target.lerp(q.tg, k);
}
function poseOf() {
  const h = trackPt(SIM.s), f = trackPt(Math.min(NT - 1, SIM.s + 30)).sub(trackPt(Math.max(0, SIM.s - 30))).setY(0).normalize();
  const lat = new THREE.Vector3(-f.z, 0, f.x);
  let pos, tg;
  if (SIM.cam === "cab") {
    pos = h.clone().addScaledVector(f, -0.6); pos.y += RAIL_TOP + 2.7;
    tg = trackPt(Math.min(NT - 1, SIM.s + 90)); tg.y += RAIL_TOP + 2.2;
    return { pos, tg };
  }
  // 카메라가 산·나무 속에 들어가지 않게: 양옆 중 땅이 낮은 쪽, 땅보다 35 m 이상 위
  const gAt = (x, z) => hPlan[clamp(Math.round((z + hv) / step), 0, nv - 1) * nu + clamp(Math.round((x + half) / step), 0, nu - 1)];
  const air = SIM.cam === "air", base = air ? trackPt(SIM.s - TRAIN_LEN / 2) : h.clone(), back = air ? -320 : -150, side = air ? 120 : 85, up = air ? 290 : 70;   // 12-14 "좀 멀리서" → 추적 75→150 m 뒤
  tg = base.clone(); if (!air) tg.y += 3;
  const pa = base.clone().addScaledVector(f, back).addScaledVector(lat, side), pb = base.clone().addScaledVector(f, back).addScaledVector(lat, -side);
  if (SIM.side == null) SIM.side = gAt(pb.x, pb.z) < gAt(pa.x, pa.z) ? -1 : 1;   // 한번 정한 쪽은 유지 (흔들림 방지)
  pos = SIM.side > 0 ? pa : pb;
  pos.y = SIM.under ? base.y + up : Math.max(base.y + up, gAt(pos.x, pos.z) + 45);
  return { pos, tg };
}
// 열차가 땅에 가렸는지: 라이닝 터널 안이거나, 앞머리·꼬리 자리의 계획 지형이 선로보다 8 m 넘게 높음 (개착 정거장 안 등)
function trainBuried(s) {
  const deep = k => { k = clamp(Math.round(k), 0, NT - 1); const i = clamp(Math.round((TRK.v[k] + hv) / step), 0, nv - 1), j = clamp(Math.round((TRK.u[k] + half) / step), 0, nu - 1); return hPlan[i * nu + j] - TRK.y[k] > 8; };
  return (window.__LIN || []).some(([a, b, p0, p1]) => s >= p0 + 15 && s - TRAIN_LEN <= p1 - 15) || (s > 0 && s - TRAIN_LEN < NT && (deep(s) || deep(s - TRAIN_LEN)));
}
function nextStop() { return SIM.stops.find(st => !SIM.done.has(st.name) && st.stopS >= SIM.s - 0.5) || null; }
function simStep(dt, now) {
  if (SIM.paused) return;
  const r = SIM;
  if (r.state === "stop") {
    r.hold -= dt;
    if (r.hold <= 0) { r.state = "run"; r.done.add(r.cur.name); $("simcap").classList.remove("on"); r.cur = null; }
    return;
  }
  const dts = dt * S.spd, vmax = S.kmh / 3.6, st = nextStop(), d = st ? st.stopS - r.s : Infinity;
  r.v = Math.min(vmax, Math.sqrt(2 * 2.2 * Math.max(0, d)), r.v + 2.5 * dts);
  if (st && (d <= 0.6 || (r.v < 0.4 && d < 4))) {
    r.s = st.stopS; r.v = 0; r.state = "stop"; r.cur = st; r.hold = 7;
    $("simcap").innerHTML = `<b>${st.name}</b><span>${st.sub}</span>`; $("simcap").classList.add("on");
    say(st.text);
    // 정차 중에도 카메라는 열차 뒤 그 자리 (전에는 구조물 시점으로 날아갔다 돌아와 어지러웠음)
  } else r.s = Math.min(NT - 1, r.s + Math.max(r.v, d < Infinity ? 0.4 : 0) * dts);
  S.trainS = r.s;
  const inT = r.cam !== "cab" && trainBuried(r.s);
  r.under = inT;
  const want = r.cam === "cab" ? false : inT || r.under0;   // 운전실에서는 라이닝이 불투명해야 터널 안이 보임
  if (S.under !== want) setUnder(want);
  sun.visible = !(r.cam === "cab" && trainBuried(r.s));   // 운전실로 땅속을 지날 때 햇빛이 얇은 라이닝을 뚫고 새어 들어 띠가 보였음   // 터널 안: 지형을 비춰 열차가 보이게
  if (r.s >= NT - 1.01) { const v = SIM.voice, f = AU.map && AU.map[`${staSay(meta.sta1)}, 구간 끝까지 주행했습니다.`]; simEnd(`${staTxt(meta.sta1)}까지 주행했습니다`); if (v && f) { AU.cur = new Audio(BASE + f); AU.cur.play().catch(() => { }); } }
}
function simUI() {
  if (!SIM) return;
  const nx = nextStop(), kmh = SIM.v * 3.6 * S.spd, sta = staTxt(meta.sta0 + SIM.s);
  $("simhud").innerHTML = `<b>${VEHS} · ${SIM_CAM[SIM.cam]}</b>${fmt(SIM.s / 1000, 2)} / ${fmt((NT - 1) / 1000, 2)} km · ${fmt(kmh, 0)} km/h${S.spd > 1 ? ` (×${S.spd})` : ""}${nx ? ` · 다음 ${nx.name} ${fmt(Math.max(0, nx.stopS - SIM.s), 0)} m` : ""}${SIM.paused ? " · 멈춤" : ""}`;
  if (SIM.cam === "cab") {
    $("cab-sta").textContent = sta; $("cab-kmh").innerHTML = `${fmt(kmh, 0)}<small>km/h</small>`;
    $("cab-bar").style.width = Math.min(100, kmh / (S.kmh * S.spd) * 100) + "%";
    $("cab-nx").textContent = nx ? `${nx.name} ${fmt(Math.max(0, nx.stopS - SIM.s), 0)} m` : "종점";
  }
  $("sim-pause").textContent = SIM.paused ? "이어서" : "멈춤";
  $("sim-voice").classList.toggle("on", SIM.voice);
  $("sim-music").classList.toggle("on", SIM.music);
}
$("tr-sim").onclick = () => SIM ? simEnd() : simStart();
for (const b of document.querySelectorAll("#sim [data-cam]")) b.onclick = () => { if (SIM) simCam(b.dataset.cam, true); };
$("sim-pause").onclick = () => { if (!SIM) return; SIM.paused = !SIM.paused;
  try { SIM.paused ? speechSynthesis.pause() : speechSynthesis.resume(); } catch { }
  for (const a of [AU.cur, SIM.music ? AU.bgm : null]) if (a) SIM.paused ? a.pause() : a.play().catch(() => { }); };
$("sim-voice").onclick = () => { if (SIM) { SIM.voice = !SIM.voice; if (!SIM.voice) voiceStop(); } };
$("sim-music").onclick = () => { if (!SIM) return; SIM.music = !SIM.music; if (SIM.music) bgmStart(); else bgmTo(0, 0.8); };
$("sim-end").onclick = () => simEnd();

// ───────────────────────── 돌리기
function loop(now) {
  const dt = Math.min(0.1, (now - (S.lastT || now)) / 1000); S.lastT = now;
  if (S.play) { S.minute = (S.minute + dt * 1440 / 120) % 1440; applyLight(); }
  if (SIM) simStep(dt, now);
  else if (S.run && train.visible) {
    S.trainS += S.kmh / 3.6 * S.spd * dt;
    if (S.trainS > NT + TRAIN_LEN + 40) S.trainS = -40;
  }
  if (train.visible) placeTrain();
  if (CARS3D) CARS3D.tick(dt * (SIM ? S.spd : 1));
  carObjs[0].o.visible = !(SIM && SIM.cam === "cab");   // 운전실 시점: 카메라가 맨 앞 칸 안에 있어 앞면이 가림
  if (!SIM) {   // 열차 따라가기 중 터널 안: 시뮬과 같이 지형을 비춰 열차가 보이게, 나오면 원래대로
    const inT = S.follow && S.plan && trainBuried(S.trainS);
    if (inT !== !!S._fu) { if (inT) S._fu0 = S.under; S._fu = inT; setUnder(inT || !!S._fu0); }
  }
  $("tr-kmh").textContent = SIM ? `${fmt(SIM.v * 3.6 * S.spd, 0)} km/h` : `${S.kmh * S.spd} km/h`;
  if (SIM) simUI();
  const prevHead = S._head || trainHead(), head = trainHead(); S._head = head;
  if (tween) {
    const t = smooth(0, 1, (now - tween.t0) / tween.d), q1 = tween.follow ? head : tween.q1;
    camera.position.lerpVectors(tween.p0, tween.p1, t); controls.target.lerpVectors(tween.q0, q1, t);
    if (t >= 1) tween = null;
  } else if (SIM) {
    simPose(dt);
  } else if (S.follow) {
    if (S.trainS < 5 || S.trainS > NT + TRAIN_LEN) { /* 상자 밖: 다음 열차를 기다림 */ }
    const d = head.clone().sub(prevHead);
    if (d.length() < 50) { camera.position.add(d); controls.target.add(d); }
    else goView(VIEWS[VIEWS.length - 1]);   // 열차가 끝까지 가서 처음으로 돌아오면 카메라도 다시 붙음
  }
  if (!(SIM && SIM.cam === "cab")) controls.update();   // 운전실: 화면 회전 장치의 최대 각(88°)이 수평으로 보는 카메라를 약 3 m 위로 밀어 라이닝 천장에 붙였음
  fitShadow(false);
  ATM.tick(dt);
  TREES.update(camera.position, S, false);
  drawLabels(); drawScale();
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

ATM.attach(scene);
setSeason(Number.isInteger(meta.season) ? meta.season : S.season);   // 현장 기본 계절(meta.season 0 봄~3 겨울)이 있으면 그것, 없으면 오늘 날짜의 계절
setPlan(true);
if (meta.underDefault) setUnder(true);
camera.position.set(1900 * ZK, midY + 1750 * ZK, 1650 * ZK); controls.target.set(0, midY, 0);
goView(VIEWS[0]);
$("load").remove();
requestAnimationFrame(loop);
const look = (tg, pos) => { S.follow = false; tween = { t0: performance.now(), d: 600, p0: camera.position.clone(), q0: controls.target.clone(), p1: new THREE.Vector3(...pos), q1: new THREE.Vector3(...tg) }; };
window.DIORAMA = { AU, simStart, simEnd, get SIM() { return SIM; }, renderer, TREES, S, scene, camera, controls, meta, goView, VIEWS, setPlan, setUnder, setSeason, applyLight, look, CARS3D, hBil, ATM };
