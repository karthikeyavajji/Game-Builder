import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';

export interface ClothGridOptions {
  width: number;
  height: number;
  segmentsX: number;
  segmentsY: number;
  mass?: number;
  stretchCompliance?: number;
  bendCompliance?: number;
  tearRatio?: number;
  gravity?: number;
  damping?: number;
  substeps?: number;
  pinTopEdge?: boolean;
  origin?: THREE.Vector3;
}

export interface ClothColliderSphere {
  center: THREE.Vector3;
  radius: number;
}

interface ClothConstraint {
  a: number;
  b: number;
  restLength: number;
  compliance: number;
  tearable: boolean;
  torn: boolean;
}

const _diff = new THREE.Vector3();
const _corr = new THREE.Vector3();
const _wind = new THREE.Vector3();
const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _fn = new THREE.Vector3();

export class TearableClothSolver implements Disposable {
  readonly geometry: THREE.BufferGeometry;
  private readonly positions: Float32Array;
  private readonly prevPositions: Float32Array;
  private readonly velocities: Float32Array;
  private readonly uvs: Float32Array;
  private readonly invMasses: Float32Array;
  private readonly indices: Uint32Array;
  private vertexCount: number;
  private readonly maxVertices: number;
  private triCount: number;

  private readonly constraints: ClothConstraint[] = [];
  private readonly vertexConstraints: number[][] = [];
  private readonly pinnedAnchors = new Map<number, THREE.Object3D | THREE.Vector3>();

  private readonly tearRatio: number;
  private readonly gravity: number;
  private readonly damping: number;
  private readonly substeps: number;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly normAttr: THREE.BufferAttribute;
  private readonly indexAttr: THREE.BufferAttribute;

  private tearCount = 0;

  constructor(options: ClothGridOptions) {
    const nx = Math.max(2, options.segmentsX);
    const ny = Math.max(2, options.segmentsY);
    const baseVerts = (nx + 1) * (ny + 1);
    // Reserve extra vertex capacity so tearing duplicates vertices with zero reallocation
    this.maxVertices = baseVerts * 2;
    this.vertexCount = baseVerts;

    this.positions = new Float32Array(this.maxVertices * 3);
    this.prevPositions = new Float32Array(this.maxVertices * 3);
    this.velocities = new Float32Array(this.maxVertices * 3);
    const normals = new Float32Array(this.maxVertices * 3);
    this.uvs = new Float32Array(this.maxVertices * 2);
    this.invMasses = new Float32Array(this.maxVertices);

    const mass = options.mass ?? 1.0;
    const invM = baseVerts / Math.max(0.01, mass);
    const ox = options.origin ? options.origin.x : 0;
    const oy = options.origin ? options.origin.y : 0;
    const oz = options.origin ? options.origin.z : 0;

    for (let y = 0; y <= ny; y++) {
      const v = y / ny;
      for (let x = 0; x <= nx; x++) {
        const u = x / nx;
        const idx = y * (nx + 1) + x;
        const px = ox + (u - 0.5) * options.width;
        const py = oy + (1 - v) * options.height;
        const pz = oz;

        this.positions[idx * 3] = px;
        this.positions[idx * 3 + 1] = py;
        this.positions[idx * 3 + 2] = pz;
        this.prevPositions[idx * 3] = px;
        this.prevPositions[idx * 3 + 1] = py;
        this.prevPositions[idx * 3 + 2] = pz;
        normals[idx * 3 + 2] = 1;
        this.uvs[idx * 2] = u;
        this.uvs[idx * 2 + 1] = 1 - v;
        this.invMasses[idx] = options.pinTopEdge && y === 0 ? 0 : invM;
      }
    }

    for (let i = 0; i < this.maxVertices; i++) {
      this.vertexConstraints.push([]);
    }

    this.triCount = nx * ny * 2;
    this.indices = new Uint32Array(this.triCount * 3);
    let tPtr = 0;
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const a = y * (nx + 1) + x;
        const b = a + 1;
        const c = a + (nx + 1);
        const d = c + 1;
        this.indices[tPtr++] = a;
        this.indices[tPtr++] = c;
        this.indices[tPtr++] = b;
        this.indices[tPtr++] = b;
        this.indices[tPtr++] = c;
        this.indices[tPtr++] = d;
      }
    }

    const stretchComp = options.stretchCompliance ?? 1e-4;
    const bendComp = options.bendCompliance ?? 0.015;
    this.tearRatio = options.tearRatio ?? 1.85;
    this.gravity = options.gravity ?? -9.81;
    this.damping = options.damping ?? 0.99;
    this.substeps = Math.max(1, options.substeps ?? 4);

    const addConstraint = (a: number, b: number, comp: number, tearable: boolean) => {
      const dx = this.positions[b * 3] - this.positions[a * 3];
      const dy = this.positions[b * 3 + 1] - this.positions[a * 3 + 1];
      const dz = this.positions[b * 3 + 2] - this.positions[a * 3 + 2];
      const rest = Math.hypot(dx, dy, dz);
      const cid = this.constraints.length;
      this.constraints.push({ a, b, restLength: rest, compliance: comp, tearable, torn: false });
      this.vertexConstraints[a].push(cid);
      this.vertexConstraints[b].push(cid);
    };

    for (let y = 0; y <= ny; y++) {
      for (let x = 0; x <= nx; x++) {
        const idx = y * (nx + 1) + x;
        if (x < nx) addConstraint(idx, idx + 1, stretchComp, true);
        if (y < ny) addConstraint(idx, idx + (nx + 1), stretchComp, true);
        if (x < nx && y < ny) {
          addConstraint(idx, idx + (nx + 1) + 1, stretchComp * 1.4, true);
          addConstraint(idx + 1, idx + (nx + 1), stretchComp * 1.4, true);
        }
        if (x + 2 <= nx) addConstraint(idx, idx + 2, bendComp, false);
        if (y + 2 <= ny) addConstraint(idx, idx + (nx + 1) * 2, bendComp, false);
      }
    }

    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.normAttr = new THREE.BufferAttribute(normals, 3);
    this.indexAttr = new THREE.BufferAttribute(this.indices, 1);

    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('normal', this.normAttr);
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(this.uvs, 2));
    this.geometry.setIndex(this.indexAttr);
    this.geometry.setDrawRange(0, this.triCount * 3);
    this.recomputeNormals();
    this.geometry.computeBoundingBox();
    this.geometry.computeBoundingSphere();
  }

  get activeTearCount(): number {
    return this.tearCount;
  }

  get activeVertexCount(): number {
    return this.vertexCount;
  }

  pinVertex(vertexIndex: number, target?: THREE.Object3D | THREE.Vector3): void {
    if (vertexIndex < 0 || vertexIndex >= this.vertexCount) return;
    this.invMasses[vertexIndex] = 0;
    if (target) {
      this.pinnedAnchors.set(vertexIndex, target);
    }
  }

  private splitVertexAlongConstraint(cIndex: number): void {
    const c = this.constraints[cIndex];
    if (c.torn) return;
    c.torn = true;
    this.tearCount++;

    // Choose non-pinned vertex to duplicate if capacity remains
    const splitV = this.invMasses[c.a] > 0 ? c.a : this.invMasses[c.b] > 0 ? c.b : -1;
    const otherV = splitV === c.a ? c.b : c.a;
    if (splitV === -1 || this.vertexCount >= this.maxVertices) return;

    const newV = this.vertexCount++;
    this.positions[newV * 3] = this.positions[splitV * 3];
    this.positions[newV * 3 + 1] = this.positions[splitV * 3 + 1];
    this.positions[newV * 3 + 2] = this.positions[splitV * 3 + 2];
    this.prevPositions[newV * 3] = this.prevPositions[splitV * 3];
    this.prevPositions[newV * 3 + 1] = this.prevPositions[splitV * 3 + 1];
    this.prevPositions[newV * 3 + 2] = this.prevPositions[splitV * 3 + 2];
    this.velocities[newV * 3] = this.velocities[splitV * 3];
    this.velocities[newV * 3 + 1] = this.velocities[splitV * 3 + 1];
    this.velocities[newV * 3 + 2] = this.velocities[splitV * 3 + 2];
    this.uvs[newV * 2] = this.uvs[splitV * 2];
    this.uvs[newV * 2 + 1] = this.uvs[splitV * 2 + 1];
    this.invMasses[newV] = this.invMasses[splitV];

    // Tear plane normal from splitV -> otherV
    const nx = this.positions[otherV * 3] - this.positions[splitV * 3];
    const ny = this.positions[otherV * 3 + 1] - this.positions[splitV * 3 + 1];
    const nz = this.positions[otherV * 3 + 2] - this.positions[splitV * 3 + 2];
    const sx = this.positions[splitV * 3];
    const sy = this.positions[splitV * 3 + 1];
    const sz = this.positions[splitV * 3 + 2];

    const onPositiveSide = (v: number): boolean => {
      const dx = this.positions[v * 3] - sx;
      const dy = this.positions[v * 3 + 1] - sy;
      const dz = this.positions[v * 3 + 2] - sz;
      return dx * nx + dy * ny + dz * nz >= 0;
    };

    // Reassign triangles adjacent to splitV whose other vertices lie on the torn side
    for (let t = 0; t < this.triCount; t++) {
      const base = t * 3;
      const i0 = this.indices[base];
      const i1 = this.indices[base + 1];
      const i2 = this.indices[base + 2];
      if (i0 !== splitV && i1 !== splitV && i2 !== splitV) continue;

      const o1 = i0 === splitV ? i1 : i0;
      const o2 = i2 === splitV ? i1 : i2;
      if (onPositiveSide(o1) && onPositiveSide(o2)) {
        if (i0 === splitV) this.indices[base] = newV;
        if (i1 === splitV) this.indices[base + 1] = newV;
        if (i2 === splitV) this.indices[base + 2] = newV;
      }
    }

    // Rewire constraints incident to splitV whose other endpoint is on the positive side
    const list = this.vertexConstraints[splitV];
    for (let k = list.length - 1; k >= 0; k--) {
      const cid = list[k];
      const con = this.constraints[cid];
      if (con.torn) continue;
      const opp = con.a === splitV ? con.b : con.a;
      if (opp === otherV) {
        con.torn = true;
        continue;
      }
      if (onPositiveSide(opp)) {
        if (con.a === splitV) con.a = newV;
        else con.b = newV;
        this.vertexConstraints[newV].push(cid);
        list.splice(k, 1);
      }
    }

    this.indexAttr.needsUpdate = true;
  }

  update(
    dt: number,
    windField?: THREE.Vector3,
    colliders?: ClothColliderSphere[],
    time = 0
  ): void {
    const clampedDt = Math.min(dt, 0.05);
    const subDt = clampedDt / this.substeps;

    for (let s = 0; s < this.substeps; s++) {
      // Sync pinned moving anchors
      for (const [vIdx, target] of this.pinnedAnchors.entries()) {
        if ('isObject3D' in target) {
          target.getWorldPosition(_v0);
        } else {
          _v0.copy(target);
        }
        this.positions[vIdx * 3] = _v0.x;
        this.positions[vIdx * 3 + 1] = _v0.y;
        this.positions[vIdx * 3 + 2] = _v0.z;
        this.prevPositions[vIdx * 3] = _v0.x;
        this.prevPositions[vIdx * 3 + 1] = _v0.y;
        this.prevPositions[vIdx * 3 + 2] = _v0.z;
      }

      const dampPow = Math.pow(this.damping, subDt * 60);

      for (let i = 0; i < this.vertexCount; i++) {
        if (this.invMasses[i] === 0) continue;
        const b = i * 3;
        let wx = 0;
        let wy = this.gravity;
        let wz = 0;

        if (windField) {
          const flutter = 0.75 + 0.35 * Math.sin(time * 4.2 + this.positions[b] * 2.1 + this.positions[b + 1] * 1.7);
          _wind.copy(windField).multiplyScalar(flutter);
          wx += _wind.x;
          wy += _wind.y;
          wz += _wind.z;
        }

        this.velocities[b] = (this.velocities[b] + wx * subDt) * dampPow;
        this.velocities[b + 1] = (this.velocities[b + 1] + wy * subDt) * dampPow;
        this.velocities[b + 2] = (this.velocities[b + 2] + wz * subDt) * dampPow;

        this.prevPositions[b] = this.positions[b];
        this.prevPositions[b + 1] = this.positions[b + 1];
        this.prevPositions[b + 2] = this.positions[b + 2];

        this.positions[b] += this.velocities[b] * subDt;
        this.positions[b + 1] += this.velocities[b + 1] * subDt;
        this.positions[b + 2] += this.velocities[b + 2] * subDt;
      }

      const invSubDtSq = 1 / (subDt * subDt);
      for (let cIdx = 0; cIdx < this.constraints.length; cIdx++) {
        const c = this.constraints[cIdx];
        if (c.torn) continue;

        const wA = this.invMasses[c.a];
        const wB = this.invMasses[c.b];
        const alpha = c.compliance * invSubDtSq;
        const wSum = wA + wB + alpha;
        if (wSum <= 1e-10) continue;

        const ia = c.a * 3;
        const ib = c.b * 3;
        _diff.set(
          this.positions[ib] - this.positions[ia],
          this.positions[ib + 1] - this.positions[ia + 1],
          this.positions[ib + 2] - this.positions[ia + 2]
        );
        const len = _diff.length();
        if (len < 1e-7) continue;

        if (c.tearable && c.restLength > 1e-5 && len / c.restLength > this.tearRatio) {
          this.splitVertexAlongConstraint(cIdx);
          continue;
        }

        const err = len - c.restLength;
        const lambda = -err / wSum;
        _corr.copy(_diff).multiplyScalar(lambda / len);

        if (wA > 0) {
          this.positions[ia] -= _corr.x * wA;
          this.positions[ia + 1] -= _corr.y * wA;
          this.positions[ia + 2] -= _corr.z * wA;
        }
        if (wB > 0) {
          this.positions[ib] += _corr.x * wB;
          this.positions[ib + 1] += _corr.y * wB;
          this.positions[ib + 2] += _corr.z * wB;
        }
      }

      if (colliders && colliders.length > 0) {
        for (let i = 0; i < this.vertexCount; i++) {
          if (this.invMasses[i] === 0) continue;
          const b = i * 3;
          for (let k = 0; k < colliders.length; k++) {
            const col = colliders[k];
            const dx = this.positions[b] - col.center.x;
            const dy = this.positions[b + 1] - col.center.y;
            const dz = this.positions[b + 2] - col.center.z;
            const dSq = dx * dx + dy * dy + dz * dz;
            if (dSq < col.radius * col.radius && dSq > 1e-10) {
              const d = Math.sqrt(dSq);
              const sFactor = col.radius / d;
              this.positions[b] = col.center.x + dx * sFactor;
              this.positions[b + 1] = col.center.y + dy * sFactor;
              this.positions[b + 2] = col.center.z + dz * sFactor;
            }
          }
        }
      }

      for (let i = 0; i < this.vertexCount; i++) {
        if (this.invMasses[i] === 0) continue;
        const b = i * 3;
        this.velocities[b] = (this.positions[b] - this.prevPositions[b]) / subDt;
        this.velocities[b + 1] = (this.positions[b + 1] - this.prevPositions[b + 1]) / subDt;
        this.velocities[b + 2] = (this.positions[b + 2] - this.prevPositions[b + 2]) / subDt;
      }
    }

    this.posAttr.needsUpdate = true;
    this.recomputeNormals();
    this.geometry.computeBoundingBox();
    this.geometry.computeBoundingSphere();
  }

  private recomputeNormals(): void {
    const norms = this.normAttr.array as Float32Array;
    norms.fill(0, 0, this.vertexCount * 3);

    for (let t = 0; t < this.triCount; t++) {
      const i0 = this.indices[t * 3];
      const i1 = this.indices[t * 3 + 1];
      const i2 = this.indices[t * 3 + 2];

      _v0.set(this.positions[i0 * 3], this.positions[i0 * 3 + 1], this.positions[i0 * 3 + 2]);
      _v1.set(this.positions[i1 * 3], this.positions[i1 * 3 + 1], this.positions[i1 * 3 + 2]);
      _v2.set(this.positions[i2 * 3], this.positions[i2 * 3 + 1], this.positions[i2 * 3 + 2]);

      _e1.subVectors(_v1, _v0);
      _e2.subVectors(_v2, _v0);
      _fn.crossVectors(_e1, _e2);

      norms[i0 * 3] += _fn.x; norms[i0 * 3 + 1] += _fn.y; norms[i0 * 3 + 2] += _fn.z;
      norms[i1 * 3] += _fn.x; norms[i1 * 3 + 1] += _fn.y; norms[i1 * 3 + 2] += _fn.z;
      norms[i2 * 3] += _fn.x; norms[i2 * 3 + 1] += _fn.y; norms[i2 * 3 + 2] += _fn.z;
    }

    for (let i = 0; i < this.vertexCount; i++) {
      const b = i * 3;
      const len = Math.hypot(norms[b], norms[b + 1], norms[b + 2]);
      if (len > 1e-8) {
        norms[b] /= len;
        norms[b + 1] /= len;
        norms[b + 2] /= len;
      } else {
        norms[b + 2] = 1;
      }
    }
    this.normAttr.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.constraints.length = 0;
    this.pinnedAnchors.clear();
  }
}
