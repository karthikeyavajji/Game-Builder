import * as THREE from 'three';
import type { Disposable, PhysicsBodyProxy, WaterHeightFn } from '../contracts/index.js';

export interface BuoyancyOptions {
  resolution?: number;
  fluidDensity?: number;
  gravity?: number;
  linearDrag?: THREE.Vector3;
  angularDrag?: number;
  splashVelocityThreshold?: number;
  splashCooldown?: number;
}

export interface BuoyancySamplePoint {
  localPosition: THREE.Vector3;
  subVolume: number;
  radius: number;
  wasSubmerged: boolean;
  splashCooldownTimer: number;
}

export interface SplashEvent {
  position: THREE.Vector3;
  intensity: number;
}

export interface BuoyancyStepResult {
  submergedRatio: number;
  buoyantForce: THREE.Vector3;
  dragForce: THREE.Vector3;
  netTorque: THREE.Vector3;
  splashes: SplashEvent[];
}

const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _pvec = new THREE.Vector3();
const _qvec = new THREE.Vector3();
const _tvec = new THREE.Vector3();
const _rayOrigin = new THREE.Vector3();
const _rayDir = new THREE.Vector3(0, 0, 1);

const _worldSample = new THREE.Vector3();
const _rWorld = new THREE.Vector3();
const _pointVel = new THREE.Vector3();
const _crossTmp = new THREE.Vector3();
const _invQuat = new THREE.Quaternion();
const _localVel = new THREE.Vector3();
const _localDrag = new THREE.Vector3();
const _worldDrag = new THREE.Vector3();
const _forceTmp = new THREE.Vector3();

function rayTriangleIntersect(
  orig: THREE.Vector3,
  dir: THREE.Vector3,
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3
): boolean {
  _e1.subVectors(b, a);
  _e2.subVectors(c, a);
  _pvec.crossVectors(dir, _e2);
  const det = _e1.dot(_pvec);
  if (Math.abs(det) < 1e-10) return false;
  const invDet = 1 / det;
  _tvec.subVectors(orig, a);
  const u = _tvec.dot(_pvec) * invDet;
  if (u < 0 || u > 1) return false;
  _qvec.crossVectors(_tvec, _e1);
  const v = dir.dot(_qvec) * invDet;
  if (v < 0 || u + v > 1) return false;
  const t = _e2.dot(_qvec) * invDet;
  return t > 1e-6;
}

export class HullBuoyancySolver implements Disposable {
  readonly samples: BuoyancySamplePoint[] = [];
  readonly totalVolume: number;
  private readonly fluidDensity: number;
  private readonly gravity: number;
  private readonly linearDrag: THREE.Vector3;
  private readonly angularDrag: number;
  private readonly splashVelocityThreshold: number;
  private readonly splashCooldown: number;

  private readonly splashPool: SplashEvent[] = [];
  private readonly stepResult: BuoyancyStepResult = {
    submergedRatio: 0,
    buoyantForce: new THREE.Vector3(),
    dragForce: new THREE.Vector3(),
    netTorque: new THREE.Vector3(),
    splashes: [],
  };

  constructor(geometry: THREE.BufferGeometry, options?: BuoyancyOptions) {
    const res = Math.max(2, Math.min(10, options?.resolution ?? 4));
    this.fluidDensity = options?.fluidDensity ?? 1000;
    this.gravity = options?.gravity ?? 9.81;
    this.linearDrag = options?.linearDrag?.clone() ?? new THREE.Vector3(2.8, 4.5, 0.7);
    this.angularDrag = options?.angularDrag ?? 2.4;
    this.splashVelocityThreshold = options?.splashVelocityThreshold ?? 1.8;
    this.splashCooldown = options?.splashCooldown ?? 0.25;

    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox ? geometry.boundingBox.clone() : new THREE.Box3();
    const size = new THREE.Vector3();
    bounds.getSize(size);

    const posAttr = geometry.getAttribute('position');
    const indexAttr = geometry.getIndex();

    // Compute approximate mesh volume via divergence theorem
    let signedVol = 0;
    const tris: Array<[THREE.Vector3, THREE.Vector3, THREE.Vector3]> = [];
    if (posAttr) {
      const count = indexAttr ? indexAttr.count : posAttr.count;
      const triCount = Math.floor(count / 3);
      for (let i = 0; i < triCount; i++) {
        const i0 = indexAttr ? indexAttr.getX(i * 3) : i * 3;
        const i1 = indexAttr ? indexAttr.getX(i * 3 + 1) : i * 3 + 1;
        const i2 = indexAttr ? indexAttr.getX(i * 3 + 2) : i * 3 + 2;
        const a = new THREE.Vector3().fromBufferAttribute(posAttr, i0);
        const b = new THREE.Vector3().fromBufferAttribute(posAttr, i1);
        const c = new THREE.Vector3().fromBufferAttribute(posAttr, i2);
        tris.push([a, b, c]);
        signedVol += a.dot(_e1.crossVectors(b, c));
      }
    }

    const boxVol = Math.max(1e-5, size.x * size.y * size.z);
    const computedVol = Math.abs(signedVol) / 6;
    this.totalVolume = computedVol > 1e-5 ? computedVol : boxVol * 0.65;

    // Sample interior points via ray-parity inside AABB grid
    const cellRadius = Math.max(
      0.04,
      Math.min(size.x, size.y, size.z) / (res * 2)
    );
    const insidePoints: THREE.Vector3[] = [];

    for (let ix = 0; ix < res; ix++) {
      const fx = (ix + 0.5) / res;
      const px = bounds.min.x + fx * size.x;
      for (let iy = 0; iy < res; iy++) {
        const fy = (iy + 0.5) / res;
        const py = bounds.min.y + fy * size.y;
        for (let iz = 0; iz < res; iz++) {
          const fz = (iz + 0.5) / res;
          const pz = bounds.min.z + fz * size.z;

          if (tris.length > 0 && computedVol > 1e-5) {
            _rayOrigin.set(px, py, pz);
            let hits = 0;
            for (let t = 0; t < tris.length; t++) {
              if (rayTriangleIntersect(_rayOrigin, _rayDir, tris[t][0], tris[t][1], tris[t][2])) {
                hits++;
              }
            }
            if ((hits & 1) === 1) {
              insidePoints.push(new THREE.Vector3(px, py, pz));
            }
          }
        }
      }
    }

    // Fallback for open/thin geometries
    if (insidePoints.length === 0) {
      for (let ix = 0; ix < res; ix++) {
        const px = bounds.min.x + ((ix + 0.5) / res) * size.x;
        for (let iy = 0; iy < res; iy++) {
          const py = bounds.min.y + ((iy + 0.5) / res) * size.y;
          for (let iz = 0; iz < res; iz++) {
            const pz = bounds.min.z + ((iz + 0.5) / res) * size.z;
            insidePoints.push(new THREE.Vector3(px, py, pz));
          }
        }
      }
    }

    const subVol = this.totalVolume / Math.max(1, insidePoints.length);
    for (let i = 0; i < insidePoints.length; i++) {
      this.samples.push({
        localPosition: insidePoints[i],
        subVolume: subVol,
        radius: cellRadius,
        wasSubmerged: false,
        splashCooldownTimer: 0,
      });
      this.splashPool.push({
        position: new THREE.Vector3(),
        intensity: 0,
      });
    }
  }

  step(
    body: PhysicsBodyProxy,
    time: number,
    dt: number,
    waterHeightFn: WaterHeightFn
  ): BuoyancyStepResult {
    const out = this.stepResult;
    out.buoyantForce.set(0, 0, 0);
    out.dragForce.set(0, 0, 0);
    out.netTorque.set(0, 0, 0);
    out.splashes.length = 0;

    if (this.samples.length === 0) {
      out.submergedRatio = 0;
      return out;
    }

    let submergedSum = 0;
    let splashIdx = 0;

    for (let i = 0; i < this.samples.length; i++) {
      const s = this.samples[i];
      if (s.splashCooldownTimer > 0) {
        s.splashCooldownTimer = Math.max(0, s.splashCooldownTimer - dt);
      }

      _rWorld.copy(s.localPosition).applyQuaternion(body.quaternion);
      _worldSample.copy(body.position).add(_rWorld);

      const waterY = waterHeightFn(_worldSample.x, _worldSample.z, time);
      const depth = waterY - _worldSample.y;
      const ratio = THREE.MathUtils.clamp(depth / (s.radius * 2) + 0.5, 0, 1);

      if (ratio <= 0) {
        s.wasSubmerged = false;
        continue;
      }

      submergedSum += ratio;

      // Velocity of sample point in world space: v + omega x r
      _crossTmp.crossVectors(body.angularVelocity, _rWorld);
      _pointVel.copy(body.linearVelocity).add(_crossTmp);

      if (!s.wasSubmerged && s.splashCooldownTimer <= 0) {
        const entrySpeed = -_pointVel.y;
        if (entrySpeed >= this.splashVelocityThreshold && splashIdx < this.splashPool.length) {
          const ev = this.splashPool[splashIdx++];
          ev.position.set(_worldSample.x, waterY, _worldSample.z);
          ev.intensity = THREE.MathUtils.clamp(entrySpeed / 8, 0.1, 1.5);
          out.splashes.push(ev);
          s.splashCooldownTimer = this.splashCooldown;
        }
      }
      s.wasSubmerged = true;

      // Buoyant upward force
      const fy = this.fluidDensity * this.gravity * s.subVolume * ratio;
      _forceTmp.set(0, fy, 0);
      out.buoyantForce.add(_forceTmp);
      body.applyForceAtPoint(_forceTmp, _worldSample);

      // Torque contribution r x F
      _crossTmp.crossVectors(_rWorld, _forceTmp);
      out.netTorque.add(_crossTmp);
    }

    const submergedRatio = submergedSum / this.samples.length;
    out.submergedRatio = submergedRatio;

    if (submergedRatio > 0) {
      // Anisotropic quadratic hull drag in body local frame
      _invQuat.copy(body.quaternion).invert();
      _localVel.copy(body.linearVelocity).applyQuaternion(_invQuat);

      const scale = submergedRatio * Math.max(0.1, body.mass * 0.25);
      _localDrag.set(
        -this.linearDrag.x * _localVel.x * (0.4 + Math.abs(_localVel.x)) * scale,
        -this.linearDrag.y * _localVel.y * (0.4 + Math.abs(_localVel.y)) * scale,
        -this.linearDrag.z * _localVel.z * (0.4 + Math.abs(_localVel.z)) * scale
      );
      _worldDrag.copy(_localDrag).applyQuaternion(body.quaternion);
      out.dragForce.copy(_worldDrag);
      body.applyForceAtPoint(_worldDrag, body.position);

      // Angular water damping
      const angDamp = Math.max(0, 1 - this.angularDrag * submergedRatio * dt);
      body.angularVelocity.multiplyScalar(angDamp);
    }

    return out;
  }

  dispose(): void {
    this.samples.length = 0;
    this.splashPool.length = 0;
  }
}
