import * as THREE from 'three';

export interface OBB3D {
  center: THREE.Vector3;
  axes: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  halfExtents: THREE.Vector3;
}

export interface PlanarGraphNode {
  id: number;
  x: number;
  z: number;
}

export interface PlanarGraphEdge {
  a: number;
  b: number;
  length: number;
  isMst: boolean;
}

export interface PlanarGraphResult {
  nodes: PlanarGraphNode[];
  edges: PlanarGraphEdge[];
  filletSegments: Array<{ points: THREE.Vector3[] }>;
}

export interface TransformSocket {
  id: string;
  position: THREE.Vector3;
  normal: THREE.Vector3;
  roll?: number;
  tagMask: number;
}

export interface SocketPlacementResult {
  matchedHostSocket: TransformSocket;
  matchedPartSocket: TransformSocket;
  worldPosition: THREE.Vector3;
  worldQuaternion: THREE.Quaternion;
  fitsWithoutOverlap: boolean;
}

const _tmpV = new THREE.Vector3();
const _tmpQ = new THREE.Quaternion();
const _partMat = new THREE.Matrix4();
const _rollQ = new THREE.Quaternion();
const _invQ = new THREE.Quaternion();
const _hostBasis = new THREE.Matrix4();
const _partBasis = new THREE.Matrix4();

function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  if (s === 0) s = 0x1234567;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function splitOBBByRatio(
  obb: OBB3D,
  axisIndex: 0 | 1 | 2,
  ratio: number,
  gap = 0
): [OBB3D, OBB3D] {
  const r = THREE.MathUtils.clamp(ratio, 0.05, 0.95);
  const fullSpan =
    (axisIndex === 0
      ? obb.halfExtents.x
      : axisIndex === 1
        ? obb.halfExtents.y
        : obb.halfExtents.z) * 2;
  const usable = Math.max(1e-4, fullSpan - gap);
  const spanA = usable * r;
  const spanB = usable * (1 - r);

  const axis = obb.axes[axisIndex];
  const centerA = obb.center
    .clone()
    .addScaledVector(axis, -fullSpan * 0.5 + spanA * 0.5);
  const centerB = obb.center
    .clone()
    .addScaledVector(axis, fullSpan * 0.5 - spanB * 0.5);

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
      halfExtents: extA,
    },
    {
      center: centerB,
      axes: [obb.axes[0].clone(), obb.axes[1].clone(), obb.axes[2].clone()],
      halfExtents: extB,
    },
  ];
}

export function insetPolygon2D(
  polygon: THREE.Vector2[],
  inset: number
): THREE.Vector2[] {
  const n = polygon.length;
  if (n < 3) return [];

  // Ensure CCW orientation
  let signedArea = 0;
  for (let i = 0; i < n; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % n];
    signedArea += a.x * b.y - b.x * a.y;
  }
  const ccwSign = signedArea >= 0 ? 1 : -1;

  const result: THREE.Vector2[] = [];
  for (let i = 0; i < n; i++) {
    const prev = polygon[(i - 1 + n) % n];
    const curr = polygon[i];
    const next = polygon[(i + 1) % n];

    const e1x = curr.x - prev.x;
    const e1y = curr.y - prev.y;
    const l1 = Math.hypot(e1x, e1y) || 1;
    const n1x = (-e1y / l1) * ccwSign;
    const n1y = (e1x / l1) * ccwSign;

    const e2x = next.x - curr.x;
    const e2y = next.y - curr.y;
    const l2 = Math.hypot(e2x, e2y) || 1;
    const n2x = (-e2y / l2) * ccwSign;
    const n2y = (e2x / l2) * ccwSign;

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

export function extrudeProfileWithCap(
  polygon: THREE.Vector2[],
  height: number,
  bevel = 0
): THREE.BufferGeometry {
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
    steps: 1,
  });
  // Rotate so extrusion axis +Z maps to +Y
  geo.rotateX(-Math.PI * 0.5);
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export function generatePlanarGraph(
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number },
  options?: {
    cols?: number;
    rows?: number;
    jitter?: number;
    loopProbability?: number;
    filletRadius?: number;
    seed?: number;
  }
): PlanarGraphResult {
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

  const nodes: PlanarGraphNode[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const jx = (rng() - 0.5) * 2 * jitter * cellW;
      const jz = (rng() - 0.5) * 2 * jitter * cellD;
      nodes.push({
        id: r * cols + c,
        x: bounds.minX + c * cellW + jx,
        z: bounds.minZ + r * cellD + jz,
      });
    }
  }

  // Candidate grid + diagonal edges
  const candidates: Array<{ a: number; b: number; length: number }> = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (c + 1 < cols) {
        const b = idx + 1;
        candidates.push({
          a: idx,
          b,
          length: Math.hypot(nodes[b].x - nodes[idx].x, nodes[b].z - nodes[idx].z),
        });
      }
      if (r + 1 < rows) {
        const b = idx + cols;
        candidates.push({
          a: idx,
          b,
          length: Math.hypot(nodes[b].x - nodes[idx].x, nodes[b].z - nodes[idx].z),
        });
      }
    }
  }

  candidates.sort((u, v) => u.length - v.length);

  // Kruskal MST
  const parent = nodes.map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };

  const edges: PlanarGraphEdge[] = [];
  const adj: number[][] = nodes.map(() => []);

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

  // Generate corner fillet curve segments at degree-2+ junctions
  const filletSegments: Array<{ points: THREE.Vector3[] }> = [];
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
        center.x + ((nA.x - center.x) / dA) * rUse,
        0,
        center.z + ((nA.z - center.z) / dA) * rUse
      );
      const pC = new THREE.Vector3(center.x, 0, center.z);
      const pB = new THREE.Vector3(
        center.x + ((nB.x - center.x) / dB) * rUse,
        0,
        center.z + ((nB.z - center.z) / dB) * rUse
      );
      const curve = new THREE.QuadraticBezierCurve3(pA, pC, pB);
      filletSegments.push({ points: curve.getPoints(6) });
    }
  }

  return { nodes, edges, filletSegments };
}

function makeSocketFrame(normal: THREE.Vector3, roll = 0): THREE.Quaternion {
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

export function solveSocketAttachment(
  hostSockets: TransformSocket[],
  partSockets: TransformSocket[],
  partLocalBounds: THREE.Box3,
  occupiedWorldBounds: THREE.Box3[]
): SocketPlacementResult | null {
  for (let h = 0; h < hostSockets.length; h++) {
    const hs = hostSockets[h];
    for (let p = 0; p < partSockets.length; p++) {
      const ps = partSockets[p];
      if ((hs.tagMask & ps.tagMask) === 0) continue;

      // Align part socket's outward normal opposite to host socket's outward normal
      const hostQ = makeSocketFrame(hs.normal, hs.roll ?? 0);
      const oppNormal = ps.normal.clone().negate();
      const partSocketQ = makeSocketFrame(oppNormal, ps.roll ?? 0);
      _invQ.copy(partSocketQ).invert();
      const worldQ = new THREE.Quaternion().multiplyQuaternions(hostQ, _invQ).normalize();

      _tmpV.copy(ps.position).applyQuaternion(worldQ);
      const worldPos = hs.position.clone().sub(_tmpV);

      // Compute transformed part AABB and check against occupied bounds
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
          fitsWithoutOverlap: true,
        };
      }
    }
  }
  return null;
}

void _tmpQ;
void _partBasis;
