// src/grammar-layout/index.ts
import * as THREE from "three";
var _tmpV = new THREE.Vector3();
var _partMat = new THREE.Matrix4();
var _rollQ = new THREE.Quaternion();
var _invQ = new THREE.Quaternion();
var _hostBasis = new THREE.Matrix4();
function createSeededRng(seed) {
  let s = seed >>> 0;
  if (s === 0) s = 19088743;
  return () => {
    s = s + 1831565813 | 0;
    let t = Math.imul(s ^ s >>> 15, 1 | s);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function splitOBBByRatio(obb, axisIndex, ratio, gap = 0) {
  const r = THREE.MathUtils.clamp(ratio, 0.05, 0.95);
  const fullSpan = (axisIndex === 0 ? obb.halfExtents.x : axisIndex === 1 ? obb.halfExtents.y : obb.halfExtents.z) * 2;
  const usable = Math.max(1e-4, fullSpan - gap);
  const spanA = usable * r;
  const spanB = usable * (1 - r);
  const axis = obb.axes[axisIndex];
  const centerA = obb.center.clone().addScaledVector(axis, -fullSpan * 0.5 + spanA * 0.5);
  const centerB = obb.center.clone().addScaledVector(axis, fullSpan * 0.5 - spanB * 0.5);
  const extA = obb.halfExtents.clone();
  const extB = obb.halfExtents.clone();
  if (axisIndex === 0) {
    extA.x = spanA * 0.5;
    extB.x = spanB * 0.5;
  } else if (axisIndex === 1) {
    extA.y = spanA * 0.5;
    extB.y = spanB * 0.5;
  } else {
    extA.z = spanA * 0.5;
    extB.z = spanB * 0.5;
  }
  return [
    {
      center: centerA,
      axes: [obb.axes[0].clone(), obb.axes[1].clone(), obb.axes[2].clone()],
      halfExtents: extA
    },
    {
      center: centerB,
      axes: [obb.axes[0].clone(), obb.axes[1].clone(), obb.axes[2].clone()],
      halfExtents: extB
    }
  ];
}
function insetPolygon2D(polygon, inset) {
  const n = polygon.length;
  if (n < 3) return [];
  let signedArea = 0;
  for (let i = 0; i < n; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % n];
    signedArea += a.x * b.y - b.x * a.y;
  }
  const ccwSign = signedArea >= 0 ? 1 : -1;
  const result = [];
  for (let i = 0; i < n; i++) {
    const prev = polygon[(i - 1 + n) % n];
    const curr = polygon[i];
    const next = polygon[(i + 1) % n];
    const e1x = curr.x - prev.x;
    const e1y = curr.y - prev.y;
    const l1 = Math.hypot(e1x, e1y) || 1;
    const n1x = -e1y / l1 * ccwSign;
    const n1y = e1x / l1 * ccwSign;
    const e2x = next.x - curr.x;
    const e2y = next.y - curr.y;
    const l2 = Math.hypot(e2x, e2y) || 1;
    const n2x = -e2y / l2 * ccwSign;
    const n2y = e2x / l2 * ccwSign;
    const bx = n1x + n2x;
    const by = n1y + n2y;
    const bLenSq = bx * bx + by * by;
    if (bLenSq < 1e-6) {
      result.push(new THREE.Vector2(curr.x + n1x * inset, curr.y + n1y * inset));
    } else {
      const denom = n1x * bx + n1y * by;
      const scale = Math.abs(denom) > 1e-4 ? inset / denom : inset;
      const clampedScale = THREE.MathUtils.clamp(scale, -Math.abs(inset) * 4, Math.abs(inset) * 4);
      result.push(new THREE.Vector2(curr.x + bx * clampedScale, curr.y + by * clampedScale));
    }
  }
  return result;
}
function clipPolygonHalfPlane2D(poly, px, py, nx, ny) {
  if (poly.length < 3) return [];
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const da = (a.x - px) * nx + (a.y - py) * ny;
    const db = (b.x - px) * nx + (b.y - py) * ny;
    const inA = da <= 1e-7;
    const inB = db <= 1e-7;
    if (inA && inB) {
      out.push(b.clone());
    } else if (inA && !inB) {
      const t = da / (da - db);
      out.push(new THREE.Vector2(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t));
    } else if (!inA && inB) {
      const t = da / (da - db);
      out.push(new THREE.Vector2(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t));
      out.push(b.clone());
    }
  }
  const cleaned = [];
  for (let i = 0; i < out.length; i++) {
    const cur = out[i];
    const prev = cleaned.length > 0 ? cleaned[cleaned.length - 1] : out[out.length - 1];
    if (cur.distanceToSquared(prev) > 1e-9) {
      cleaned.push(cur);
    }
  }
  return cleaned;
}
function partitionPolygonVoronoi(boundaryPolygon2D, sites, insetMargin = 0) {
  if (boundaryPolygon2D.length < 3 || sites.length === 0) return [];
  const cells = [];
  for (let i = 0; i < sites.length; i++) {
    const si = sites[i];
    let cellPoly = boundaryPolygon2D.map((p) => p.clone());
    for (let j = 0; j < sites.length; j++) {
      if (i === j || cellPoly.length < 3) continue;
      const sj = sites[j];
      const dx = sj.x - si.x;
      const dy = sj.y - si.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-7) continue;
      const mx = (si.x + sj.x) * 0.5;
      const my = (si.y + sj.y) * 0.5;
      cellPoly = clipPolygonHalfPlane2D(cellPoly, mx, my, dx / len, dy / len);
    }
    if (cellPoly.length >= 3) {
      const finalPoly = insetMargin > 0 ? insetPolygon2D(cellPoly, insetMargin) : cellPoly;
      if (finalPoly.length >= 3) {
        cells.push({
          site: si.clone(),
          siteIndex: i,
          polygon: finalPoly
        });
      }
    }
  }
  return cells;
}
function extrudeProfileWithCap(polygon, height, bevel = 0) {
  const shape = new THREE.Shape();
  if (polygon.length >= 3) {
    shape.moveTo(polygon[0].x, polygon[0].y);
    for (let i = 1; i < polygon.length; i++) {
      shape.lineTo(polygon[i].x, polygon[i].y);
    }
    shape.closePath();
  }
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, height),
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: bevel > 0 ? 2 : 1,
    steps: 1
  });
  geo.rotateX(-Math.PI * 0.5);
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}
function generatePlanarGraph(bounds, options) {
  const cols = Math.max(2, options?.cols ?? 5);
  const rows = Math.max(2, options?.rows ?? 5);
  const jitter = THREE.MathUtils.clamp(options?.jitter ?? 0.35, 0, 0.45);
  const loopProb = THREE.MathUtils.clamp(options?.loopProbability ?? 0.3, 0, 1);
  const filletR = options?.filletRadius ?? 0.8;
  const rng = createSeededRng(options?.seed ?? 77);
  const width = bounds.maxX - bounds.minX;
  const depth = bounds.maxZ - bounds.minZ;
  const cellW = width / (cols - 1);
  const cellD = depth / (rows - 1);
  const nodes = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const jx = (rng() - 0.5) * 2 * jitter * cellW;
      const jz = (rng() - 0.5) * 2 * jitter * cellD;
      nodes.push({
        id: r * cols + c,
        x: bounds.minX + c * cellW + jx,
        z: bounds.minZ + r * cellD + jz
      });
    }
  }
  const candidates = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (c + 1 < cols) {
        const b = idx + 1;
        candidates.push({
          a: idx,
          b,
          length: Math.hypot(nodes[b].x - nodes[idx].x, nodes[b].z - nodes[idx].z)
        });
      }
      if (r + 1 < rows) {
        const b = idx + cols;
        candidates.push({
          a: idx,
          b,
          length: Math.hypot(nodes[b].x - nodes[idx].x, nodes[b].z - nodes[idx].z)
        });
      }
    }
  }
  candidates.sort((u, v) => u.length - v.length);
  const parent = nodes.map((_, i) => i);
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const edges = [];
  const adj = nodes.map(() => []);
  for (let i = 0; i < candidates.length; i++) {
    const e = candidates[i];
    const ra = find(e.a);
    const rb = find(e.b);
    if (ra !== rb) {
      parent[ra] = rb;
      edges.push({ a: e.a, b: e.b, length: e.length, isMst: true });
      adj[e.a].push(e.b);
      adj[e.b].push(e.a);
    } else if (rng() < loopProb) {
      edges.push({ a: e.a, b: e.b, length: e.length, isMst: false });
      adj[e.a].push(e.b);
      adj[e.b].push(e.a);
    }
  }
  const filletSegments = [];
  for (let i = 0; i < nodes.length; i++) {
    const nbs = adj[i];
    if (nbs.length < 2) continue;
    const center = nodes[i];
    for (let k = 0; k < nbs.length - 1; k++) {
      const nA = nodes[nbs[k]];
      const nB = nodes[nbs[k + 1]];
      const dA = Math.hypot(nA.x - center.x, nA.z - center.z);
      const dB = Math.hypot(nB.x - center.x, nB.z - center.z);
      const rUse = Math.min(filletR, dA * 0.35, dB * 0.35);
      if (rUse < 0.05) continue;
      const pA = new THREE.Vector3(
        center.x + (nA.x - center.x) / dA * rUse,
        0,
        center.z + (nA.z - center.z) / dA * rUse
      );
      const pC = new THREE.Vector3(center.x, 0, center.z);
      const pB = new THREE.Vector3(
        center.x + (nB.x - center.x) / dB * rUse,
        0,
        center.z + (nB.z - center.z) / dB * rUse
      );
      const curve = new THREE.QuadraticBezierCurve3(pA, pC, pB);
      filletSegments.push({ points: curve.getPoints(6) });
    }
  }
  return { nodes, edges, filletSegments };
}
function createIntersectionFillets(graph, width, filletRadius = width * 0.45, segments = 6) {
  const halfW = Math.max(0.02, width * 0.5);
  const segs = Math.max(2, Math.floor(segments));
  const adj = graph.nodes.map(() => []);
  for (let i = 0; i < graph.edges.length; i++) {
    const e = graph.edges[i];
    adj[e.a].push(e.b);
    adj[e.b].push(e.a);
  }
  const results = [];
  for (let i = 0; i < graph.nodes.length; i++) {
    const nbs = adj[i];
    if (nbs.length < 2) continue;
    const center = graph.nodes[i];
    const dirs = nbs.map((nbId) => {
      const nb = graph.nodes[nbId];
      const dx = nb.x - center.x;
      const dz = nb.z - center.z;
      const len = Math.hypot(dx, dz) || 1;
      return {
        angle: Math.atan2(dz, dx),
        ux: dx / len,
        uz: dz / len,
        len
      };
    }).sort((a, b) => a.angle - b.angle);
    const outline = [];
    for (let k = 0; k < dirs.length; k++) {
      const d0 = dirs[k];
      const d1 = dirs[(k + 1) % dirs.length];
      const r0x = -d0.uz;
      const r0z = d0.ux;
      const l1x = d1.uz;
      const l1z = -d1.ux;
      const reach = Math.min(halfW + filletRadius, d0.len * 0.45, d1.len * 0.45);
      const pStart = new THREE.Vector2(
        center.x + d0.ux * reach + r0x * halfW,
        center.z + d0.uz * reach + r0z * halfW
      );
      const pEnd = new THREE.Vector2(
        center.x + d1.ux * reach + l1x * halfW,
        center.z + d1.uz * reach + l1z * halfW
      );
      const ctrl = new THREE.Vector2(
        center.x + (r0x + l1x) * halfW * 0.65,
        center.z + (r0z + l1z) * halfW * 0.65
      );
      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const mt = 1 - t;
        const px = mt * mt * pStart.x + 2 * mt * t * ctrl.x + t * t * pEnd.x;
        const pz = mt * mt * pStart.y + 2 * mt * t * ctrl.y + t * t * pEnd.y;
        outline.push(new THREE.Vector2(px, pz));
      }
    }
    const vertCount = outline.length + 1;
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    positions[0] = center.x;
    positions[1] = 0;
    positions[2] = center.z;
    normals[1] = 1;
    uvs[0] = 0.5;
    uvs[1] = 0.5;
    const invR = 1 / Math.max(0.01, halfW + filletRadius);
    for (let v = 0; v < outline.length; v++) {
      const pt = outline[v];
      const base = (v + 1) * 3;
      positions[base] = pt.x;
      positions[base + 1] = 0;
      positions[base + 2] = pt.y;
      normals[base + 1] = 1;
      uvs[(v + 1) * 2] = 0.5 + (pt.x - center.x) * invR * 0.5;
      uvs[(v + 1) * 2 + 1] = 0.5 + (pt.y - center.z) * invR * 0.5;
    }
    const indices = new Uint16Array(outline.length * 3);
    for (let v = 0; v < outline.length; v++) {
      const nextV = (v + 1) % outline.length;
      indices[v * 3] = 0;
      indices[v * 3 + 1] = nextV + 1;
      indices[v * 3 + 2] = v + 1;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    results.push({
      nodeId: center.id,
      geometry,
      outline
    });
  }
  return results;
}
function makeSocketFrame(normal, roll = 0) {
  const n = normal.clone().normalize();
  const upRef = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const right = new THREE.Vector3().crossVectors(upRef, n).normalize();
  const orthoUp = new THREE.Vector3().crossVectors(n, right).normalize();
  _hostBasis.makeBasis(right, orthoUp, n);
  const q = new THREE.Quaternion().setFromRotationMatrix(_hostBasis);
  if (roll !== 0) {
    _rollQ.setFromAxisAngle(n, roll);
    q.premultiply(_rollQ);
  }
  return q;
}
function solveSocketAttachment(hostSockets, partSockets, partLocalBounds, occupiedWorldBounds) {
  for (let h = 0; h < hostSockets.length; h++) {
    const hs = hostSockets[h];
    for (let p = 0; p < partSockets.length; p++) {
      const ps = partSockets[p];
      if ((hs.tagMask & ps.tagMask) === 0) continue;
      const hostQ = makeSocketFrame(hs.normal, hs.roll ?? 0);
      const oppNormal = ps.normal.clone().negate();
      const partSocketQ = makeSocketFrame(oppNormal, ps.roll ?? 0);
      _invQ.copy(partSocketQ).invert();
      const worldQ = new THREE.Quaternion().multiplyQuaternions(hostQ, _invQ).normalize();
      _tmpV.copy(ps.position).applyQuaternion(worldQ);
      const worldPos = hs.position.clone().sub(_tmpV);
      _partMat.compose(worldPos, worldQ, _tmpV.set(1, 1, 1));
      const worldBox = partLocalBounds.clone().applyMatrix4(_partMat);
      worldBox.expandByScalar(-0.01);
      let overlaps = false;
      for (let o = 0; o < occupiedWorldBounds.length; o++) {
        if (worldBox.intersectsBox(occupiedWorldBounds[o])) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) {
        return {
          matchedHostSocket: hs,
          matchedPartSocket: ps,
          worldPosition: worldPos,
          worldQuaternion: worldQ,
          fitsWithoutOverlap: true
        };
      }
    }
  }
  return null;
}
export {
  createIntersectionFillets,
  extrudeProfileWithCap,
  generatePlanarGraph,
  insetPolygon2D,
  partitionPolygonVoronoi,
  solveSocketAttachment,
  splitOBBByRatio
};
//# sourceMappingURL=index.js.map
