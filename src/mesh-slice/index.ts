import * as THREE from 'three';
import type { ColliderSyncAdapter } from '../contracts/index.js';

export interface TriangleData {
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  cx: number; cy: number; cz: number;
  nax: number; nay: number; naz: number;
  nbx: number; nby: number; nbz: number;
  ncx: number; ncy: number; ncz: number;
  uax: number; uay: number;
  ubx: number; uby: number;
  ucx: number; ucy: number;
  group: number;
}

export interface MeshHalfResult {
  geometry: THREE.BufferGeometry;
  volume: number;
  centroid: THREE.Vector3;
  bounds: THREE.Box3;
  triangleCount: number;
}

export interface MeshSliceOptions {
  capUvScale?: number;
  capGroupIndex?: number;
  exteriorGroupIndex?: number;
  planeEpsilon?: number;
  colliderAdapter?: ColliderSyncAdapter;
  positiveColliderId?: string;
  negativeColliderId?: string;
  recenterOrigin?: boolean;
}

export interface MeshSliceResult {
  positive: MeshHalfResult | null;
  negative: MeshHalfResult | null;
  cutSegmentCount: number;
  capLoopCount: number;
}

interface CutSegment {
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
}

interface PolyPoint2D {
  x: number;
  y: number;
  z: number;
  u: number;
  v: number;
}

const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _n0 = new THREE.Vector3();
const _n1 = new THREE.Vector3();
const _n2 = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _faceNormal = new THREE.Vector3();
const _tangent = new THREE.Vector3();
const _bitangent = new THREE.Vector3();
const _planeOrigin = new THREE.Vector3();
const _upRef = new THREE.Vector3();

export function extractTriangleSoup(
  geometry: THREE.BufferGeometry,
  defaultGroup = 0
): TriangleData[] {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr) return [];

  const normAttr = geometry.getAttribute('normal');
  const uvAttr = geometry.getAttribute('uv');
  const indexAttr = geometry.getIndex();

  const totalVerts = indexAttr ? indexAttr.count : posAttr.count;
  const triCount = Math.floor(totalVerts / 3);
  const groups = geometry.groups;

  const getGroupForTri = (triVertStart: number): number => {
    if (!groups || groups.length === 0) return defaultGroup;
    for (let g = 0; g < groups.length; g++) {
      const grp = groups[g];
      if (triVertStart >= grp.start && triVertStart < grp.start + grp.count) {
        return grp.materialIndex ?? defaultGroup;
      }
    }
    return defaultGroup;
  };

  const out: TriangleData[] = [];
  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3;
    const i1 = i0 + 1;
    const i2 = i0 + 2;

    const vi0 = indexAttr ? indexAttr.getX(i0) : i0;
    const vi1 = indexAttr ? indexAttr.getX(i1) : i1;
    const vi2 = indexAttr ? indexAttr.getX(i2) : i2;

    _v0.fromBufferAttribute(posAttr, vi0);
    _v1.fromBufferAttribute(posAttr, vi1);
    _v2.fromBufferAttribute(posAttr, vi2);

    _e1.subVectors(_v1, _v0);
    _e2.subVectors(_v2, _v0);
    _faceNormal.crossVectors(_e1, _e2);
    const lenSq = _faceNormal.lengthSq();
    if (lenSq < 1e-14) continue;
    _faceNormal.divideScalar(Math.sqrt(lenSq));

    if (normAttr) {
      _n0.fromBufferAttribute(normAttr, vi0);
      _n1.fromBufferAttribute(normAttr, vi1);
      _n2.fromBufferAttribute(normAttr, vi2);
    } else {
      _n0.copy(_faceNormal);
      _n1.copy(_faceNormal);
      _n2.copy(_faceNormal);
    }

    const u0x = uvAttr ? uvAttr.getX(vi0) : 0;
    const u0y = uvAttr ? uvAttr.getY(vi0) : 0;
    const u1x = uvAttr ? uvAttr.getX(vi1) : 0;
    const u1y = uvAttr ? uvAttr.getY(vi1) : 0;
    const u2x = uvAttr ? uvAttr.getX(vi2) : 0;
    const u2y = uvAttr ? uvAttr.getY(vi2) : 0;

    out.push({
      ax: _v0.x, ay: _v0.y, az: _v0.z,
      bx: _v1.x, by: _v1.y, bz: _v1.z,
      cx: _v2.x, cy: _v2.y, cz: _v2.z,
      nax: _n0.x, nay: _n0.y, naz: _n0.z,
      nbx: _n1.x, nby: _n1.y, nbz: _n1.z,
      ncx: _n2.x, ncy: _n2.y, ncz: _n2.z,
      uax: u0x, uay: u0y,
      ubx: u1x, uby: u1y,
      ucx: u2x, ucy: u2y,
      group: getGroupForTri(i0),
    });
  }
  return out;
}

export function computeSoupMetrics(triangles: TriangleData[]): {
  volume: number;
  centroid: THREE.Vector3;
  bounds: THREE.Box3;
} {
  const bounds = new THREE.Box3();
  let signedVol = 0;
  let cx = 0;
  let cy = 0;
  let cz = 0;

  for (let i = 0; i < triangles.length; i++) {
    const t = triangles[i];
    _v0.set(t.ax, t.ay, t.az);
    _v1.set(t.bx, t.by, t.bz);
    _v2.set(t.cx, t.cy, t.cz);
    bounds.expandByPoint(_v0);
    bounds.expandByPoint(_v1);
    bounds.expandByPoint(_v2);

    const crossX = t.by * t.cz - t.bz * t.cy;
    const crossY = t.bz * t.cx - t.bx * t.cz;
    const crossZ = t.bx * t.cy - t.by * t.cx;
    const tetVol6 = t.ax * crossX + t.ay * crossY + t.az * crossZ;
    signedVol += tetVol6;
    cx += tetVol6 * (t.ax + t.bx + t.cx);
    cy += tetVol6 * (t.ay + t.by + t.cy);
    cz += tetVol6 * (t.az + t.bx * 0 + t.bz + t.cz); // wait fix typo below!
  }

  // Recompute cx, cy, cz cleanly
  cx = 0;
  cy = 0;
  cz = 0;
  signedVol = 0;
  for (let i = 0; i < triangles.length; i++) {
    const t = triangles[i];
    const crossX = t.by * t.cz - t.bz * t.cy;
    const crossY = t.bz * t.cx - t.bx * t.cz;
    const crossZ = t.bx * t.cy - t.by * t.cx;
    const tetVol6 = t.ax * crossX + t.ay * crossY + t.az * crossZ;
    signedVol += tetVol6;
    cx += tetVol6 * (t.ax + t.bx + t.cx);
    cy += tetVol6 * (t.ay + t.by + t.cy);
    cz += tetVol6 * (t.az + t.bz + t.cz);
  }

  const volume = Math.abs(signedVol) / 6;
  const centroid = new THREE.Vector3();
  if (Math.abs(signedVol) > 1e-12) {
    const inv = 1 / (4 * signedVol);
    centroid.set(cx * inv, cy * inv, cz * inv);
  } else if (!bounds.isEmpty()) {
    bounds.getCenter(centroid);
  }

  return { volume, centroid, bounds };
}

export function buildBufferGeometryFromSoup(
  triangles: TriangleData[],
  offset?: THREE.Vector3
): THREE.BufferGeometry {
  const sorted = triangles.slice().sort((a, b) => a.group - b.group);
  const vertCount = sorted.length * 3;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  const ox = offset ? offset.x : 0;
  const oy = offset ? offset.y : 0;
  const oz = offset ? offset.z : 0;

  const geometry = new THREE.BufferGeometry();

  let currentGroup = sorted.length > 0 ? sorted[0].group : 0;
  let groupStart = 0;

  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i];
    if (t.group !== currentGroup) {
      geometry.addGroup(groupStart * 3, (i - groupStart) * 3, currentGroup);
      currentGroup = t.group;
      groupStart = i;
    }

    const pBase = i * 9;
    positions[pBase] = t.ax - ox;
    positions[pBase + 1] = t.ay - oy;
    positions[pBase + 2] = t.az - oz;
    positions[pBase + 3] = t.bx - ox;
    positions[pBase + 4] = t.by - oy;
    positions[pBase + 5] = t.bz - oz;
    positions[pBase + 6] = t.cx - ox;
    positions[pBase + 7] = t.cy - oy;
    positions[pBase + 8] = t.cz - oz;

    normals[pBase] = t.nax;
    normals[pBase + 1] = t.nay;
    normals[pBase + 2] = t.naz;
    normals[pBase + 3] = t.nbx;
    normals[pBase + 4] = t.nby;
    normals[pBase + 5] = t.nbz;
    normals[pBase + 6] = t.ncx;
    normals[pBase + 7] = t.ncy;
    normals[pBase + 8] = t.ncz;

    const uBase = i * 6;
    uvs[uBase] = t.uax;
    uvs[uBase + 1] = t.uay;
    uvs[uBase + 2] = t.ubx;
    uvs[uBase + 3] = t.uby;
    uvs[uBase + 4] = t.ucx;
    uvs[uBase + 5] = t.ucy;
  }

  if (sorted.length > 0) {
    geometry.addGroup(groupStart * 3, (sorted.length - groupStart) * 3, currentGroup);
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

function buildPlaneBasis(plane: THREE.Plane): void {
  const n = plane.normal;
  _planeOrigin.copy(n).multiplyScalar(-plane.constant);
  if (Math.abs(n.y) < 0.9) {
    _upRef.set(0, 1, 0);
  } else {
    _upRef.set(1, 0, 0);
  }
  _tangent.crossVectors(_upRef, n).normalize();
  _bitangent.crossVectors(n, _tangent).normalize();
}

function pointKey(x: number, y: number, z: number, scale = 2000): string {
  const ix = Math.round(x * scale);
  const iy = Math.round(y * scale);
  const iz = Math.round(z * scale);
  return `${ix},${iy},${iz}`;
}

function signedArea2D(pts: PolyPoint2D[]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.u * b.v - b.u * a.v;
  }
  return area * 0.5;
}

function pointInTri2D(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number
): boolean {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;

  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;

  const denom = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denom) < 1e-14) return false;
  const invDenom = 1 / denom;
  const u = (dot11 * dot02 - dot01 * dot12) * invDenom;
  const v = (dot00 * dot12 - dot01 * dot02) * invDenom;
  return u >= -1e-7 && v >= -1e-7 && u + v <= 1 + 1e-7;
}

function pointInPoly2D(u: number, v: number, poly: PolyPoint2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].u;
    const yi = poly[i].v;
    const xj = poly[j].u;
    const yj = poly[j].v;
    const intersect =
      yi > v !== yj > v &&
      u < ((xj - xi) * (v - yi)) / (yj - yi + 1e-18) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function earClip2D(polygon: PolyPoint2D[]): Array<[PolyPoint2D, PolyPoint2D, PolyPoint2D]> {
  const result: Array<[PolyPoint2D, PolyPoint2D, PolyPoint2D]> = [];
  if (polygon.length < 3) return result;

  const pts = polygon.slice();
  if (signedArea2D(pts) < 0) {
    pts.reverse();
  }

  // Deduplicate consecutive identical points
  const cleaned: PolyPoint2D[] = [];
  for (let i = 0; i < pts.length; i++) {
    const curr = pts[i];
    const prev = cleaned.length > 0 ? cleaned[cleaned.length - 1] : pts[pts.length - 1];
    const du = curr.u - prev.u;
    const dv = curr.v - prev.v;
    if (du * du + dv * dv > 1e-12) {
      cleaned.push(curr);
    }
  }

  if (cleaned.length < 3) return result;

  const indices: number[] = [];
  for (let i = 0; i < cleaned.length; i++) indices.push(i);

  let guard = cleaned.length * cleaned.length + 10;
  let i = 0;

  while (indices.length > 3 && guard-- > 0) {
    const n = indices.length;
    const prevIdx = indices[(i - 1 + n) % n];
    const currIdx = indices[i % n];
    const nextIdx = indices[(i + 1) % n];

    const a = cleaned[prevIdx];
    const b = cleaned[currIdx];
    const c = cleaned[nextIdx];

    const cross = (b.u - a.u) * (c.v - a.v) - (b.v - a.v) * (c.u - a.u);
    if (cross > 1e-10) {
      let hasInside = false;
      for (let k = 0; k < n; k++) {
        const testIdx = indices[k];
        if (testIdx === prevIdx || testIdx === currIdx || testIdx === nextIdx) continue;
        const p = cleaned[testIdx];
        if (pointInTri2D(p.u, p.v, a.u, a.v, b.u, b.v, c.u, c.v)) {
          hasInside = true;
          break;
        }
      }
      if (!hasInside) {
        result.push([a, b, c]);
        indices.splice(i % n, 1);
        i = 0;
        continue;
      }
    }
    i = (i + 1) % n;
  }

  if (indices.length === 3) {
    result.push([cleaned[indices[0]], cleaned[indices[1]], cleaned[indices[2]]]);
  }
  return result;
}

function buildLoopsFromSegments(segments: CutSegment[]): PolyPoint2D[][] {
  if (segments.length === 0) return [];

  const adj = new Map<string, number[]>();
  const used = new Uint8Array(segments.length);

  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    const kA = pointKey(s.ax, s.ay, s.az);
    let list = adj.get(kA);
    if (!list) {
      list = [];
      adj.set(kA, list);
    }
    list.push(i);
  }

  const projectPt = (x: number, y: number, z: number): PolyPoint2D => {
    const dx = x - _planeOrigin.x;
    const dy = y - _planeOrigin.y;
    const dz = z - _planeOrigin.z;
    return {
      x,
      y,
      z,
      u: dx * _tangent.x + dy * _tangent.y + dz * _tangent.z,
      v: dx * _bitangent.x + dy * _bitangent.y + dz * _bitangent.z,
    };
  };

  const loops: PolyPoint2D[][] = [];

  for (let startIdx = 0; startIdx < segments.length; startIdx++) {
    if (used[startIdx]) continue;
    used[startIdx] = 1;

    const firstSeg = segments[startIdx];
    const loop: PolyPoint2D[] = [projectPt(firstSeg.ax, firstSeg.ay, firstSeg.az)];
    let curX = firstSeg.bx;
    let curY = firstSeg.by;
    let curZ = firstSeg.bz;
    const startKey = pointKey(firstSeg.ax, firstSeg.ay, firstSeg.az);

    let safety = segments.length + 2;
    while (safety-- > 0) {
      const curKey = pointKey(curX, curY, curZ);
      if (curKey === startKey && loop.length >= 3) {
        break;
      }
      loop.push(projectPt(curX, curY, curZ));

      const candidates = adj.get(curKey);
      let nextIdx = -1;
      if (candidates) {
        for (let c = 0; c < candidates.length; c++) {
          const ci = candidates[c];
          if (!used[ci]) {
            nextIdx = ci;
            break;
          }
        }
      }

      if (nextIdx === -1) {
        // Fallback nearest unused start point within small tolerance
        let bestDist = 1e-4;
        for (let sIdx = 0; sIdx < segments.length; sIdx++) {
          if (used[sIdx]) continue;
          const seg = segments[sIdx];
          const dx = seg.ax - curX;
          const dy = seg.ay - curY;
          const dz = seg.az - curZ;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < bestDist) {
            bestDist = d2;
            nextIdx = sIdx;
          }
        }
      }

      if (nextIdx === -1) break;
      used[nextIdx] = 1;
      const nextSeg = segments[nextIdx];
      curX = nextSeg.bx;
      curY = nextSeg.by;
      curZ = nextSeg.bz;
    }

    if (loop.length >= 3) {
      loops.push(loop);
    }
  }

  return loops;
}

function triangulateCapLoops(
  loops: PolyPoint2D[][],
  plane: THREE.Plane,
  capNormalSign: 1 | -1,
  capGroup: number,
  uvScale: number,
  targetTriangles: TriangleData[]
): void {
  if (loops.length === 0) return;

  const outers: PolyPoint2D[][] = [];
  const holes: PolyPoint2D[][] = [];

  for (let i = 0; i < loops.length; i++) {
    const area = signedArea2D(loops[i]);
    if (Math.abs(area) < 1e-10) continue;
    // Note: in our 2D basis (tangent x bitangent = +plane.normal),
    // segments oriented for positive-side boundary flow CW or CCW depending on sign
    if (area > 0) {
      outers.push(loops[i]);
    } else {
      holes.push(loops[i]);
    }
  }

  // If no positive-area loops (e.g. winding inverted), treat all as outers
  if (outers.length === 0 && holes.length > 0) {
    for (let i = 0; i < holes.length; i++) {
      const rev = holes[i].slice().reverse();
      outers.push(rev);
    }
    holes.length = 0;
  }

  // Bridge holes into their containing outer polygon
  for (let h = 0; h < holes.length; h++) {
    const hole = holes[h];
    const probe = hole[0];
    let parentIdx = -1;
    for (let o = 0; o < outers.length; o++) {
      if (pointInPoly2D(probe.u, probe.v, outers[o])) {
        parentIdx = o;
        break;
      }
    }
    if (parentIdx === -1) {
      outers.push(hole.slice().reverse());
      continue;
    }

    const outer = outers[parentIdx];
    // Find rightmost vertex of hole and closest visible vertex in outer
    let hMaxIdx = 0;
    for (let k = 1; k < hole.length; k++) {
      if (hole[k].u > hole[hMaxIdx].u) hMaxIdx = k;
    }
    const hp = hole[hMaxIdx];
    let bestOuterIdx = 0;
    let bestDistSq = Infinity;
    for (let k = 0; k < outer.length; k++) {
      const op = outer[k];
      const du = op.u - hp.u;
      const dv = op.v - hp.v;
      const d2 = du * du + dv * dv;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestOuterIdx = k;
      }
    }

    const merged: PolyPoint2D[] = [];
    for (let k = 0; k <= bestOuterIdx; k++) merged.push(outer[k]);
    for (let k = 0; k < hole.length; k++) merged.push(hole[(hMaxIdx + k) % hole.length]);
    merged.push(hole[hMaxIdx]);
    for (let k = bestOuterIdx; k < outer.length; k++) merged.push(outer[k]);
    outers[parentIdx] = merged;
  }

  const nx = plane.normal.x * capNormalSign;
  const ny = plane.normal.y * capNormalSign;
  const nz = plane.normal.z * capNormalSign;

  for (let o = 0; o < outers.length; o++) {
    const tris = earClip2D(outers[o]);
    for (let t = 0; t < tris.length; t++) {
      const [p0, p1, p2] = tris[t];
      // Check triangle orientation relative to cap normal
      const e1x = p1.x - p0.x;
      const e1y = p1.y - p0.y;
      const e1z = p1.z - p0.z;
      const e2x = p2.x - p0.x;
      const e2y = p2.y - p0.y;
      const e2z = p2.z - p0.z;
      const cx = e1y * e2z - e1z * e2y;
      const cy = e1z * e2x - e1x * e2z;
      const cz = e1x * e2y - e1y * e2x;
      const dot = cx * nx + cy * ny + cz * nz;

      const a = p0;
      const b = dot >= 0 ? p1 : p2;
      const c = dot >= 0 ? p2 : p1;

      targetTriangles.push({
        ax: a.x, ay: a.y, az: a.z,
        bx: b.x, by: b.y, bz: b.z,
        cx: c.x, cy: c.y, cz: c.z,
        nax: nx, nay: ny, naz: nz,
        nbx: nx, nby: ny, nbz: nz,
        ncx: nx, ncy: ny, ncz: nz,
        uax: a.u * uvScale, uay: a.v * uvScale,
        ubx: b.u * uvScale, uby: b.v * uvScale,
        ucx: c.u * uvScale, ucy: c.v * uvScale,
        group: capGroup,
      });
    }
  }
}

export function sliceTriangleSoup(
  triangles: TriangleData[],
  plane: THREE.Plane,
  options?: MeshSliceOptions
): {
  positive: TriangleData[];
  negative: TriangleData[];
  cutSegmentCount: number;
  capLoopCount: number;
} {
  const eps = options?.planeEpsilon ?? 1e-6;
  const uvScale = options?.capUvScale ?? 1;
  const capGroup = options?.capGroupIndex ?? 1;

  const positive: TriangleData[] = [];
  const negative: TriangleData[] = [];
  const cutSegments: CutSegment[] = [];

  const nx = plane.normal.x;
  const ny = plane.normal.y;
  const nz = plane.normal.z;
  const pc = plane.constant;

  const interp = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    nax: number, nay: number, naz: number,
    nbx: number, nby: number, nbz: number,
    uax: number, uay: number,
    ubx: number, uby: number,
    t: number
  ) => {
    const px = ax + (bx - ax) * t;
    const py = ay + (by - ay) * t;
    const pz = az + (bz - az) * t;
    let rnx = nax + (nbx - nax) * t;
    let rny = nay + (nby - nay) * t;
    let rnz = naz + (nbz - naz) * t;
    const l = Math.hypot(rnx, rny, rnz);
    if (l > 1e-8) {
      rnx /= l;
      rny /= l;
      rnz /= l;
    }
    return {
      x: px, y: py, z: pz,
      nx: rnx, ny: rny, nz: rnz,
      u: uax + (ubx - uax) * t,
      v: uay + (uby - uay) * t,
    };
  };

  for (let i = 0; i < triangles.length; i++) {
    const tri = triangles[i];
    const da = nx * tri.ax + ny * tri.ay + nz * tri.az + pc;
    const db = nx * tri.bx + ny * tri.by + nz * tri.bz + pc;
    const dc = nx * tri.cx + ny * tri.cy + nz * tri.cz + pc;

    const posA = da >= -eps;
    const posB = db >= -eps;
    const posC = dc >= -eps;

    const negA = da <= eps;
    const negB = db <= eps;
    const negC = dc <= eps;

    if (posA && posB && posC) {
      positive.push(tri);
      continue;
    }
    if (negA && negB && negC) {
      negative.push(tri);
      continue;
    }

    // Rotate triangle vertices so the isolated vertex is at index 0
    const countPos = (da >= 0 ? 1 : 0) + (db >= 0 ? 1 : 0) + (dc >= 0 ? 1 : 0);
    let ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number;
    let nax: number, nay: number, naz: number, nbx: number, nby: number, nbz: number, ncx: number, ncy: number, ncz: number;
    let uax: number, uay: number, ubx: number, uby: number, ucx: number, ucy: number;
    let d0: number, d1: number, d2: number;
    let soloIsPos = false;

    if (countPos === 1) {
      soloIsPos = true;
      if (da >= 0) {
        ax = tri.ax; ay = tri.ay; az = tri.az; bx = tri.bx; by = tri.by; bz = tri.bz; cx = tri.cx; cy = tri.cy; cz = tri.cz;
        nax = tri.nax; nay = tri.nay; naz = tri.naz; nbx = tri.nbx; nby = tri.nby; nbz = tri.nbz; ncx = tri.ncx; ncy = tri.ncy; ncz = tri.ncz;
        uax = tri.uax; uay = tri.uay; ubx = tri.ubx; uby = tri.uby; ucx = tri.ucx; ucy = tri.ucy;
        d0 = da; d1 = db; d2 = dc;
      } else if (db >= 0) {
        ax = tri.bx; ay = tri.by; az = tri.bz; bx = tri.cx; by = tri.cy; bz = tri.cz; cx = tri.ax; cy = tri.ay; cz = tri.az;
        nax = tri.nbx; nay = tri.nby; naz = tri.nbz; nbx = tri.ncx; nby = tri.ncy; nbz = tri.ncz; ncx = tri.nax; ncy = tri.nay; ncz = tri.naz;
        uax = tri.ubx; uay = tri.uby; ubx = tri.ucx; uby = tri.ucy; ucx = tri.uax; ucy = tri.uay;
        d0 = db; d1 = dc; d2 = da;
      } else {
        ax = tri.cx; ay = tri.cy; az = tri.cz; bx = tri.ax; by = tri.ay; bz = tri.az; cx = tri.bx; cy = tri.by; cz = tri.bz;
        nax = tri.ncx; nay = tri.ncy; naz = tri.ncz; nbx = tri.nax; nby = tri.nay; nbz = tri.naz; ncx = tri.nbx; ncy = tri.nby; ncz = tri.nbz;
        uax = tri.ucx; uay = tri.ucy; ubx = tri.uax; uby = tri.uay; ucx = tri.ubx; ucy = tri.uby;
        d0 = dc; d1 = da; d2 = db;
      }
    } else {
      soloIsPos = false;
      if (da < 0) {
        ax = tri.ax; ay = tri.ay; az = tri.az; bx = tri.bx; by = tri.by; bz = tri.bz; cx = tri.cx; cy = tri.cy; cz = tri.cz;
        nax = tri.nax; nay = tri.nay; naz = tri.naz; nbx = tri.nbx; nby = tri.nby; nbz = tri.nbz; ncx = tri.ncx; ncy = tri.ncy; ncz = tri.ncz;
        uax = tri.uax; uay = tri.uay; ubx = tri.ubx; uby = tri.uby; ucx = tri.ucx; ucy = tri.ucy;
        d0 = da; d1 = db; d2 = dc;
      } else if (db < 0) {
        ax = tri.bx; ay = tri.by; az = tri.bz; bx = tri.cx; by = tri.cy; bz = tri.cz; cx = tri.ax; cy = tri.ay; cz = tri.az;
        nax = tri.nbx; nay = tri.nby; naz = tri.nbz; nbx = tri.ncx; nby = tri.ncy; nbz = tri.ncz; ncx = tri.nax; ncy = tri.nay; ncz = tri.naz;
        uax = tri.ubx; uay = tri.uby; ubx = tri.ucx; uby = tri.ucy; ucx = tri.uax; ucy = tri.uay;
        d0 = db; d1 = dc; d2 = da;
      } else {
        ax = tri.cx; ay = tri.cy; az = tri.cz; bx = tri.ax; by = tri.ay; bz = tri.az; cx = tri.bx; cy = tri.by; cz = tri.bz;
        nax = tri.ncx; nay = tri.ncy; naz = tri.ncz; nbx = tri.nax; nby = tri.nay; nbz = tri.naz; ncx = tri.nbx; ncy = tri.nby; ncz = tri.nbz;
        uax = tri.ucx; uay = tri.ucy; ubx = tri.uax; uby = tri.uay; ucx = tri.ubx; ucy = tri.uby;
        d0 = dc; d1 = da; d2 = db;
      }
    }

    const tAB = d0 / (d0 - d1);
    const tAC = d0 / (d0 - d2);

    const pAB = interp(ax, ay, az, bx, by, bz, nax, nay, naz, nbx, nby, nbz, uax, uay, ubx, uby, tAB);
    const pAC = interp(ax, ay, az, cx, cy, cz, nax, nay, naz, ncx, ncy, ncz, uax, uay, ucx, ucy, tAC);

    const soloTri: TriangleData = {
      ax, ay, az,
      bx: pAB.x, by: pAB.y, bz: pAB.z,
      cx: pAC.x, cy: pAC.y, cz: pAC.z,
      nax, nay, naz,
      nbx: pAB.nx, nby: pAB.ny, nbz: pAB.nz,
      ncx: pAC.nx, ncy: pAC.ny, ncz: pAC.nz,
      uax, uay,
      ubx: pAB.u, uby: pAB.v,
      ucx: pAC.u, ucy: pAC.v,
      group: tri.group,
    };

    const quadTri1: TriangleData = {
      ax: pAB.x, ay: pAB.y, az: pAB.z,
      bx, by, bz,
      cx, cy, cz,
      nax: pAB.nx, nay: pAB.ny, naz: pAB.nz,
      nbx, nby, nbz,
      ncx, ncy, ncz,
      uax: pAB.u, uay: pAB.v,
      ubx, uby,
      ucx, ucy,
      group: tri.group,
    };

    const quadTri2: TriangleData = {
      ax: pAB.x, ay: pAB.y, az: pAB.z,
      bx: cx, by: cy, bz: cz,
      cx: pAC.x, cy: pAC.y, cz: pAC.z,
      nax: pAB.nx, nay: pAB.ny, naz: pAB.nz,
      nbx: ncx, nby: ncy, nbz: ncz,
      ncx: pAC.nx, ncy: pAC.ny, ncz: pAC.nz,
      uax: pAB.u, uay: pAB.v,
      ubx: ucx, uby: ucy,
      ucx: pAC.u, ucy: pAC.v,
      group: tri.group,
    };

    if (soloIsPos) {
      positive.push(soloTri);
      negative.push(quadTri1, quadTri2);
      cutSegments.push({
        ax: pAB.x, ay: pAB.y, az: pAB.z,
        bx: pAC.x, by: pAC.y, bz: pAC.z,
      });
    } else {
      negative.push(soloTri);
      positive.push(quadTri1, quadTri2);
      cutSegments.push({
        ax: pAC.x, ay: pAC.y, az: pAC.z,
        bx: pAB.x, by: pAB.y, bz: pAB.z,
      });
    }
  }

  let capLoopCount = 0;
  if (cutSegments.length >= 3) {
    buildPlaneBasis(plane);
    const loops = buildLoopsFromSegments(cutSegments);
    capLoopCount = loops.length;
    if (positive.length > 0) {
      triangulateCapLoops(loops, plane, -1, capGroup, uvScale, positive);
    }
    if (negative.length > 0) {
      triangulateCapLoops(loops, plane, 1, capGroup, uvScale, negative);
    }
  }

  return {
    positive,
    negative,
    cutSegmentCount: cutSegments.length,
    capLoopCount,
  };
}

export function sliceGeometry(
  geometry: THREE.BufferGeometry,
  plane: THREE.Plane,
  options?: MeshSliceOptions
): MeshSliceResult {
  const soup = extractTriangleSoup(geometry, options?.exteriorGroupIndex ?? 0);
  const { positive: posSoup, negative: negSoup, cutSegmentCount, capLoopCount } =
    sliceTriangleSoup(soup, plane, options);

  const finalizeHalf = (
    halfSoup: TriangleData[],
    colliderId?: string
  ): MeshHalfResult | null => {
    if (halfSoup.length === 0) return null;
    const metrics = computeSoupMetrics(halfSoup);
    const offset = options?.recenterOrigin ? metrics.centroid : undefined;
    const halfGeom = buildBufferGeometryFromSoup(halfSoup, offset);
    if (options?.colliderAdapter && colliderId) {
      options.colliderAdapter.rebuildMeshCollider(colliderId, halfGeom);
    }
    return {
      geometry: halfGeom,
      volume: metrics.volume,
      centroid: metrics.centroid,
      bounds: metrics.bounds,
      triangleCount: halfSoup.length,
    };
  };

  return {
    positive: finalizeHalf(posSoup, options?.positiveColliderId),
    negative: finalizeHalf(negSoup, options?.negativeColliderId),
    cutSegmentCount,
    capLoopCount,
  };
}
