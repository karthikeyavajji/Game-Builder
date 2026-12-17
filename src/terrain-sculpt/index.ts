import * as THREE from 'three';
import type { ColliderSyncAdapter } from '../contracts/index.js';

export interface RadialDeformOptions {
  centerLocal: THREE.Vector3;
  radius: number;
  depth: number;
  rimHeight?: number;
  rimWidth?: number;
  roughnessNoise?: number;
  seed?: number;
  scorchColor?: THREE.Color;
  colorBlend?: number;
  createColorAttribute?: boolean;
  colliderAdapter?: ColliderSyncAdapter;
  chunkId?: string;
}

export interface PolylineTrenchOptions {
  pointsLocal: THREE.Vector3[];
  width: number;
  depth: number;
  bankHeight?: number;
  bankWidth?: number;
  smoothness?: number;
  scorchColor?: THREE.Color;
  colorBlend?: number;
  createColorAttribute?: boolean;
  colliderAdapter?: ColliderSyncAdapter;
  chunkId?: string;
}

export interface TerrainDeformResult {
  dirtyBox: THREE.Box3;
  modifiedVertexCount: number;
}

const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _p2 = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _fn = new THREE.Vector3();
const _accN = new THREE.Vector3();

function hashNoise2D(x: number, z: number, seed: number): number {
  const s = Math.sin(x * 12.9898 + z * 78.233 + seed * 37.719) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

function ensureColorAttribute(geometry: THREE.BufferGeometry): THREE.BufferAttribute | null {
  let colorAttr = geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
  if (colorAttr) return colorAttr;
  const posAttr = geometry.getAttribute('position');
  if (!posAttr) return null;
  const arr = new Float32Array(posAttr.count * 3);
  arr.fill(1);
  colorAttr = new THREE.BufferAttribute(arr, 3);
  geometry.setAttribute('color', colorAttr);
  return colorAttr;
}

function recomputeNormalsInDirtyBox(
  geometry: THREE.BufferGeometry,
  dirtyBox: THREE.Box3,
  margin: number
): void {
  const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
  let normAttr = geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
  if (!normAttr) {
    geometry.computeVertexNormals();
    return;
  }

  const indexAttr = geometry.getIndex();
  const minX = dirtyBox.min.x - margin;
  const maxX = dirtyBox.max.x + margin;
  const minZ = dirtyBox.min.z - margin;
  const maxZ = dirtyBox.max.z + margin;

  const dirtyVerts = new Set<number>();
  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vz = posAttr.getZ(i);
    if (vx >= minX && vx <= maxX && vz >= minZ && vz <= maxZ) {
      dirtyVerts.add(i);
    }
  }

  if (dirtyVerts.size === 0) return;

  const accum = new Map<number, [number, number, number]>();
  for (const vi of dirtyVerts) {
    accum.set(vi, [0, 0, 0]);
  }

  const triVertCount = indexAttr ? indexAttr.count : posAttr.count;
  const triCount = Math.floor(triVertCount / 3);

  for (let t = 0; t < triCount; t++) {
    const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
    const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;

    if (!dirtyVerts.has(i0) && !dirtyVerts.has(i1) && !dirtyVerts.has(i2)) {
      continue;
    }

    _p0.fromBufferAttribute(posAttr, i0);
    _p1.fromBufferAttribute(posAttr, i1);
    _p2.fromBufferAttribute(posAttr, i2);

    _e1.subVectors(_p1, _p0);
    _e2.subVectors(_p2, _p0);
    _fn.crossVectors(_e1, _e2);

    if (dirtyVerts.has(i0)) {
      const a = accum.get(i0)!;
      a[0] += _fn.x; a[1] += _fn.y; a[2] += _fn.z;
    }
    if (dirtyVerts.has(i1)) {
      const a = accum.get(i1)!;
      a[0] += _fn.x; a[1] += _fn.y; a[2] += _fn.z;
    }
    if (dirtyVerts.has(i2)) {
      const a = accum.get(i2)!;
      a[0] += _fn.x; a[1] += _fn.y; a[2] += _fn.z;
    }
  }

  for (const [vi, vec] of accum.entries()) {
    _accN.set(vec[0], vec[1], vec[2]);
    if (_accN.lengthSq() > 1e-12) {
      _accN.normalize();
      normAttr.setXYZ(vi, _accN.x, _accN.y, _accN.z);
    }
  }
  normAttr.needsUpdate = true;
}

export function applyRadialDeform(
  geometry: THREE.BufferGeometry,
  options: RadialDeformOptions
): TerrainDeformResult {
  const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  const dirtyBox = new THREE.Box3();
  if (!posAttr) {
    return { dirtyBox, modifiedVertexCount: 0 };
  }

  const radius = Math.max(1e-4, options.radius);
  const rimWidth = options.rimWidth ?? radius * 0.35;
  const rimHeight = options.rimHeight ?? Math.abs(options.depth) * 0.25;
  const outerRadius = radius + rimWidth;
  const outerSq = outerRadius * outerRadius;
  const noiseAmp = options.roughnessNoise ?? 0;
  const seed = options.seed ?? 1;

  const colorAttr =
    options.scorchColor !== undefined
      ? (options.createColorAttribute
          ? ensureColorAttribute(geometry)
          : (geometry.getAttribute('color') as THREE.BufferAttribute | undefined))
      : undefined;
  const colorBlend = options.colorBlend ?? 0.65;

  const cx = options.centerLocal.x;
  const cz = options.centerLocal.z;
  let modifiedVertexCount = 0;

  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vy = posAttr.getY(i);
    const vz = posAttr.getZ(i);

    const dx = vx - cx;
    const dz = vz - cz;
    const dSq = dx * dx + dz * dz;
    if (dSq > outerSq) continue;

    const d = Math.sqrt(dSq);
    let deltaY = 0;

    if (d <= radius) {
      const t = d / radius;
      // Smooth bowl depression
      const bowl = Math.cos(t * Math.PI * 0.5);
      deltaY -= options.depth * bowl * bowl;
    }

    if (rimHeight !== 0 && rimWidth > 1e-4) {
      const rimDist = Math.abs(d - radius);
      if (rimDist < rimWidth) {
        const u = 1 - rimDist / rimWidth;
        deltaY += rimHeight * (u * u * (3 - 2 * u));
      }
    }

    if (noiseAmp !== 0) {
      const fade = 1 - d / outerRadius;
      deltaY += hashNoise2D(vx, vz, seed) * noiseAmp * fade;
    }

    const ny = vy + deltaY;
    posAttr.setY(i, ny);
    _p0.set(vx, ny, vz);
    dirtyBox.expandByPoint(_p0);
    modifiedVertexCount++;

    if (colorAttr && options.scorchColor) {
      const cFade = Math.max(0, 1 - d / radius) * colorBlend;
      if (cFade > 0) {
        const r = colorAttr.getX(i);
        const g = colorAttr.getY(i);
        const b = colorAttr.getZ(i);
        colorAttr.setXYZ(
          i,
          r + (options.scorchColor.r - r) * cFade,
          g + (options.scorchColor.g - g) * cFade,
          b + (options.scorchColor.b - b) * cFade
        );
      }
    }
  }

  if (modifiedVertexCount > 0) {
    posAttr.needsUpdate = true;
    if (colorAttr) colorAttr.needsUpdate = true;
    recomputeNormalsInDirtyBox(geometry, dirtyBox, outerRadius * 0.25);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    if (options.colliderAdapter && options.chunkId) {
      options.colliderAdapter.rebuildMeshCollider(options.chunkId, geometry);
    }
  }

  return { dirtyBox, modifiedVertexCount };
}

function distSqToSegment2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 1e-10) {
    const dx = px - ax;
    const dz = pz - az;
    return dx * dx + dz * dz;
  }
  const apx = px - ax;
  const apz = pz - az;
  const t = Math.max(0, Math.min(1, (apx * abx + apz * abz) / lenSq));
  const cx = ax + abx * t;
  const cz = az + abz * t;
  const dx = px - cx;
  const dz = pz - cz;
  return dx * dx + dz * dz;
}

export function applyPolylineTrench(
  geometry: THREE.BufferGeometry,
  options: PolylineTrenchOptions
): TerrainDeformResult {
  const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  const dirtyBox = new THREE.Box3();
  if (!posAttr || options.pointsLocal.length < 2) {
    return { dirtyBox, modifiedVertexCount: 0 };
  }

  const halfW = Math.max(1e-4, options.width * 0.5);
  const bankW = options.bankWidth ?? halfW * 0.5;
  const bankH = options.bankHeight ?? 0;
  const outer = halfW + bankW;
  const outerSq = outer * outer;

  // Quick polyline bounds prefilter
  const polyBounds = new THREE.Box3();
  for (let i = 0; i < options.pointsLocal.length; i++) {
    polyBounds.expandByPoint(options.pointsLocal[i]);
  }
  polyBounds.min.x -= outer;
  polyBounds.max.x += outer;
  polyBounds.min.z -= outer;
  polyBounds.max.z += outer;

  const colorAttr =
    options.scorchColor !== undefined
      ? (options.createColorAttribute
          ? ensureColorAttribute(geometry)
          : (geometry.getAttribute('color') as THREE.BufferAttribute | undefined))
      : undefined;
  const colorBlend = options.colorBlend ?? 0.55;

  let modifiedVertexCount = 0;
  const pts = options.pointsLocal;

  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vz = posAttr.getZ(i);
    if (
      vx < polyBounds.min.x ||
      vx > polyBounds.max.x ||
      vz < polyBounds.min.z ||
      vz > polyBounds.max.z
    ) {
      continue;
    }

    let minDistSq = Infinity;
    for (let s = 0; s < pts.length - 1; s++) {
      const d2 = distSqToSegment2D(vx, vz, pts[s].x, pts[s].z, pts[s + 1].x, pts[s + 1].z);
      if (d2 < minDistSq) minDistSq = d2;
    }

    if (minDistSq > outerSq) continue;

    const d = Math.sqrt(minDistSq);
    let deltaY = 0;
    if (d <= halfW) {
      const t = d / halfW;
      const smooth = Math.cos(t * Math.PI * 0.5);
      deltaY -= options.depth * smooth;
    }
    if (bankH !== 0 && bankW > 1e-4) {
      const bd = Math.abs(d - halfW);
      if (bd < bankW) {
        const u = 1 - bd / bankW;
        deltaY += bankH * (u * u * (3 - 2 * u));
      }
    }

    const ny = posAttr.getY(i) + deltaY;
    posAttr.setY(i, ny);
    _p0.set(vx, ny, vz);
    dirtyBox.expandByPoint(_p0);
    modifiedVertexCount++;

    if (colorAttr && options.scorchColor) {
      const cFade = Math.max(0, 1 - d / halfW) * colorBlend;
      if (cFade > 0) {
        const r = colorAttr.getX(i);
        const g = colorAttr.getY(i);
        const b = colorAttr.getZ(i);
        colorAttr.setXYZ(
          i,
          r + (options.scorchColor.r - r) * cFade,
          g + (options.scorchColor.g - g) * cFade,
          b + (options.scorchColor.b - b) * cFade
        );
      }
    }
  }

  if (modifiedVertexCount > 0) {
    posAttr.needsUpdate = true;
    if (colorAttr) colorAttr.needsUpdate = true;
    recomputeNormalsInDirtyBox(geometry, dirtyBox, outer * 0.25);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    if (options.colliderAdapter && options.chunkId) {
      options.colliderAdapter.rebuildMeshCollider(options.chunkId, geometry);
    }
  }

  return { dirtyBox, modifiedVertexCount };
}
