import * as THREE from 'three';
import type { ColliderSyncAdapter, Disposable } from '../contracts/index.js';

export interface VoxelVolumeOptions {
  chunkSize?: number;
  voxelSize?: number;
  origin?: THREE.Vector3;
}

export interface VoxelChunkData {
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly size: number;
  readonly voxelSize: number;
  readonly worldOrigin: THREE.Vector3;
  readonly materials: Uint16Array;
  readonly density: Float32Array;
  dirty: boolean;
}

export interface GreedyMeshOptions {
  enableVertexAO?: boolean;
  materialColors?: Record<number, THREE.ColorRepresentation>;
}

const CHUNK_OFFSET = 512;
const CHUNK_STRIDE = 1024;

function packChunkKey(cx: number, cy: number, cz: number): number {
  return ((cx + CHUNK_OFFSET) * CHUNK_STRIDE + (cy + CHUNK_OFFSET)) * CHUNK_STRIDE + (cz + CHUNK_OFFSET);
}

// 6 tetrahedra decomposing a unit cube [0..1]^3 cleanly without crack ambiguities
const TETRA_CORNERS: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 5, 1, 6],
  [0, 1, 2, 6],
  [0, 2, 3, 6],
  [0, 3, 7, 6],
  [0, 7, 4, 6],
  [0, 4, 5, 6],
];

const CUBE_OFFSETS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 0], // 0
  [1, 0, 0], // 1
  [1, 0, 1], // 2
  [0, 0, 1], // 3
  [0, 1, 0], // 4
  [1, 1, 0], // 5
  [1, 1, 1], // 6
  [0, 1, 1], // 7
];

export class VoxelChunkVolume implements Disposable {
  public readonly chunkSize: number;
  public readonly voxelSize: number;
  public readonly origin = new THREE.Vector3();
  private readonly chunks = new Map<number, VoxelChunkData>();
  private readonly dirtyChunkList: VoxelChunkData[] = [];

  constructor(options: VoxelVolumeOptions = {}) {
    this.chunkSize = THREE.MathUtils.clamp(Math.floor(options.chunkSize ?? 16), 4, 64);
    this.voxelSize = Math.max(0.05, options.voxelSize ?? 1.0);
    if (options.origin) this.origin.copy(options.origin);
  }

  public get chunkCount(): number {
    return this.chunks.size;
  }

  public getOrCreateChunk(cx: number, cy: number, cz: number): VoxelChunkData {
    const key = packChunkKey(cx, cy, cz);
    let chunk = this.chunks.get(key);
    if (!chunk) {
      const len = this.chunkSize * this.chunkSize * this.chunkSize;
      chunk = {
        cx,
        cy,
        cz,
        size: this.chunkSize,
        voxelSize: this.voxelSize,
        worldOrigin: new THREE.Vector3(
          this.origin.x + cx * this.chunkSize * this.voxelSize,
          this.origin.y + cy * this.chunkSize * this.voxelSize,
          this.origin.z + cz * this.chunkSize * this.voxelSize
        ),
        materials: new Uint16Array(len),
        density: new Float32Array(len).fill(-1),
        dirty: false,
      };
      this.chunks.set(key, chunk);
    }
    return chunk;
  }

  public getChunk(cx: number, cy: number, cz: number): VoxelChunkData | undefined {
    return this.chunks.get(packChunkKey(cx, cy, cz));
  }

  public getVoxel(vx: number, vy: number, vz: number): number {
    const s = this.chunkSize;
    const cx = Math.floor(vx / s);
    const cy = Math.floor(vy / s);
    const cz = Math.floor(vz / s);
    const chunk = this.getChunk(cx, cy, cz);
    if (!chunk) return 0;
    const lx = vx - cx * s;
    const ly = vy - cy * s;
    const lz = vz - cz * s;
    return chunk.materials[(ly * s + lz) * s + lx];
  }

  public getDensity(vx: number, vy: number, vz: number): number {
    const s = this.chunkSize;
    const cx = Math.floor(vx / s);
    const cy = Math.floor(vy / s);
    const cz = Math.floor(vz / s);
    const chunk = this.getChunk(cx, cy, cz);
    if (!chunk) return -1;
    const lx = vx - cx * s;
    const ly = vy - cy * s;
    const lz = vz - cz * s;
    return chunk.density[(ly * s + lz) * s + lx];
  }

  public setVoxel(vx: number, vy: number, vz: number, materialId: number, density?: number): void {
    const s = this.chunkSize;
    const cx = Math.floor(vx / s);
    const cy = Math.floor(vy / s);
    const cz = Math.floor(vz / s);
    const chunk = this.getOrCreateChunk(cx, cy, cz);
    const lx = vx - cx * s;
    const ly = vy - cy * s;
    const lz = vz - cz * s;
    const idx = (ly * s + lz) * s + lx;
    chunk.materials[idx] = materialId;
    chunk.density[idx] = density !== undefined ? density : materialId > 0 ? 1 : -1;
    this.markChunkDirty(chunk);
  }

  public setSphere(
    centerWorld: THREE.Vector3,
    radiusWorld: number,
    materialId: number,
    blendSmooth = true
  ): number {
    const invV = 1 / this.voxelSize;
    const minVx = Math.floor((centerWorld.x - radiusWorld - this.origin.x) * invV) - 1;
    const minVy = Math.floor((centerWorld.y - radiusWorld - this.origin.y) * invV) - 1;
    const minVz = Math.floor((centerWorld.z - radiusWorld - this.origin.z) * invV) - 1;
    const maxVx = Math.ceil((centerWorld.x + radiusWorld - this.origin.x) * invV) + 1;
    const maxVy = Math.ceil((centerWorld.y + radiusWorld - this.origin.y) * invV) + 1;
    const maxVz = Math.ceil((centerWorld.z + radiusWorld - this.origin.z) * invV) + 1;

    let modified = 0;
    const isCarving = materialId === 0;

    for (let vy = minVy; vy <= maxVy; vy++) {
      const wy = this.origin.y + (vy + 0.5) * this.voxelSize;
      for (let vz = minVz; vz <= maxVz; vz++) {
        const wz = this.origin.z + (vz + 0.5) * this.voxelSize;
        for (let vx = minVx; vx <= maxVx; vx++) {
          const wx = this.origin.x + (vx + 0.5) * this.voxelSize;
          const dist = Math.hypot(wx - centerWorld.x, wy - centerWorld.y, wz - centerWorld.z);
          const signedDist = (radiusWorld - dist) / Math.max(this.voxelSize, 1e-4);

          if (isCarving) {
            if (dist <= radiusWorld + this.voxelSize) {
              const prevD = this.getDensity(vx, vy, vz);
              const targetD = -signedDist;
              const nextD = blendSmooth ? Math.min(prevD, targetD) : dist <= radiusWorld ? -1 : prevD;
              const nextMat = nextD >= 0 ? this.getVoxel(vx, vy, vz) : 0;
              if (nextMat !== this.getVoxel(vx, vy, vz) || Math.abs(nextD - prevD) > 1e-4) {
                this.setVoxel(vx, vy, vz, nextMat, THREE.MathUtils.clamp(nextD, -1, 1));
                modified++;
              }
            }
          } else if (dist <= radiusWorld + this.voxelSize) {
            const prevD = this.getDensity(vx, vy, vz);
            const targetD = THREE.MathUtils.clamp(signedDist, -1, 1);
            if (dist <= radiusWorld) {
              this.setVoxel(vx, vy, vz, materialId, Math.max(prevD, Math.max(0.01, targetD)));
              modified++;
            } else if (blendSmooth && targetD > prevD) {
              const mat = targetD >= 0 ? materialId : this.getVoxel(vx, vy, vz);
              this.setVoxel(vx, vy, vz, mat, targetD);
              modified++;
            }
          }
        }
      }
    }

    return modified;
  }

  public carveCapsule(
    pointAWorld: THREE.Vector3,
    pointBWorld: THREE.Vector3,
    radiusWorld: number,
    materialId = 0
  ): number {
    const invV = 1 / this.voxelSize;
    const minVx = Math.floor((Math.min(pointAWorld.x, pointBWorld.x) - radiusWorld - this.origin.x) * invV) - 1;
    const minVy = Math.floor((Math.min(pointAWorld.y, pointBWorld.y) - radiusWorld - this.origin.y) * invV) - 1;
    const minVz = Math.floor((Math.min(pointAWorld.z, pointBWorld.z) - radiusWorld - this.origin.z) * invV) - 1;
    const maxVx = Math.ceil((Math.max(pointAWorld.x, pointBWorld.x) + radiusWorld - this.origin.x) * invV) + 1;
    const maxVy = Math.ceil((Math.max(pointAWorld.y, pointBWorld.y) + radiusWorld - this.origin.y) * invV) + 1;
    const maxVz = Math.ceil((Math.max(pointAWorld.z, pointBWorld.z) + radiusWorld - this.origin.z) * invV) + 1;

    const abx = pointBWorld.x - pointAWorld.x;
    const aby = pointBWorld.y - pointAWorld.y;
    const abz = pointBWorld.z - pointAWorld.z;
    const abLenSq = abx * abx + aby * aby + abz * abz;
    const isCarving = materialId === 0;
    let modified = 0;

    for (let vy = minVy; vy <= maxVy; vy++) {
      const wy = this.origin.y + (vy + 0.5) * this.voxelSize;
      for (let vz = minVz; vz <= maxVz; vz++) {
        const wz = this.origin.z + (vz + 0.5) * this.voxelSize;
        for (let vx = minVx; vx <= maxVx; vx++) {
          const wx = this.origin.x + (vx + 0.5) * this.voxelSize;
          const apx = wx - pointAWorld.x;
          const apy = wy - pointAWorld.y;
          const apz = wz - pointAWorld.z;
          const t = abLenSq > 1e-8 ? THREE.MathUtils.clamp((apx * abx + apy * aby + apz * abz) / abLenSq, 0, 1) : 0;
          const cx = pointAWorld.x + abx * t;
          const cy = pointAWorld.y + aby * t;
          const cz = pointAWorld.z + abz * t;
          const dist = Math.hypot(wx - cx, wy - cy, wz - cz);

          if (dist <= radiusWorld + this.voxelSize) {
            const signed = THREE.MathUtils.clamp((radiusWorld - dist) / Math.max(this.voxelSize, 1e-4), -1, 1);
            if (isCarving) {
              const prevD = this.getDensity(vx, vy, vz);
              const nextD = Math.min(prevD, -signed);
              const nextMat = nextD >= 0 ? this.getVoxel(vx, vy, vz) : 0;
              if (nextMat !== this.getVoxel(vx, vy, vz) || Math.abs(nextD - prevD) > 1e-4) {
                this.setVoxel(vx, vy, vz, nextMat, nextD);
                modified++;
              }
            } else if (dist <= radiusWorld) {
              this.setVoxel(vx, vy, vz, materialId, Math.max(0.01, signed));
              modified++;
            }
          }
        }
      }
    }

    return modified;
  }

  public setBox(minWorld: THREE.Vector3, maxWorld: THREE.Vector3, materialId: number): number {
    const invV = 1 / this.voxelSize;
    const minVx = Math.floor((minWorld.x - this.origin.x) * invV);
    const minVy = Math.floor((minWorld.y - this.origin.y) * invV);
    const minVz = Math.floor((minWorld.z - this.origin.z) * invV);
    const maxVx = Math.floor((maxWorld.x - this.origin.x) * invV);
    const maxVy = Math.floor((maxWorld.y - this.origin.y) * invV);
    const maxVz = Math.floor((maxWorld.z - this.origin.z) * invV);

    let modified = 0;
    const d = materialId > 0 ? 1 : -1;
    for (let vy = minVy; vy <= maxVy; vy++) {
      for (let vz = minVz; vz <= maxVz; vz++) {
        for (let vx = minVx; vx <= maxVx; vx++) {
          this.setVoxel(vx, vy, vz, materialId, d);
          modified++;
        }
      }
    }
    return modified;
  }

  public flushDirtyChunks(): VoxelChunkData[] {
    const out = this.dirtyChunkList.slice();
    for (let i = 0; i < out.length; i++) {
      out[i].dirty = false;
    }
    this.dirtyChunkList.length = 0;
    return out;
  }

  public syncDirtyColliders(
    adapter: ColliderSyncAdapter,
    mode: 'greedy' | 'isosurface' = 'greedy',
    isoLevel = 0
  ): number {
    const dirty = this.flushDirtyChunks();
    for (let i = 0; i < dirty.length; i++) {
      const chunk = dirty[i];
      const id = `voxel_chunk_${chunk.cx}_${chunk.cy}_${chunk.cz}`;
      const geo =
        mode === 'isosurface'
          ? buildMarchingCubesMesh(chunk, isoLevel)
          : buildGreedyVoxelMesh(chunk);
      if (geo.getAttribute('position').count === 0) {
        adapter.removeCollider(id);
        geo.dispose();
      } else {
        adapter.rebuildMeshCollider(id, geo);
        geo.dispose();
      }
    }
    return dirty.length;
  }

  public getAllChunks(): VoxelChunkData[] {
    return Array.from(this.chunks.values());
  }

  public clear(): void {
    this.chunks.clear();
    this.dirtyChunkList.length = 0;
  }

  public dispose(): void {
    this.clear();
  }

  private markChunkDirty(chunk: VoxelChunkData): void {
    if (!chunk.dirty) {
      chunk.dirty = true;
      this.dirtyChunkList.push(chunk);
    }
  }
}

export function buildGreedyVoxelMesh(
  chunk: VoxelChunkData,
  options: GreedyMeshOptions = {}
): THREE.BufferGeometry {
  const s = chunk.size;
  const vs = chunk.voxelSize;
  const enableAO = options.enableVertexAO ?? true;
  const mats = chunk.materials;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const colorCache = new Map<number, THREE.Color>();
  const getColor = (matId: number): THREE.Color => {
    let c = colorCache.get(matId);
    if (!c) {
      const spec = options.materialColors?.[matId];
      if (spec !== undefined) {
        c = new THREE.Color(spec);
      } else {
        // Deterministic domain-agnostic color hash per material ID
        const h = ((matId * 0.61803398875) % 1 + 1) % 1;
        c = new THREE.Color().setHSL(h, 0.35, 0.62);
      }
      colorCache.set(matId, c);
    }
    return c;
  };

  const getMat = (x: number, y: number, z: number): number => {
    if (x < 0 || x >= s || y < 0 || y >= s || z < 0 || z >= s) return 0;
    return mats[(y * s + z) * s + x];
  };

  const maskMat = new Int32Array(s * s);
  const maskAO = new Uint8Array(s * s); // 4 AO values packed (2 bits each)
  const dims = [s, s, s];
  const coord = [0, 0, 0];

  const vertexAO = (side1: number, side2: number, corner: number): number => {
    if (side1 && side2) return 0;
    return 3 - (side1 + side2 + corner);
  };

  // Sweep along each of 3 axes (0=X, 1=Y, 2=Z)
  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3;
    const v = (d + 2) % 3;
    const x = [0, 0, 0];
    const q = [0, 0, 0];
    q[d] = 1;

    for (x[d] = -1; x[d] < dims[d]; x[d]++) {
      let n = 0;
      for (x[v] = 0; x[v] < dims[v]; x[v]++) {
        for (x[u] = 0; x[u] < dims[u]; x[u]++) {
          const a = x[d] >= 0 ? getMat(x[0], x[1], x[2]) : 0;
          const b = x[d] < dims[d] - 1 ? getMat(x[0] + q[0], x[1] + q[1], x[2] + q[2]) : 0;

          if ((a !== 0) === (b !== 0)) {
            maskMat[n] = 0;
            maskAO[n] = 0xff;
          } else if (a !== 0) {
            maskMat[n] = a; // Positive face (+d)
            if (enableAO) {
              const nx = x[0] + q[0];
              const ny = x[1] + q[1];
              const nz = x[2] + q[2];
              const ao = computeFaceAO(nx, ny, nz, u, v, getMat, vertexAO);
              maskAO[n] = ao;
            } else {
              maskAO[n] = 0xff;
            }
          } else {
            maskMat[n] = -b; // Negative face (-d)
            if (enableAO) {
              const ao = computeFaceAO(x[0], x[1], x[2], u, v, getMat, vertexAO);
              maskAO[n] = ao;
            } else {
              maskAO[n] = 0xff;
            }
          }
          n++;
        }
      }

      // Greedily merge 2D mask rectangles matching both material sign/id and AO signature
      n = 0;
      for (let j = 0; j < dims[v]; j++) {
        for (let i = 0; i < dims[u]; ) {
          const matVal = maskMat[n];
          if (matVal !== 0) {
            const aoKey = maskAO[n];
            let w = 1;
            while (i + w < dims[u] && maskMat[n + w] === matVal && maskAO[n + w] === aoKey) {
              w++;
            }

            let h = 1;
            let done = false;
            while (j + h < dims[v]) {
              for (let k = 0; k < w; k++) {
                const idx2 = n + k + h * dims[u];
                if (maskMat[idx2] !== matVal || maskAO[idx2] !== aoKey) {
                  done = true;
                  break;
                }
              }
              if (done) break;
              h++;
            }

            coord[0] = 0;
            coord[1] = 0;
            coord[2] = 0;
            coord[d] = x[d] + 1;
            coord[u] = i;
            coord[v] = j;

            const du = [0, 0, 0];
            const dv = [0, 0, 0];
            du[u] = w;
            dv[v] = h;

            const isPositive = matVal > 0;
            const norm = [0, 0, 0];
            norm[d] = isPositive ? 1 : -1;

            const col = getColor(Math.abs(matVal));
            const ao00 = ((aoKey >> 0) & 3) / 3 * 0.45 + 0.55;
            const ao10 = ((aoKey >> 2) & 3) / 3 * 0.45 + 0.55;
            const ao11 = ((aoKey >> 4) & 3) / 3 * 0.45 + 0.55;
            const ao01 = ((aoKey >> 6) & 3) / 3 * 0.45 + 0.55;

            const baseVertex = positions.length / 3;

            const pushVert = (px: number, py: number, pz: number, uCoord: number, vCoord: number, aoMul: number) => {
              positions.push(
                chunk.worldOrigin.x + px * vs,
                chunk.worldOrigin.y + py * vs,
                chunk.worldOrigin.z + pz * vs
              );
              normals.push(norm[0], norm[1], norm[2]);
              uvs.push(uCoord, vCoord);
              colors.push(col.r * aoMul, col.g * aoMul, col.b * aoMul);
            };

            pushVert(coord[0], coord[1], coord[2], 0, 0, ao00);
            pushVert(coord[0] + du[0], coord[1] + du[1], coord[2] + du[2], w, 0, ao10);
            pushVert(coord[0] + du[0] + dv[0], coord[1] + du[1] + dv[1], coord[2] + du[2] + dv[2], w, h, ao11);
            pushVert(coord[0] + dv[0], coord[1] + dv[1], coord[2] + dv[2], 0, h, ao01);

            if (isPositive) {
              indices.push(baseVertex, baseVertex + 1, baseVertex + 2, baseVertex, baseVertex + 2, baseVertex + 3);
            } else {
              indices.push(baseVertex, baseVertex + 2, baseVertex + 1, baseVertex, baseVertex + 3, baseVertex + 2);
            }

            for (let l = 0; l < h; l++) {
              for (let k = 0; k < w; k++) {
                maskMat[n + k + l * dims[u]] = 0;
              }
            }
            i += w;
            n += w;
          } else {
            i++;
            n++;
          }
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function computeFaceAO(
  cx: number,
  cy: number,
  cz: number,
  uAxis: number,
  vAxis: number,
  getMat: (x: number, y: number, z: number) => number,
  aoFn: (s1: number, s2: number, c: number) => number
): number {
  const sample = (du: number, dv: number): number => {
    const p = [cx, cy, cz];
    p[uAxis] += du;
    p[vAxis] += dv;
    return getMat(p[0], p[1], p[2]) !== 0 ? 1 : 0;
  };
  const sNegU = sample(-1, 0);
  const sPosU = sample(1, 0);
  const sNegV = sample(0, -1);
  const sPosV = sample(0, 1);

  const a00 = aoFn(sNegU, sNegV, sample(-1, -1));
  const a10 = aoFn(sPosU, sNegV, sample(1, -1));
  const a11 = aoFn(sPosU, sPosV, sample(1, 1));
  const a01 = aoFn(sNegU, sPosV, sample(-1, 1));

  return (a00 & 3) | ((a10 & 3) << 2) | ((a11 & 3) << 4) | ((a01 & 3) << 6);
}

export function buildMarchingCubesMesh(
  chunk: VoxelChunkData,
  isoLevel = 0
): THREE.BufferGeometry {
  const s = chunk.size;
  const vs = chunk.voxelSize;
  const dens = chunk.density;

  const sampleDensity = (x: number, y: number, z: number): number => {
    if (x < 0 || x >= s || y < 0 || y >= s || z < 0 || z >= s) return -1;
    return dens[(y * s + z) * s + x];
  };

  const sampleGradientNormal = (gx: number, gy: number, gz: number, out: THREE.Vector3): THREE.Vector3 => {
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const z0 = Math.floor(gz);
    // Central finite differences on scalar field (inward gradient negated gives outward surface normal)
    const dx = sampleDensity(x0 - 1, y0, z0) - sampleDensity(x0 + 1, y0, z0);
    const dy = sampleDensity(x0, y0 - 1, z0) - sampleDensity(x0, y0 + 1, z0);
    const dz = sampleDensity(x0, y0, z0 - 1) - sampleDensity(x0, y0, z0 + 1);
    out.set(dx, dy, dz);
    if (out.lengthSq() > 1e-8) {
      out.normalize();
    } else {
      out.set(0, 1, 0);
    }
    return out;
  };

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const cornerD = new Float32Array(8);
  const cornerX = new Float32Array(8);
  const cornerY = new Float32Array(8);
  const cornerZ = new Float32Array(8);

  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  const pC = new THREE.Vector3();
  const eAB = new THREE.Vector3();
  const eAC = new THREE.Vector3();
  const triNorm = new THREE.Vector3();
  const gradNorm = new THREE.Vector3();

  const interpPos = (i0: number, i1: number, target: THREE.Vector3): void => {
    const d0 = cornerD[i0];
    const d1 = cornerD[i1];
    const denom = d1 - d0;
    const t = Math.abs(denom) > 1e-6 ? THREE.MathUtils.clamp((isoLevel - d0) / denom, 0, 1) : 0.5;
    target.set(
      cornerX[i0] + (cornerX[i1] - cornerX[i0]) * t,
      cornerY[i0] + (cornerY[i1] - cornerY[i0]) * t,
      cornerZ[i0] + (cornerZ[i1] - cornerZ[i0]) * t
    );
  };

  const emitTriangle = (
    v0: THREE.Vector3,
    v1: THREE.Vector3,
    v2: THREE.Vector3,
    inwardRef: THREE.Vector3
  ): void => {
    eAB.subVectors(v1, v0);
    eAC.subVectors(v2, v0);
    triNorm.crossVectors(eAB, eAC);
    if (triNorm.lengthSq() < 1e-12) return;

    // Orient winding so face normal opposes the positive-density interior vertex
    const toInside = pC.subVectors(inwardRef, v0);
    const flip = triNorm.dot(toInside) > 0;
    const a = v0;
    const b = flip ? v2 : v1;
    const c = flip ? v1 : v2;

    if (flip) triNorm.negate();
    triNorm.normalize();

    const verts = [a, b, c];
    for (let k = 0; k < 3; k++) {
      const vt = verts[k];
      const wx = chunk.worldOrigin.x + vt.x * vs;
      const wy = chunk.worldOrigin.y + vt.y * vs;
      const wz = chunk.worldOrigin.z + vt.z * vs;
      positions.push(wx, wy, wz);
      sampleGradientNormal(vt.x, vt.y, vt.z, gradNorm);
      // Blend analytic gradient with triangle normal for crisp yet smooth shading
      gradNorm.addScaledVector(triNorm, 0.35).normalize();
      normals.push(gradNorm.x, gradNorm.y, gradNorm.z);
      uvs.push(wx * 0.25, wz * 0.25);
    }
  };

  const insideCentroid = new THREE.Vector3();
  const triV0 = new THREE.Vector3();
  const triV1 = new THREE.Vector3();
  const triV2 = new THREE.Vector3();
  const triV3 = new THREE.Vector3();

  for (let y = -1; y < s; y++) {
    for (let z = -1; z < s; z++) {
      for (let x = -1; x < s; x++) {
        let anyAbove = false;
        let anyBelow = false;
        for (let c = 0; c < 8; c++) {
          const ox = x + CUBE_OFFSETS[c][0];
          const oy = y + CUBE_OFFSETS[c][1];
          const oz = z + CUBE_OFFSETS[c][2];
          const d = sampleDensity(ox, oy, oz);
          cornerD[c] = d;
          cornerX[c] = ox + 0.5;
          cornerY[c] = oy + 0.5;
          cornerZ[c] = oz + 0.5;
          if (d >= isoLevel) anyAbove = true;
          else anyBelow = true;
        }
        if (!anyAbove || !anyBelow) continue;

        for (let t = 0; t < 6; t++) {
          const tet = TETRA_CORNERS[t];
          const inside: number[] = [];
          const outside: number[] = [];
          for (let i = 0; i < 4; i++) {
            const ci = tet[i];
            if (cornerD[ci] >= isoLevel) inside.push(ci);
            else outside.push(ci);
          }

          if (inside.length === 0 || outside.length === 0) continue;

          insideCentroid.set(0, 0, 0);
          for (let i = 0; i < inside.length; i++) {
            const ci = inside[i];
            insideCentroid.x += cornerX[ci];
            insideCentroid.y += cornerY[ci];
            insideCentroid.z += cornerZ[ci];
          }
          insideCentroid.divideScalar(inside.length);

          if (inside.length === 1) {
            const in0 = inside[0];
            interpPos(in0, outside[0], triV0);
            interpPos(in0, outside[1], triV1);
            interpPos(in0, outside[2], triV2);
            emitTriangle(triV0, triV1, triV2, insideCentroid);
          } else if (inside.length === 3) {
            const out0 = outside[0];
            interpPos(inside[0], out0, triV0);
            interpPos(inside[1], out0, triV1);
            interpPos(inside[2], out0, triV2);
            emitTriangle(triV0, triV1, triV2, insideCentroid);
          } else {
            // 2 inside, 2 outside -> quad split into 2 triangles
            interpPos(inside[0], outside[0], triV0);
            interpPos(inside[0], outside[1], triV1);
            interpPos(inside[1], outside[1], triV2);
            interpPos(inside[1], outside[0], triV3);
            pA.copy(triV0);
            pB.copy(triV1);
            emitTriangle(pA, pB, triV2, insideCentroid);
            emitTriangle(triV0, triV2, triV3, insideCentroid);
          }
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}
