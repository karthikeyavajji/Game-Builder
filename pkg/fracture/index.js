// src/fracture/index.ts
import * as THREE2 from "three";

// src/mesh-slice/index.ts
import * as THREE from "three";
var _v0 = new THREE.Vector3();
var _v1 = new THREE.Vector3();
var _v2 = new THREE.Vector3();
var _n0 = new THREE.Vector3();
var _n1 = new THREE.Vector3();
var _n2 = new THREE.Vector3();
var _e1 = new THREE.Vector3();
var _e2 = new THREE.Vector3();
var _faceNormal = new THREE.Vector3();
var _tangent = new THREE.Vector3();
var _bitangent = new THREE.Vector3();
var _planeOrigin = new THREE.Vector3();
var _upRef = new THREE.Vector3();
function extractTriangleSoup(geometry, defaultGroup = 0) {
  const posAttr = geometry.getAttribute("position");
  if (!posAttr) return [];
  const normAttr = geometry.getAttribute("normal");
  const uvAttr = geometry.getAttribute("uv");
  const indexAttr = geometry.getIndex();
  const totalVerts = indexAttr ? indexAttr.count : posAttr.count;
  const triCount = Math.floor(totalVerts / 3);
  const groups = geometry.groups;
  const getGroupForTri = (triVertStart) => {
    if (!groups || groups.length === 0) return defaultGroup;
    for (let g = 0; g < groups.length; g++) {
      const grp = groups[g];
      if (triVertStart >= grp.start && triVertStart < grp.start + grp.count) {
        return grp.materialIndex ?? defaultGroup;
      }
    }
    return defaultGroup;
  };
  const out = [];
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
      ax: _v0.x,
      ay: _v0.y,
      az: _v0.z,
      bx: _v1.x,
      by: _v1.y,
      bz: _v1.z,
      cx: _v2.x,
      cy: _v2.y,
      cz: _v2.z,
      nax: _n0.x,
      nay: _n0.y,
      naz: _n0.z,
      nbx: _n1.x,
      nby: _n1.y,
      nbz: _n1.z,
      ncx: _n2.x,
      ncy: _n2.y,
      ncz: _n2.z,
      uax: u0x,
      uay: u0y,
      ubx: u1x,
      uby: u1y,
      ucx: u2x,
      ucy: u2y,
      group: getGroupForTri(i0)
    });
  }
  return out;
}
function computeSoupMetrics(triangles) {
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
    cz += tetVol6 * (t.az + t.bx * 0 + t.bz + t.cz);
  }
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
function buildBufferGeometryFromSoup(triangles, offset) {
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
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
function buildPlaneBasis(plane) {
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
function pointKey(x, y, z, scale = 2e3) {
  const ix = Math.round(x * scale);
  const iy = Math.round(y * scale);
  const iz = Math.round(z * scale);
  return `${ix},${iy},${iz}`;
}
function signedArea2D(pts) {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.u * b.v - b.u * a.v;
  }
  return area * 0.5;
}
function pointInTri2D(px, py, ax, ay, bx, by, cx, cy) {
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
function pointInPoly2D(u, v, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].u;
    const yi = poly[i].v;
    const xj = poly[j].u;
    const yj = poly[j].v;
    const intersect = yi > v !== yj > v && u < (xj - xi) * (v - yi) / (yj - yi + 1e-18) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}
function earClip2D(polygon) {
  const result = [];
  if (polygon.length < 3) return result;
  const pts = polygon.slice();
  if (signedArea2D(pts) < 0) {
    pts.reverse();
  }
  const cleaned = [];
  for (let i2 = 0; i2 < pts.length; i2++) {
    const curr = pts[i2];
    const prev = cleaned.length > 0 ? cleaned[cleaned.length - 1] : pts[pts.length - 1];
    const du = curr.u - prev.u;
    const dv = curr.v - prev.v;
    if (du * du + dv * dv > 1e-12) {
      cleaned.push(curr);
    }
  }
  if (cleaned.length < 3) return result;
  const indices = [];
  for (let i2 = 0; i2 < cleaned.length; i2++) indices.push(i2);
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
function buildLoopsFromSegments(segments) {
  if (segments.length === 0) return [];
  const adj = /* @__PURE__ */ new Map();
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
  const projectPt = (x, y, z) => {
    const dx = x - _planeOrigin.x;
    const dy = y - _planeOrigin.y;
    const dz = z - _planeOrigin.z;
    return {
      x,
      y,
      z,
      u: dx * _tangent.x + dy * _tangent.y + dz * _tangent.z,
      v: dx * _bitangent.x + dy * _bitangent.y + dz * _bitangent.z
    };
  };
  const loops = [];
  for (let startIdx = 0; startIdx < segments.length; startIdx++) {
    if (used[startIdx]) continue;
    used[startIdx] = 1;
    const firstSeg = segments[startIdx];
    const loop = [projectPt(firstSeg.ax, firstSeg.ay, firstSeg.az)];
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
function triangulateCapLoops(loops, plane, capNormalSign, capGroup, uvScale, targetTriangles) {
  if (loops.length === 0) return;
  const outers = [];
  const holes = [];
  for (let i = 0; i < loops.length; i++) {
    const area = signedArea2D(loops[i]);
    if (Math.abs(area) < 1e-10) continue;
    if (area > 0) {
      outers.push(loops[i]);
    } else {
      holes.push(loops[i]);
    }
  }
  if (outers.length === 0 && holes.length > 0) {
    for (let i = 0; i < holes.length; i++) {
      const rev = holes[i].slice().reverse();
      outers.push(rev);
    }
    holes.length = 0;
  }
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
    const merged = [];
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
        ax: a.x,
        ay: a.y,
        az: a.z,
        bx: b.x,
        by: b.y,
        bz: b.z,
        cx: c.x,
        cy: c.y,
        cz: c.z,
        nax: nx,
        nay: ny,
        naz: nz,
        nbx: nx,
        nby: ny,
        nbz: nz,
        ncx: nx,
        ncy: ny,
        ncz: nz,
        uax: a.u * uvScale,
        uay: a.v * uvScale,
        ubx: b.u * uvScale,
        uby: b.v * uvScale,
        ucx: c.u * uvScale,
        ucy: c.v * uvScale,
        group: capGroup
      });
    }
  }
}
function sliceTriangleSoup(triangles, plane, options) {
  const eps = options?.planeEpsilon ?? 1e-6;
  const uvScale = options?.capUvScale ?? 1;
  const capGroup = options?.capGroupIndex ?? 1;
  const positive = [];
  const negative = [];
  const cutSegments = [];
  const nx = plane.normal.x;
  const ny = plane.normal.y;
  const nz = plane.normal.z;
  const pc = plane.constant;
  const interp = (ax, ay, az, bx, by, bz, nax, nay, naz, nbx, nby, nbz, uax, uay, ubx, uby, t) => {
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
      x: px,
      y: py,
      z: pz,
      nx: rnx,
      ny: rny,
      nz: rnz,
      u: uax + (ubx - uax) * t,
      v: uay + (uby - uay) * t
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
    const countPos = (da >= 0 ? 1 : 0) + (db >= 0 ? 1 : 0) + (dc >= 0 ? 1 : 0);
    let ax, ay, az, bx, by, bz, cx, cy, cz;
    let nax, nay, naz, nbx, nby, nbz, ncx, ncy, ncz;
    let uax, uay, ubx, uby, ucx, ucy;
    let d0, d1, d2;
    let soloIsPos = false;
    if (countPos === 1) {
      soloIsPos = true;
      if (da >= 0) {
        ax = tri.ax;
        ay = tri.ay;
        az = tri.az;
        bx = tri.bx;
        by = tri.by;
        bz = tri.bz;
        cx = tri.cx;
        cy = tri.cy;
        cz = tri.cz;
        nax = tri.nax;
        nay = tri.nay;
        naz = tri.naz;
        nbx = tri.nbx;
        nby = tri.nby;
        nbz = tri.nbz;
        ncx = tri.ncx;
        ncy = tri.ncy;
        ncz = tri.ncz;
        uax = tri.uax;
        uay = tri.uay;
        ubx = tri.ubx;
        uby = tri.uby;
        ucx = tri.ucx;
        ucy = tri.ucy;
        d0 = da;
        d1 = db;
        d2 = dc;
      } else if (db >= 0) {
        ax = tri.bx;
        ay = tri.by;
        az = tri.bz;
        bx = tri.cx;
        by = tri.cy;
        bz = tri.cz;
        cx = tri.ax;
        cy = tri.ay;
        cz = tri.az;
        nax = tri.nbx;
        nay = tri.nby;
        naz = tri.nbz;
        nbx = tri.ncx;
        nby = tri.ncy;
        nbz = tri.ncz;
        ncx = tri.nax;
        ncy = tri.nay;
        ncz = tri.naz;
        uax = tri.ubx;
        uay = tri.uby;
        ubx = tri.ucx;
        uby = tri.ucy;
        ucx = tri.uax;
        ucy = tri.uay;
        d0 = db;
        d1 = dc;
        d2 = da;
      } else {
        ax = tri.cx;
        ay = tri.cy;
        az = tri.cz;
        bx = tri.ax;
        by = tri.ay;
        bz = tri.az;
        cx = tri.bx;
        cy = tri.by;
        cz = tri.bz;
        nax = tri.ncx;
        nay = tri.ncy;
        naz = tri.ncz;
        nbx = tri.nax;
        nby = tri.nay;
        nbz = tri.naz;
        ncx = tri.nbx;
        ncy = tri.nby;
        ncz = tri.nbz;
        uax = tri.ucx;
        uay = tri.ucy;
        ubx = tri.uax;
        uby = tri.uay;
        ucx = tri.ubx;
        ucy = tri.uby;
        d0 = dc;
        d1 = da;
        d2 = db;
      }
    } else {
      soloIsPos = false;
      if (da < 0) {
        ax = tri.ax;
        ay = tri.ay;
        az = tri.az;
        bx = tri.bx;
        by = tri.by;
        bz = tri.bz;
        cx = tri.cx;
        cy = tri.cy;
        cz = tri.cz;
        nax = tri.nax;
        nay = tri.nay;
        naz = tri.naz;
        nbx = tri.nbx;
        nby = tri.nby;
        nbz = tri.nbz;
        ncx = tri.ncx;
        ncy = tri.ncy;
        ncz = tri.ncz;
        uax = tri.uax;
        uay = tri.uay;
        ubx = tri.ubx;
        uby = tri.uby;
        ucx = tri.ucx;
        ucy = tri.ucy;
        d0 = da;
        d1 = db;
        d2 = dc;
      } else if (db < 0) {
        ax = tri.bx;
        ay = tri.by;
        az = tri.bz;
        bx = tri.cx;
        by = tri.cy;
        bz = tri.cz;
        cx = tri.ax;
        cy = tri.ay;
        cz = tri.az;
        nax = tri.nbx;
        nay = tri.nby;
        naz = tri.nbz;
        nbx = tri.ncx;
        nby = tri.ncy;
        nbz = tri.ncz;
        ncx = tri.nax;
        ncy = tri.nay;
        ncz = tri.naz;
        uax = tri.ubx;
        uay = tri.uby;
        ubx = tri.ucx;
        uby = tri.ucy;
        ucx = tri.uax;
        ucy = tri.uay;
        d0 = db;
        d1 = dc;
        d2 = da;
      } else {
        ax = tri.cx;
        ay = tri.cy;
        az = tri.cz;
        bx = tri.ax;
        by = tri.ay;
        bz = tri.az;
        cx = tri.bx;
        cy = tri.by;
        cz = tri.bz;
        nax = tri.ncx;
        nay = tri.ncy;
        naz = tri.ncz;
        nbx = tri.nax;
        nby = tri.nay;
        nbz = tri.naz;
        ncx = tri.nbx;
        ncy = tri.nby;
        ncz = tri.nbz;
        uax = tri.ucx;
        uay = tri.ucy;
        ubx = tri.uax;
        uby = tri.uay;
        ucx = tri.ubx;
        ucy = tri.uby;
        d0 = dc;
        d1 = da;
        d2 = db;
      }
    }
    const tAB = d0 / (d0 - d1);
    const tAC = d0 / (d0 - d2);
    const pAB = interp(ax, ay, az, bx, by, bz, nax, nay, naz, nbx, nby, nbz, uax, uay, ubx, uby, tAB);
    const pAC = interp(ax, ay, az, cx, cy, cz, nax, nay, naz, ncx, ncy, ncz, uax, uay, ucx, ucy, tAC);
    const soloTri = {
      ax,
      ay,
      az,
      bx: pAB.x,
      by: pAB.y,
      bz: pAB.z,
      cx: pAC.x,
      cy: pAC.y,
      cz: pAC.z,
      nax,
      nay,
      naz,
      nbx: pAB.nx,
      nby: pAB.ny,
      nbz: pAB.nz,
      ncx: pAC.nx,
      ncy: pAC.ny,
      ncz: pAC.nz,
      uax,
      uay,
      ubx: pAB.u,
      uby: pAB.v,
      ucx: pAC.u,
      ucy: pAC.v,
      group: tri.group
    };
    const quadTri1 = {
      ax: pAB.x,
      ay: pAB.y,
      az: pAB.z,
      bx,
      by,
      bz,
      cx,
      cy,
      cz,
      nax: pAB.nx,
      nay: pAB.ny,
      naz: pAB.nz,
      nbx,
      nby,
      nbz,
      ncx,
      ncy,
      ncz,
      uax: pAB.u,
      uay: pAB.v,
      ubx,
      uby,
      ucx,
      ucy,
      group: tri.group
    };
    const quadTri2 = {
      ax: pAB.x,
      ay: pAB.y,
      az: pAB.z,
      bx: cx,
      by: cy,
      bz: cz,
      cx: pAC.x,
      cy: pAC.y,
      cz: pAC.z,
      nax: pAB.nx,
      nay: pAB.ny,
      naz: pAB.nz,
      nbx: ncx,
      nby: ncy,
      nbz: ncz,
      ncx: pAC.nx,
      ncy: pAC.ny,
      ncz: pAC.nz,
      uax: pAB.u,
      uay: pAB.v,
      ubx: ucx,
      uby: ucy,
      ucx: pAC.u,
      ucy: pAC.v,
      group: tri.group
    };
    if (soloIsPos) {
      positive.push(soloTri);
      negative.push(quadTri1, quadTri2);
      cutSegments.push({
        ax: pAB.x,
        ay: pAB.y,
        az: pAB.z,
        bx: pAC.x,
        by: pAC.y,
        bz: pAC.z
      });
    } else {
      negative.push(soloTri);
      positive.push(quadTri1, quadTri2);
      cutSegments.push({
        ax: pAC.x,
        ay: pAC.y,
        az: pAC.z,
        bx: pAB.x,
        by: pAB.y,
        bz: pAB.z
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
    capLoopCount
  };
}

// src/fracture/index.ts
var _plane = new THREE2.Plane();
var _normal = new THREE2.Vector3();
var _mid = new THREE2.Vector3();
var _diff = new THREE2.Vector3();
var _tmpVec = new THREE2.Vector3();
var _tmpQuat = new THREE2.Quaternion();
var _axis = new THREE2.Vector3();
function createPrng(seed) {
  let state = seed >>> 0;
  if (state === 0) state = 1831565813;
  return () => {
    state = state + 1831565813 | 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function generateVoronoiSites(bounds, count, seed, impactPoint, impactBias = 0.65) {
  const rng = createPrng(seed);
  const size = new THREE2.Vector3();
  const min = bounds.min;
  bounds.getSize(size);
  const sites = [];
  const margin = 0.04;
  const maxDim = Math.max(size.x, size.y, size.z, 1e-3);
  for (let i = 0; i < count; i++) {
    const p = new THREE2.Vector3(
      min.x + (margin + rng() * (1 - 2 * margin)) * size.x,
      min.y + (margin + rng() * (1 - 2 * margin)) * size.y,
      min.z + (margin + rng() * (1 - 2 * margin)) * size.z
    );
    if (impactPoint && i < Math.ceil(count * impactBias)) {
      const r = Math.pow(rng(), 2.1) * maxDim * 0.45;
      const theta = rng() * Math.PI * 2;
      const phi = Math.acos(2 * rng() - 1);
      const sinPhi = Math.sin(phi);
      p.set(
        impactPoint.x + r * sinPhi * Math.cos(theta),
        impactPoint.y + r * Math.cos(phi),
        impactPoint.z + r * sinPhi * Math.sin(theta)
      );
      p.clamp(bounds.min, bounds.max);
    }
    let tooClose = false;
    for (let j = 0; j < sites.length; j++) {
      if (sites[j].distanceToSquared(p) < 1e-6) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) {
      p.x += (rng() - 0.5) * 0.05 * size.x;
      p.y += (rng() - 0.5) * 0.05 * size.y;
      p.z += (rng() - 0.5) * 0.05 * size.z;
    }
    sites.push(p);
  }
  return sites;
}
function aabbOutsideHalfSpace(bounds, plane) {
  const nx = plane.normal.x;
  const ny = plane.normal.y;
  const nz = plane.normal.z;
  const px = nx >= 0 ? bounds.max.x : bounds.min.x;
  const py = ny >= 0 ? bounds.max.y : bounds.min.y;
  const pz = nz >= 0 ? bounds.max.z : bounds.min.z;
  return nx * px + ny * py + nz * pz + plane.constant <= -1e-6;
}
function fractureGeometry(geometry, options) {
  const shardCount = Math.max(2, options?.shardCount ?? 12);
  const density = options?.density ?? 2400;
  const seed = options?.seed ?? 1337;
  const capGroupIndex = options?.capGroupIndex ?? 1;
  const exteriorGroupIndex = options?.exteriorGroupIndex ?? 0;
  const capUvScale = options?.capUvScale ?? 1;
  geometry.computeBoundingBox();
  const baseBounds = geometry.boundingBox ? geometry.boundingBox.clone() : new THREE2.Box3();
  const baseSoup = extractTriangleSoup(geometry, exteriorGroupIndex);
  if (baseSoup.length === 0 || baseBounds.isEmpty()) {
    return { shards: [], anchorIds: [] };
  }
  const sites = generateVoronoiSites(
    baseBounds,
    shardCount,
    seed,
    options?.impactPoint,
    options?.impactBias ?? 0.65
  );
  const cells = [];
  for (let i = 0; i < sites.length; i++) {
    const si = sites[i];
    let cellSoup = baseSoup;
    let cellBounds = baseBounds.clone();
    const neighborPairs = /* @__PURE__ */ new Set();
    const others = [];
    for (let j = 0; j < sites.length; j++) {
      if (i === j) continue;
      others.push({ idx: j, distSq: si.distanceToSquared(sites[j]) });
    }
    others.sort((a, b) => a.distSq - b.distSq);
    for (let k = 0; k < others.length; k++) {
      const j = others[k].idx;
      const sj = sites[j];
      _diff.subVectors(sj, si);
      const len = _diff.length();
      if (len < 1e-8) continue;
      _normal.copy(_diff).divideScalar(len);
      _mid.addVectors(si, sj).multiplyScalar(0.5);
      _plane.setFromNormalAndCoplanarPoint(_normal, _mid);
      if (aabbOutsideHalfSpace(cellBounds, _plane)) continue;
      const sliced = sliceTriangleSoup(cellSoup, _plane, {
        capGroupIndex,
        capUvScale
      });
      if (sliced.negative.length === 0) {
        cellSoup = [];
        break;
      }
      if (sliced.cutSegmentCount > 0) {
        neighborPairs.add(j);
      }
      cellSoup = sliced.negative;
      const m = computeSoupMetrics(cellSoup);
      cellBounds = m.bounds;
    }
    if (cellSoup.length > 0) {
      const metrics = computeSoupMetrics(cellSoup);
      if (metrics.volume > 1e-7) {
        cells.push({
          siteIndex: i,
          soup: cellSoup,
          bounds: metrics.bounds,
          centroid: metrics.centroid,
          volume: metrics.volume,
          neighborPairs
        });
      }
    }
  }
  const siteToShardId = /* @__PURE__ */ new Map();
  for (let i = 0; i < cells.length; i++) {
    siteToShardId.set(cells[i].siteIndex, i);
  }
  const shards = [];
  const anchorIds = [];
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    const shardGeom = buildBufferGeometryFromSoup(cell.soup, cell.centroid);
    const localBounds = shardGeom.boundingBox ? shardGeom.boundingBox.clone() : new THREE2.Box3();
    const worldBounds = cell.bounds.clone();
    let anchored = false;
    if (options?.isAnchored) {
      anchored = options.isAnchored(worldBounds, cell.centroid);
    } else if (options?.anchorBox) {
      anchored = options.anchorBox.intersectsBox(worldBounds);
    } else if (options?.anchorPlane) {
      const dMin = options.anchorPlane.distanceToPoint(worldBounds.min);
      const dMax = options.anchorPlane.distanceToPoint(worldBounds.max);
      anchored = dMin <= 1e-3 || dMax <= 1e-3;
    }
    if (anchored) {
      anchorIds.push(i);
    }
    shards.push({
      id: i,
      geometry: shardGeom,
      centroid: cell.centroid,
      bounds: localBounds,
      volume: cell.volume,
      mass: Math.max(0.01, cell.volume * density),
      anchored,
      neighbors: []
    });
  }
  const adjSets = shards.map(() => /* @__PURE__ */ new Set());
  for (let i = 0; i < cells.length; i++) {
    const cellA = cells[i];
    const expandedA = cellA.bounds.clone().expandByScalar(0.01);
    for (const siteB of cellA.neighborPairs) {
      const j = siteToShardId.get(siteB);
      if (j === void 0 || j === i) continue;
      if (expandedA.intersectsBox(cells[j].bounds)) {
        adjSets[i].add(j);
        adjSets[j].add(i);
      }
    }
  }
  for (let i = 0; i < shards.length; i++) {
    shards[i].neighbors = Array.from(adjSets[i]);
  }
  if (options?.colliderAdapter && options.sourceColliderId) {
    options.colliderAdapter.removeCollider(options.sourceColliderId);
  }
  return { shards, anchorIds };
}
var FractureSystem = class {
  constructor(parentGroup, options) {
    this.shards = /* @__PURE__ */ new Map();
    this.queue = [];
    this.visited = /* @__PURE__ */ new Set();
    this.parentGroup = parentGroup;
    this.options = {
      maxActiveShards: options?.maxActiveShards ?? 64,
      maxTotalShards: options?.maxTotalShards ?? 128,
      gravity: options?.gravity ?? -9.81,
      restitution: options?.restitution ?? 0.25,
      friction: options?.friction ?? 0.72,
      sleepLinearThreshold: options?.sleepLinearThreshold ?? 0.08,
      sleepAngularThreshold: options?.sleepAngularThreshold ?? 0.12,
      sleepDelay: options?.sleepDelay ?? 0.8,
      fadeDuration: options?.fadeDuration ?? 0.6,
      colliderAdapter: options?.colliderAdapter
    };
  }
  addFracturedResult(result, materials, worldOrigin) {
    const added = [];
    const ox = worldOrigin ? worldOrigin.x : 0;
    const oy = worldOrigin ? worldOrigin.y : 0;
    const oz = worldOrigin ? worldOrigin.z : 0;
    for (let i = 0; i < result.shards.length; i++) {
      const s = result.shards[i];
      const mesh = new THREE2.Mesh(s.geometry, materials);
      mesh.position.set(s.centroid.x + ox, s.centroid.y + oy, s.centroid.z + oz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.parentGroup.add(mesh);
      s.geometry.computeBoundingSphere();
      const radius = s.geometry.boundingSphere ? s.geometry.boundingSphere.radius : 0.2;
      const state = {
        id: s.id,
        mesh,
        mass: s.mass,
        volume: s.volume,
        radius,
        anchored: s.anchored,
        broken: false,
        sleeping: true,
        sleepTimer: 0,
        age: 0,
        fading: false,
        fadeTimer: 0,
        velocity: new THREE2.Vector3(),
        angularVelocity: new THREE2.Vector3(),
        neighbors: s.neighbors.slice()
      };
      this.shards.set(s.id, state);
      added.push(state);
    }
    this.enforcePoolBudget();
    return added;
  }
  getShard(id) {
    return this.shards.get(id);
  }
  getAllShards() {
    return Array.from(this.shards.values());
  }
  breakShard(id, impulse, angularImpulse) {
    const shard = this.shards.get(id);
    if (!shard) return [];
    shard.broken = true;
    shard.anchored = false;
    shard.sleeping = false;
    shard.sleepTimer = 0;
    if (impulse) {
      shard.velocity.addScaledVector(impulse, 1 / Math.max(0.01, shard.mass));
    }
    if (angularImpulse) {
      shard.angularVelocity.add(angularImpulse);
    }
    this.options.colliderAdapter?.invalidateCollider(`shard_${id}`);
    return this.recomputeStructuralSupport();
  }
  applyRadialImpulse(impactWorldPoint, radius, impulseMagnitude, breakThreshold = 0.25) {
    const rSq = radius * radius;
    const newlyBroken = [];
    for (const shard of this.shards.values()) {
      const distSq = shard.mesh.position.distanceToSquared(impactWorldPoint);
      if (distSq > rSq) continue;
      const dist = Math.sqrt(distSq);
      const falloff = 1 - dist / Math.max(1e-4, radius);
      if (falloff <= 0) continue;
      if (falloff >= breakThreshold || !shard.anchored) {
        shard.broken = true;
        shard.anchored = false;
        shard.sleeping = false;
        shard.sleepTimer = 0;
        _tmpVec.subVectors(shard.mesh.position, impactWorldPoint);
        if (_tmpVec.lengthSq() < 1e-6) {
          _tmpVec.set(0, 1, 0);
        } else {
          _tmpVec.normalize();
        }
        const j = impulseMagnitude * falloff / Math.max(0.05, shard.mass);
        shard.velocity.addScaledVector(_tmpVec, j);
        shard.angularVelocity.set(
          (_tmpVec.z - _tmpVec.y) * falloff * 4,
          (_tmpVec.x - _tmpVec.z) * falloff * 4,
          (_tmpVec.y - _tmpVec.x) * falloff * 4
        );
        newlyBroken.push(shard.id);
      }
    }
    const detached = this.recomputeStructuralSupport();
    for (let i = 0; i < detached.length; i++) {
      if (!newlyBroken.includes(detached[i])) {
        newlyBroken.push(detached[i]);
      }
    }
    return newlyBroken;
  }
  recomputeStructuralSupport() {
    this.visited.clear();
    this.queue.length = 0;
    for (const shard of this.shards.values()) {
      if (shard.anchored && !shard.broken) {
        this.visited.add(shard.id);
        this.queue.push(shard.id);
      }
    }
    let head = 0;
    while (head < this.queue.length) {
      const curId = this.queue[head++];
      const cur = this.shards.get(curId);
      if (!cur) continue;
      for (let i = 0; i < cur.neighbors.length; i++) {
        const nbId = cur.neighbors[i];
        if (this.visited.has(nbId)) continue;
        const nb = this.shards.get(nbId);
        if (!nb || nb.broken) continue;
        this.visited.add(nbId);
        this.queue.push(nbId);
      }
    }
    const detachedIds = [];
    for (const shard of this.shards.values()) {
      if (!shard.broken && !this.visited.has(shard.id)) {
        shard.broken = true;
        shard.sleeping = false;
        shard.sleepTimer = 0;
        detachedIds.push(shard.id);
      }
    }
    return detachedIds;
  }
  update(dt, heightQuery) {
    const clampedDt = Math.min(dt, 0.05);
    let activeCount = 0;
    for (const shard of this.shards.values()) {
      shard.age += clampedDt;
      if (shard.fading) {
        shard.fadeTimer += clampedDt;
        const t = Math.min(1, shard.fadeTimer / this.options.fadeDuration);
        const s = Math.max(1e-3, 1 - t);
        shard.mesh.scale.setScalar(s);
        if (t >= 1) {
          this.removeShard(shard.id);
        }
        continue;
      }
      if (!shard.broken || shard.sleeping) continue;
      activeCount++;
      shard.velocity.y += this.options.gravity * clampedDt;
      shard.mesh.position.addScaledVector(shard.velocity, clampedDt);
      const angSpeed = shard.angularVelocity.length();
      if (angSpeed > 1e-5) {
        _axis.copy(shard.angularVelocity).divideScalar(angSpeed);
        _tmpQuat.setFromAxisAngle(_axis, angSpeed * clampedDt);
        shard.mesh.quaternion.premultiply(_tmpQuat).normalize();
      }
      const groundY = heightQuery ? heightQuery(shard.mesh.position.x, shard.mesh.position.z).height : 0;
      const minCenterY = groundY + shard.radius * 0.55;
      if (shard.mesh.position.y < minCenterY) {
        shard.mesh.position.y = minCenterY;
        if (shard.velocity.y < 0) {
          shard.velocity.y = -shard.velocity.y * this.options.restitution;
        }
        const damp = Math.max(0, 1 - this.options.friction * clampedDt * 8);
        shard.velocity.x *= damp;
        shard.velocity.z *= damp;
        shard.angularVelocity.multiplyScalar(damp);
      }
      const linSpeed = shard.velocity.length();
      if (linSpeed < this.options.sleepLinearThreshold && angSpeed < this.options.sleepAngularThreshold && shard.mesh.position.y <= minCenterY + 0.02) {
        shard.sleepTimer += clampedDt;
        if (shard.sleepTimer >= this.options.sleepDelay) {
          shard.sleeping = true;
          shard.velocity.set(0, 0, 0);
          shard.angularVelocity.set(0, 0, 0);
          this.options.colliderAdapter?.rebuildMeshCollider(
            `shard_${shard.id}`,
            shard.mesh.geometry
          );
        }
      } else {
        shard.sleepTimer = 0;
      }
    }
    if (activeCount > this.options.maxActiveShards || this.shards.size > this.options.maxTotalShards) {
      this.enforcePoolBudget();
    }
  }
  enforcePoolBudget() {
    if (this.shards.size <= this.options.maxTotalShards) return;
    const candidates = Array.from(this.shards.values()).filter((s) => s.broken && !s.fading).sort((a, b) => a.volume - b.volume || b.age - a.age);
    let excess = this.shards.size - this.options.maxTotalShards;
    for (let i = 0; i < candidates.length && excess > 0; i++) {
      candidates[i].fading = true;
      candidates[i].fadeTimer = 0;
      excess--;
    }
  }
  removeShard(id) {
    const shard = this.shards.get(id);
    if (!shard) return;
    this.parentGroup.remove(shard.mesh);
    shard.mesh.geometry.dispose();
    this.options.colliderAdapter?.removeCollider(`shard_${id}`);
    this.shards.delete(id);
  }
  dispose() {
    for (const id of Array.from(this.shards.keys())) {
      this.removeShard(id);
    }
  }
};
export {
  FractureSystem,
  fractureGeometry
};
//# sourceMappingURL=index.js.map
