/* 구간 모형 나무: 줄기·가지 + 바늘 모양 잎 다발 (남산 디오라마 같은 표현)
 * - 위치·높이(H)·수관폭(CD)은 점군에서 찾은 값. 침엽·활엽은 H/CD 비로 나눈 추정
 * - 형상은 높이 1, 수관 반지름 0.5 단위 공간에서 만들고, 나무마다 (CD, H, CD)로 늘림
 * - 가까운 나무(NEAR m 안, 최대 CAP그루)는 잎 다발이 촘촘한 형상, 나머지는 같은 구조에 잎 수만 줄인 형상 */
import * as THREE from "three";

const NEAR = 280, CAP = 5000, MID = 900;   // 900 m 밖은 잎 다발 수를 더 줄인 같은 모양
let FARF = false;

// 시드 고정 난수 (모양이 매번 같게)
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

class Geo {
  constructor() { this.p = []; this.n = []; this.c = []; }
  tri(a, b, c, na, nb, nc, ca, cb, cc) { this.p.push(...a, ...b, ...c); this.n.push(...na, ...nb, ...nc); this.c.push(ca, ca, ca, cb, cb, cb, cc, cc, cc); }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere();
    return g;
  }
}
const V = THREE.Vector3;
const nrm = v => v.clone().normalize().toArray();

// 줄기·가지: 각기둥 (p0 반지름 r0 → p1 반지름 r1)
function limb(G, p0, p1, r0, r1, sides, shade) {
  const ax = p1.clone().sub(p0).normalize(), t = Math.abs(ax.y) < 0.9 ? new V(0, 1, 0) : new V(1, 0, 0);
  const u = new V().crossVectors(ax, t).normalize(), w = new V().crossVectors(ax, u);
  const ring = (c, r) => Array.from({ length: sides }, (_, i) => { const a = i / sides * Math.PI * 2, d = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(w, Math.sin(a)); return [c.clone().addScaledVector(d, r), d]; });
  const A = ring(p0, r0), B = ring(p1, r1);
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    G.tri(A[i][0].toArray(), A[j][0].toArray(), B[j][0].toArray(), A[i][1].toArray(), A[j][1].toArray(), B[j][1].toArray(), shade * 0.8, shade * 0.8, shade);
    G.tri(A[i][0].toArray(), B[j][0].toArray(), B[i][0].toArray(), A[i][1].toArray(), B[j][1].toArray(), B[i][1].toArray(), shade * 0.8, shade, shade);
  }
}

// 잎 다발: 가운데서 바깥으로 뻗는 가는 잎(삼각형) n개. 밑은 어둡고 끝은 밝게
let YS = 0.5;
function clump(G, R, c, dir, len, n, spread, width, droop, crownC) {
  const out = c.clone().sub(crownC); out.y *= 0.6; if (out.lengthSq() < 1e-6) out.set(0, 1, 0); out.normalize();
  for (let i = 0; i < n; i++) {
    const d = dir.clone().add(new V(R() - 0.5, R() - 0.5, R() - 0.5).multiplyScalar(2 * spread)); d.y -= droop * R(); d.normalize();
    d.y *= YS; d.normalize();   // 나무마다 세로로 (H/CD배) 늘어나므로 잎 방향을 미리 눌러 둠
    const L = len * (0.45 + 0.55 * R());
    const side = new V().crossVectors(d, new V(R() - 0.5, 1, R() - 0.5)).normalize().multiplyScalar(L * width);
    // 잎 밑동을 다발 안에 흩어 별 모양(한 점에서 뻗음)을 피함
    const j = new V(R() - 0.5, (R() - 0.5) * YS, R() - 0.5).multiplyScalar(len * 0.9);
    const b = c.clone().add(j).addScaledVector(d, -L * 0.2);
    const tip = b.clone().addScaledVector(d, L * 1.2);
    const nb = nrm(out.clone().multiplyScalar(0.7).add(new V(0, 0.35, 0)).addScaledVector(d, 0.3));
    const nt = nrm(out.clone().multiplyScalar(0.5).add(new V(0, 0.5, 0)).addScaledVector(d, 0.6));
    const base = 0.55 + 0.18 * R(), top = 1.0 + 0.2 * R();
    G.tri(b.clone().add(side).toArray(), b.clone().sub(side).toArray(), tip.toArray(), nb, nb, nt, base, base, top);
  }
}

// 침엽수: 층마다 둘레로 처진 잎 다발, 위로 갈수록 좁아짐
function conifer(seed, lite) {
  const R = rng(seed), G = new Geo(), W = new Geo(), C = new V(0, 0.55, 0);
  YS = 0.4;
  limb(W, new V(0, -0.05, 0), new V(0, 1, 0), 0.03, 0.004, lite ? 3 : 5, 0.9);
  const yb = 0.2 + 0.06 * R(), tiers = lite ? (FARF ? 4 : 6) : 8;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1), y = yb + (0.96 - yb) * f, rad = 0.5 * Math.pow(1 - f, 0.95) + 0.05;
    const m = lite ? Math.max(3, Math.round((FARF ? 1 : 2) + 4 * rad / 0.5)) : Math.max(3, Math.round(3 + 5 * rad / 0.5)), a0 = R() * 6.28;
    for (let j = 0; j < m; j++) {
      const a = a0 + j / m * Math.PI * 2 + (R() - 0.5) * 0.5, cr = rad * (0.5 + 0.15 * R());
      const c = new V(Math.cos(a) * cr, y + (R() - 0.5) * 0.03, Math.sin(a) * cr);
      if (!lite && t < tiers - 2) limb(W, new V(0, y - 0.02, 0), c, 0.008, 0.003, 3, 1);
      clump(G, R, c, new V(Math.cos(a), -0.25, Math.sin(a)), rad * 0.8 + 0.05, lite ? (FARF ? 7 : 12) : 30, 0.45, lite ? (FARF ? 0.24 : 0.16) : 0.09, 0.35, C);
      if (!lite) clump(G, R, c.clone().multiplyScalar(0.55).setY(c.y + 0.02), new V(Math.cos(a), 0.1, Math.sin(a)), rad * 0.55 + 0.04, 14, 0.6, 0.09, 0.2, C);
    }
  }
  clump(G, R, new V(0, 0.95, 0), new V(0, 1, 0), 0.12, lite ? (FARF ? 5 : 8) : 16, 0.4, lite ? 0.15 : 0.09, 0, C);
  return { leaf: G.build(), wood: W.build() };
}

// 활엽수: 줄기가 갈라지고 둥근 수관을 잎 다발 여러 개로 채움. bare = 겨울 나목(잔가지만)
function broadleaf(seed, lite, bare) {
  const R = rng(seed), G = new Geo(), W = new Geo(), C = new V(0, 0.66, 0);
  YS = 0.6;
  const fork = 0.32 + 0.12 * R();
  limb(W, new V(0, -0.05, 0), new V(0, fork, 0), 0.05, 0.035, lite ? 3 : 6, 0.9);
  const nb = lite ? 2 : 3 + Math.floor(R() * 2), tips = [];
  for (let i = 0; i < nb; i++) {
    const a = i / nb * Math.PI * 2 + R(), e = new V(Math.cos(a) * (0.18 + 0.12 * R()), 0.62 + 0.18 * R(), Math.sin(a) * (0.18 + 0.12 * R()));
    limb(W, new V(0, fork - 0.02, 0), e, 0.03, 0.012, lite ? 3 : 5, 1);
    tips.push(e);
    if (bare && !lite) for (let k = 0; k < 4; k++) {   // 잔가지
      const f = new V(e.x * (1.4 + 0.6 * R()) + (R() - 0.5) * 0.3, e.y + 0.08 + 0.2 * R(), e.z * (1.4 + 0.6 * R()) + (R() - 0.5) * 0.3);
      limb(W, e, f, 0.01, 0.003, 3, 1); tips.push(f);
    }
  }
  if (bare) {
    for (const t of tips) clump(G, R, t, t.clone().sub(C).setY(0.5).normalize(), 0.16, lite ? 4 : 12, 0.8, 0.05, 0, C);
    return { leaf: G.build(), wood: W.build() };
  }
  const rx = 0.5, ry = 0.3;
  for (const [n, k, len, nbl] of lite ? (FARF ? [[12, 0.66, 0.21, 9]] : [[20, 0.68, 0.17, 14]]) : [[34, 0.7, 0.15, 40], [12, 0.38, 0.15, 30]]) {
    for (let i = 0; i < n; i++) {   // 수관 겉면·안쪽에 고르게 (피보나치)
      const yy = 1 - (i + 0.5) / n * 1.75, r = Math.sqrt(Math.max(0, 1 - yy * yy)), a = i * 2.39996 + R() * 0.5;
      const dir = new V(Math.cos(a) * r, yy, Math.sin(a) * r);
      const c = C.clone().add(new V(dir.x * rx * k, dir.y * ry * k * 1.1, dir.z * rx * k));
      if (!lite && k > 0.5 && i % 4 === 0) limb(W, tips[i % tips.length], c, 0.01, 0.004, 3, 1);
      clump(G, R, c, dir.clone().add(new V(0, 0.2, 0)), len, nbl, 0.7, lite ? (FARF ? 0.34 : 0.26) : 0.16, 0.1, C);
    }
  }
  return { leaf: G.build(), wood: W.build() };
}


export function makeTrees(scene, treeA, srgb) {
  const N = treeA.length / 6;
  const type = new Uint8Array(N), vari = new Uint8Array(N), rnd = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    const H = treeA[k * 6 + 3], CD = Math.max(0.8, treeA[k * 6 + 4]);
    type[k] = H / CD >= 2.2 ? 0 : 1;
    rnd[k] = Math.abs(Math.sin(k * 12.9898) * 43758.5453) % 1;
    vari[k] = Math.floor(((rnd[k] * 97) % 1) * 3);
  }
  const leafMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 });
  const woodMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: srgb(0.42, 0.29, 0.20), roughness: 0.95 });
  const twigMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.95 });
  // 형상: [종류][변형 0~2 = 자세히, 3 = 가볍게]
  // 먼 나무도 같은 가지·잎 다발 구조 (잎 수만 줄이고 잎을 넓게) → 멀리서 봐도 같은 나무 모양
  const mk = (f, v, ...a) => { FARF = v === 4; const r = f(v === 0 ? 11 : v === 1 ? 18 : v === 2 ? 25 : 11, v >= 3, ...a); FARF = false; return r; };
  const VV = [0, 1, 2, 3, 4];   // 0~2 자세히, 3 중간, 4 멀리
  const G = [VV.map(v => mk(conifer, v)), VV.map(v => mk((sd, l) => broadleaf(sd + 12, l, false), v))];
  const BARE = VV.map(v => mk((sd, l) => broadleaf(sd + 12, l, true), v));
  const cap = [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]];
  for (let k = 0; k < N; k++) { cap[type[k]][vari[k]]++; cap[type[k]][3]++; cap[type[k]][4]++; }
  const M = [0, 1].map(t => VV.map(v => {
    const n = Math.max(1, v >= 3 ? cap[t][v] : Math.min(cap[t][v], CAP));
    const leaf = new THREE.InstancedMesh(G[t][v].leaf, leafMat, n), wood = new THREE.InstancedMesh(G[t][v].wood, woodMat, n);
    for (const m of [leaf, wood]) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.count = 0; scene.add(m); }
    return { leaf, wood, cap: n };
  }));
  const meshes = M.flat().flatMap(o => [o.leaf, o.wood]);

  const autumn = [srgb(0.86, 0.46, 0.12), srgb(0.74, 0.25, 0.10), srgb(0.90, 0.70, 0.20), srgb(0.58, 0.40, 0.17), srgb(0.48, 0.52, 0.20)];
  const colOf = (k, season, out) => {
    const r = rnd[k], v = 0.85 + ((r * 13) % 1) * 0.3;
    if (type[k] === 0) {
      out.copy([srgb(0.22, 0.47, 0.32), srgb(0.17, 0.42, 0.28), srgb(0.19, 0.40, 0.28), srgb(0.18, 0.34, 0.26)][season]).multiplyScalar(v);
      if (season === 3) out.lerp(srgb(0.86, 0.89, 0.92), 0.3);
    } else if (season === 0) out.copy(r < 0.5 ? srgb(0.58, 0.76, 0.32) : srgb(0.44, 0.66, 0.27)).multiplyScalar(v);
    else if (season === 1) out.copy(r < 0.5 ? srgb(0.27, 0.53, 0.19) : srgb(0.36, 0.60, 0.23)).multiplyScalar(v);
    else if (season === 2) out.copy(autumn[Math.floor(r * autumn.length)]).multiplyScalar(v);
    else out.copy(srgb(0.40, 0.33, 0.27)).multiplyScalar(v);
    return out;
  };

  let season = -1, last = new V(1e9, 0, 0), lastPlan = null;
  const d2 = new Float32Array(N), order = new Uint32Array(N);
  const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new V(), s = new V(), col = new THREE.Color(), Y = new V(0, 1, 0);

  function update(cam, S, force) {
    if (!force && cam.distanceToSquared(last) < 15 * 15) return;
    last.copy(cam);
    if (S.season !== season) {   // 겨울 활엽수는 나목 형상으로
      season = S.season;
      for (let v = 0; v < 5; v++) {
        const o = M[1][v], g = season === 3 ? BARE[v] : G[1][v];
        o.leaf.geometry = g.leaf; o.wood.geometry = g.wood; o.leaf.material = season === 3 ? twigMat : leafMat;
      }
    }
    // 가까운 순서로 자세한 형상 (최대 CAP그루)
    let nn = 0;
    for (let k = 0; k < N; k++) {
      const dx = treeA[k * 6] - cam.x, dy = treeA[k * 6 + 1] - cam.y, dz = treeA[k * 6 + 2] - cam.z;
      d2[k] = dx * dx + dy * dy + dz * dz;
      if (d2[k] < NEAR * NEAR) order[nn++] = k;
    }
    let near = order.subarray(0, nn);
    if (nn > CAP) near = Uint32Array.from(near).sort((a, b) => d2[a] - d2[b]).subarray(0, CAP);
    const isNear = new Uint8Array(N); for (const k of near) isNear[k] = 1;
    for (const t of M) for (const o of t) { o.leaf.count = 0; o.wood.count = 0; }
    for (let k = 0; k < N; k++) {
      if (S.plan && treeA[k * 6 + 5] > 0.5) continue;   // 완공 모습: 깎기·쌓기·구조물 자리 나무는 없음
      const H = treeA[k * 6 + 3], CD = Math.min(14, Math.max(1.2, treeA[k * 6 + 4])) * (type[k] === 1 && season === 3 ? 0.9 : 1);
      const o = M[type[k]][isNear[k] ? vari[k] : d2[k] < MID * MID ? 3 : 4];
      if (o.leaf.count >= o.cap) continue;
      q.setFromAxisAngle(Y, rnd[k] * Math.PI * 2);
      mat.compose(p.set(treeA[k * 6], treeA[k * 6 + 1] - 0.2, treeA[k * 6 + 2]), q, s.set(CD, H, CD));
      const i = o.leaf.count++; o.wood.count++;
      o.leaf.setMatrixAt(i, mat); o.wood.setMatrixAt(i, mat);
      o.leaf.setColorAt(i, colOf(k, season, col));
    }
    for (const t of M) for (const o of t) { o.leaf.instanceMatrix.needsUpdate = o.wood.instanceMatrix.needsUpdate = true; if (o.leaf.instanceColor) o.leaf.instanceColor.needsUpdate = true; }
  }
  const tris = M.map(t => t.map(o => o.leaf.geometry.attributes.position.count / 3 + o.wood.geometry.attributes.position.count / 3));
  return { meshes, update, tris, count: N, nCon: type.reduce((a, b) => a + (b === 0 ? 1 : 0), 0) };
}
