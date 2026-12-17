import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';

export interface ParticlePoolOptions {
  maxParticles?: number;
  geometry?: THREE.BufferGeometry;
  blending?: THREE.Blending;
  depthWrite?: boolean;
}

export interface ParticleBurstOptions {
  origin: THREE.Vector3;
  count: number;
  baseVelocity?: THREE.Vector3;
  speedMin?: number;
  speedMax?: number;
  spreadAngle?: number;
  gravity?: number;
  drag?: number;
  lifetimeMin?: number;
  lifetimeMax?: number;
  sizeStart?: number;
  sizeEnd?: number;
  colorStart?: THREE.ColorRepresentation;
  colorEnd?: THREE.ColorRepresentation;
}

export interface RibbonTrailOptions {
  maxSegments?: number;
  width?: number;
  lifetime?: number;
  colorStart?: THREE.ColorRepresentation;
  colorEnd?: THREE.ColorRepresentation;
  blending?: THREE.Blending;
}

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _col = new THREE.Color();
const _dir = new THREE.Vector3();
const _toCam = new THREE.Vector3();
const _side = new THREE.Vector3();
const _tangent = new THREE.Vector3();

export class GPUParticlePool implements Disposable {
  readonly mesh: THREE.InstancedMesh;
  readonly maxParticles: number;

  private readonly active: Uint8Array;
  private readonly ages: Float32Array;
  private readonly lifetimes: Float32Array;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly grav: Float32Array;
  private readonly drag: Float32Array;
  private readonly sizeStart: Float32Array;
  private readonly sizeEnd: Float32Array;
  private readonly colorStart: Float32Array;
  private readonly colorEnd: Float32Array;

  private cursor = 0;
  private rngState = 2463534242;
  private readonly ownsGeometry: boolean;

  constructor(options?: ParticlePoolOptions) {
    this.maxParticles = Math.max(16, options?.maxParticles ?? 512);
    this.ownsGeometry = !options?.geometry;
    const geo = options?.geometry ?? new THREE.IcosahedronGeometry(0.12, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      blending: options?.blending ?? THREE.AdditiveBlending,
      depthWrite: options?.depthWrite ?? false,
    });

    this.mesh = new THREE.InstancedMesh(geo, mat, this.maxParticles);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    const n = this.maxParticles;
    this.active = new Uint8Array(n);
    this.ages = new Float32Array(n);
    this.lifetimes = new Float32Array(n);
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.grav = new Float32Array(n);
    this.drag = new Float32Array(n);
    this.sizeStart = new Float32Array(n);
    this.sizeEnd = new Float32Array(n);
    this.colorStart = new Float32Array(n * 3);
    this.colorEnd = new Float32Array(n * 3);

    _scale.set(0, 0, 0);
    _mat.compose(_pos, _quat, _scale);
    for (let i = 0; i < n; i++) {
      this.mesh.setMatrixAt(i, _mat);
      this.mesh.setColorAt(i, _col.setRGB(1, 1, 1));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  private nextRand(): number {
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState / 4294967296;
  }

  get activeCount(): number {
    let c = 0;
    for (let i = 0; i < this.maxParticles; i++) {
      if (this.active[i]) c++;
    }
    return c;
  }

  emitBurst(opts: ParticleBurstOptions): void {
    const speedMin = opts.speedMin ?? 2;
    const speedMax = opts.speedMax ?? 7;
    const lifeMin = opts.lifetimeMin ?? 0.35;
    const lifeMax = opts.lifetimeMax ?? 0.9;
    const gravity = opts.gravity ?? -9.81;
    const drag = opts.drag ?? 0.8;
    const sStart = opts.sizeStart ?? 1.0;
    const sEnd = opts.sizeEnd ?? 0.05;

    const cStart = new THREE.Color(opts.colorStart ?? 0xffb347);
    const cEnd = new THREE.Color(opts.colorEnd ?? 0x444444);

    for (let k = 0; k < opts.count; k++) {
      const idx = this.cursor;
      this.cursor = (this.cursor + 1) % this.maxParticles;

      this.active[idx] = 1;
      this.ages[idx] = 0;
      this.lifetimes[idx] = lifeMin + this.nextRand() * (lifeMax - lifeMin);
      this.grav[idx] = gravity;
      this.drag[idx] = drag;
      this.sizeStart[idx] = sStart;
      this.sizeEnd[idx] = sEnd;

      const b = idx * 3;
      this.pos[b] = opts.origin.x;
      this.pos[b + 1] = opts.origin.y;
      this.pos[b + 2] = opts.origin.z;

      const theta = this.nextRand() * Math.PI * 2;
      const phi = Math.acos(2 * this.nextRand() - 1);
      const sp = speedMin + this.nextRand() * (speedMax - speedMin);
      const sinPhi = Math.sin(phi);

      this.vel[b] = Math.cos(theta) * sinPhi * sp + (opts.baseVelocity?.x ?? 0);
      this.vel[b + 1] = Math.cos(phi) * sp + (opts.baseVelocity?.y ?? 0);
      this.vel[b + 2] = Math.sin(theta) * sinPhi * sp + (opts.baseVelocity?.z ?? 0);

      this.colorStart[b] = cStart.r;
      this.colorStart[b + 1] = cStart.g;
      this.colorStart[b + 2] = cStart.b;
      this.colorEnd[b] = cEnd.r;
      this.colorEnd[b + 1] = cEnd.g;
      this.colorEnd[b + 2] = cEnd.b;
    }
  }

  update(dt: number): void {
    const clampedDt = Math.min(dt, 0.05);
    let dirty = false;

    for (let i = 0; i < this.maxParticles; i++) {
      if (!this.active[i]) continue;
      dirty = true;

      this.ages[i] += clampedDt;
      const t = this.ages[i] / Math.max(1e-4, this.lifetimes[i]);
      if (t >= 1) {
        this.active[i] = 0;
        _scale.set(0, 0, 0);
        _mat.compose(_pos, _quat, _scale);
        this.mesh.setMatrixAt(i, _mat);
        continue;
      }

      const b = i * 3;
      const dFactor = Math.max(0, 1 - this.drag[i] * clampedDt);
      this.vel[b] *= dFactor;
      this.vel[b + 1] = (this.vel[b + 1] + this.grav[i] * clampedDt) * dFactor;
      this.vel[b + 2] *= dFactor;

      this.pos[b] += this.vel[b] * clampedDt;
      this.pos[b + 1] += this.vel[b + 1] * clampedDt;
      this.pos[b + 2] += this.vel[b + 2] * clampedDt;

      const s = this.sizeStart[i] + (this.sizeEnd[i] - this.sizeStart[i]) * t;
      _pos.set(this.pos[b], this.pos[b + 1], this.pos[b + 2]);
      _scale.set(s, s, s);
      _mat.compose(_pos, _quat, _scale);
      this.mesh.setMatrixAt(i, _mat);

      _col.setRGB(
        this.colorStart[b] + (this.colorEnd[b] - this.colorStart[b]) * t,
        this.colorStart[b + 1] + (this.colorEnd[b + 1] - this.colorStart[b + 1]) * t,
        this.colorStart[b + 2] + (this.colorEnd[b + 2] - this.colorStart[b + 2]) * t
      );
      this.mesh.setColorAt(i, _col);
    }

    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    if (this.ownsGeometry) this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

export class RibbonTrail implements Disposable {
  readonly mesh: THREE.Mesh;
  readonly maxSegments: number;
  private readonly width: number;
  private readonly lifetime: number;
  private readonly colorStart: THREE.Color;
  private readonly colorEnd: THREE.Color;

  private readonly samplePos: Float32Array;
  private readonly sampleAges: Float32Array;
  private readonly sampleWidths: Float32Array;
  private sampleCount = 0;

  private readonly vertPositions: Float32Array;
  private readonly vertColors: Float32Array;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly colAttr: THREE.BufferAttribute;

  constructor(options?: RibbonTrailOptions) {
    this.maxSegments = Math.max(4, options?.maxSegments ?? 48);
    this.width = options?.width ?? 0.25;
    this.lifetime = options?.lifetime ?? 0.75;
    this.colorStart = new THREE.Color(options?.colorStart ?? 0xffffff);
    this.colorEnd = new THREE.Color(options?.colorEnd ?? 0x3b82f6);

    const maxVerts = this.maxSegments * 2;
    this.samplePos = new Float32Array(this.maxSegments * 3);
    this.sampleAges = new Float32Array(this.maxSegments);
    this.sampleWidths = new Float32Array(this.maxSegments);

    this.vertPositions = new Float32Array(maxVerts * 3);
    this.vertColors = new Float32Array(maxVerts * 3);
    const uvs = new Float32Array(maxVerts * 2);
    const indices = new Uint16Array((this.maxSegments - 1) * 6);

    for (let i = 0; i < this.maxSegments; i++) {
      const u = i / (this.maxSegments - 1);
      uvs[i * 4] = u;
      uvs[i * 4 + 1] = 0;
      uvs[i * 4 + 2] = u;
      uvs[i * 4 + 3] = 1;
    }

    for (let i = 0; i < this.maxSegments - 1; i++) {
      const v = i * 2;
      const b = i * 6;
      indices[b] = v;
      indices[b + 1] = v + 1;
      indices[b + 2] = v + 2;
      indices[b + 3] = v + 1;
      indices[b + 4] = v + 3;
      indices[b + 5] = v + 2;
    }

    const geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.vertPositions, 3);
    this.colAttr = new THREE.BufferAttribute(this.vertColors, 3);
    geometry.setAttribute('position', this.posAttr);
    geometry.setAttribute('color', this.colAttr);
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.setDrawRange(0, 0);

    const material = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      blending: options?.blending ?? THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
  }

  pushSample(worldPosition: THREE.Vector3, widthScale = 1.0): void {
    // Shift samples backward (head at index 0)
    const limit = Math.min(this.sampleCount, this.maxSegments - 1);
    for (let i = limit; i > 0; i--) {
      this.samplePos[i * 3] = this.samplePos[(i - 1) * 3];
      this.samplePos[i * 3 + 1] = this.samplePos[(i - 1) * 3 + 1];
      this.samplePos[i * 3 + 2] = this.samplePos[(i - 1) * 3 + 2];
      this.sampleAges[i] = this.sampleAges[i - 1];
      this.sampleWidths[i] = this.sampleWidths[i - 1];
    }

    this.samplePos[0] = worldPosition.x;
    this.samplePos[1] = worldPosition.y;
    this.samplePos[2] = worldPosition.z;
    this.sampleAges[0] = 0;
    this.sampleWidths[0] = this.width * widthScale;

    if (this.sampleCount < this.maxSegments) {
      this.sampleCount++;
    }
  }

  update(dt: number, cameraPosition: THREE.Vector3): void {
    if (this.sampleCount < 2) {
      this.mesh.geometry.setDrawRange(0, 0);
      return;
    }

    for (let i = 0; i < this.sampleCount; i++) {
      this.sampleAges[i] += dt;
    }

    // Trim expired tail samples
    while (this.sampleCount > 0 && this.sampleAges[this.sampleCount - 1] >= this.lifetime) {
      this.sampleCount--;
    }

    if (this.sampleCount < 2) {
      this.mesh.geometry.setDrawRange(0, 0);
      return;
    }

    for (let i = 0; i < this.sampleCount; i++) {
      const b = i * 3;
      _pos.set(this.samplePos[b], this.samplePos[b + 1], this.samplePos[b + 2]);

      if (i < this.sampleCount - 1) {
        const nb = (i + 1) * 3;
        _tangent.set(
          this.samplePos[b] - this.samplePos[nb],
          this.samplePos[b + 1] - this.samplePos[nb + 1],
          this.samplePos[b + 2] - this.samplePos[nb + 2]
        );
      } else {
        const pb = (i - 1) * 3;
        _tangent.set(
          this.samplePos[pb] - this.samplePos[b],
          this.samplePos[pb + 1] - this.samplePos[b + 1],
          this.samplePos[pb + 2] - this.samplePos[b + 2]
        );
      }

      if (_tangent.lengthSq() < 1e-8) _tangent.set(0, 0, 1);
      else _tangent.normalize();

      _toCam.subVectors(cameraPosition, _pos);
      if (_toCam.lengthSq() < 1e-8) _toCam.set(0, 1, 0);
      else _toCam.normalize();

      _side.crossVectors(_tangent, _toCam);
      if (_side.lengthSq() < 1e-8) _side.set(1, 0, 0);
      else _side.normalize();

      const lifeT = THREE.MathUtils.clamp(this.sampleAges[i] / this.lifetime, 0, 1);
      const halfW = this.sampleWidths[i] * 0.5 * (1 - lifeT);

      const v0 = i * 6;
      const v1 = v0 + 3;
      this.vertPositions[v0] = _pos.x - _side.x * halfW;
      this.vertPositions[v0 + 1] = _pos.y - _side.y * halfW;
      this.vertPositions[v0 + 2] = _pos.z - _side.z * halfW;
      this.vertPositions[v1] = _pos.x + _side.x * halfW;
      this.vertPositions[v1 + 1] = _pos.y + _side.y * halfW;
      this.vertPositions[v1 + 2] = _pos.z + _side.z * halfW;

      const fade = 1 - lifeT;
      const cr = (this.colorStart.r + (this.colorEnd.r - this.colorStart.r) * lifeT) * fade;
      const cg = (this.colorStart.g + (this.colorEnd.g - this.colorStart.g) * lifeT) * fade;
      const cb = (this.colorStart.b + (this.colorEnd.b - this.colorStart.b) * lifeT) * fade;

      this.vertColors[v0] = cr;
      this.vertColors[v0 + 1] = cg;
      this.vertColors[v0 + 2] = cb;
      this.vertColors[v1] = cr;
      this.vertColors[v1 + 1] = cg;
      this.vertColors[v1 + 2] = cb;
    }

    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, (this.sampleCount - 1) * 6);
  }

  clear(): void {
    this.sampleCount = 0;
    this.mesh.geometry.setDrawRange(0, 0);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
