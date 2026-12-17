import * as THREE from 'three';
import type { Disposable, PhysicsBodyProxy } from '../contracts/index.js';

export interface DirectionalGravityRegion {
  id: string;
  bounds: THREE.Box3;
  acceleration: THREE.Vector3;
  priority?: number;
  override?: boolean;
}

export interface RadialGravityAttractor {
  id: string;
  center: THREE.Vector3;
  gravitationalStrength: number; // G * M (positive attracts inward, negative repels)
  minRadius?: number;
  maxRadius?: number;
  surfaceRadius?: number;
  uniformInSphere?: boolean;
}

export interface SurfaceNormalAttractor {
  id: string;
  bounds?: THREE.Box3;
  sampleSurfaceNormal: (worldPosition: THREE.Vector3, outNormal: THREE.Vector3) => number | null;
  gravityMagnitude: number;
  maxEffectiveDistance?: number;
}

export interface GravityFieldOptions {
  defaultGravity?: THREE.Vector3;
}

const _delta = new THREE.Vector3();
const _surfaceNormal = new THREE.Vector3();
const _upVec = new THREE.Vector3();
const _alignAxis = new THREE.Vector3();
const _deltaQuat = new THREE.Quaternion();
const _targetQuat = new THREE.Quaternion();

export function computeSurfaceAlignQuaternion(
  currentQuat: THREE.Quaternion,
  surfaceNormal: THREE.Vector3,
  dt: number,
  slerpSpeed = 12,
  out: THREE.Quaternion = new THREE.Quaternion()
): THREE.Quaternion {
  out.copy(currentQuat);
  const nLen = surfaceNormal.length();
  if (nLen < 1e-6) return out;

  _surfaceNormal.copy(surfaceNormal).divideScalar(nLen);
  _upVec.set(0, 1, 0).applyQuaternion(currentQuat).normalize();

  const dot = THREE.MathUtils.clamp(_upVec.dot(_surfaceNormal), -1, 1);
  if (dot > 0.99999) {
    return out;
  }

  if (dot < -0.99999) {
    // 180-degree flip: rotate smoothly around local right/forward axis
    _alignAxis.set(1, 0, 0).applyQuaternion(currentQuat).normalize();
    _deltaQuat.setFromAxisAngle(_alignAxis, Math.PI);
  } else {
    _deltaQuat.setFromUnitVectors(_upVec, _surfaceNormal);
  }

  _targetQuat.multiplyQuaternions(_deltaQuat, currentQuat).normalize();
  const t = dt <= 0 ? 1 : 1 - Math.exp(-Math.max(0.001, slerpSpeed) * dt);
  out.slerp(_targetQuat, THREE.MathUtils.clamp(t, 0, 1)).normalize();
  return out;
}

export class GravityFieldSolver implements Disposable {
  public readonly defaultGravity = new THREE.Vector3(0, -9.81, 0);
  private readonly regions: DirectionalGravityRegion[] = [];
  private readonly radialAttractors: RadialGravityAttractor[] = [];
  private readonly surfaceAttractors: SurfaceNormalAttractor[] = [];

  private readonly scratchAccel = new THREE.Vector3();
  private readonly scratchNormal = new THREE.Vector3();

  constructor(options: GravityFieldOptions = {}) {
    if (options.defaultGravity) {
      this.defaultGravity.copy(options.defaultGravity);
    }
  }

  public addDirectionalRegion(region: DirectionalGravityRegion): void {
    this.removeById(region.id);
    this.regions.push({
      id: region.id,
      bounds: region.bounds.clone(),
      acceleration: region.acceleration.clone(),
      priority: region.priority ?? 0,
      override: region.override ?? true,
    });
  }

  public addRadialAttractor(attractor: RadialGravityAttractor): void {
    this.removeById(attractor.id);
    this.radialAttractors.push({
      ...attractor,
      center: attractor.center.clone(),
      minRadius: attractor.minRadius ?? 0.5,
      maxRadius: attractor.maxRadius ?? Infinity,
    });
  }

  public addSurfaceAttractor(attractor: SurfaceNormalAttractor): void {
    this.removeById(attractor.id);
    this.surfaceAttractors.push({
      ...attractor,
      bounds: attractor.bounds ? attractor.bounds.clone() : undefined,
      maxEffectiveDistance: attractor.maxEffectiveDistance ?? Infinity,
    });
  }

  public removeById(id: string): boolean {
    let removed = false;
    for (let i = this.regions.length - 1; i >= 0; i--) {
      if (this.regions[i].id === id) {
        this.regions.splice(i, 1);
        removed = true;
      }
    }
    for (let i = this.radialAttractors.length - 1; i >= 0; i--) {
      if (this.radialAttractors[i].id === id) {
        this.radialAttractors.splice(i, 1);
        removed = true;
      }
    }
    for (let i = this.surfaceAttractors.length - 1; i >= 0; i--) {
      if (this.surfaceAttractors[i].id === id) {
        this.surfaceAttractors.splice(i, 1);
        removed = true;
      }
    }
    return removed;
  }

  public computeAcceleration(
    worldPosition: THREE.Vector3,
    out: THREE.Vector3 = new THREE.Vector3()
  ): THREE.Vector3 {
    out.set(0, 0, 0);

    // Check highest-priority matching directional region
    let bestOverride: DirectionalGravityRegion | null = null;
    for (let i = 0; i < this.regions.length; i++) {
      const reg = this.regions[i];
      if (!reg.bounds.containsPoint(worldPosition)) continue;
      if (reg.override) {
        if (!bestOverride || (reg.priority ?? 0) >= (bestOverride.priority ?? 0)) {
          bestOverride = reg;
        }
      } else {
        out.add(reg.acceleration);
      }
    }

    if (bestOverride) {
      out.add(bestOverride.acceleration);
      return out;
    }

    let contributed = out.lengthSq() > 0;

    // Accumulate radial point/planet attractors
    for (let i = 0; i < this.radialAttractors.length; i++) {
      const a = this.radialAttractors[i];
      _delta.subVectors(a.center, worldPosition);
      const distSq = _delta.lengthSq();
      if (distSq < 1e-10) continue;

      const dist = Math.sqrt(distSq);
      if (dist > (a.maxRadius ?? Infinity)) continue;

      contributed = true;
      _delta.divideScalar(dist);

      if (a.uniformInSphere) {
        out.addScaledVector(_delta, a.gravitationalStrength);
      } else {
        const effR = Math.max(a.minRadius ?? 0.5, a.surfaceRadius ?? dist);
        const denomR = Math.max(effR, dist);
        const mag = a.gravitationalStrength / (denomR * denomR);
        out.addScaledVector(_delta, mag);
      }
    }

    // Accumulate surface-normal attractors
    for (let i = 0; i < this.surfaceAttractors.length; i++) {
      const sa = this.surfaceAttractors[i];
      if (sa.bounds && !sa.bounds.containsPoint(worldPosition)) continue;
      const dist = sa.sampleSurfaceNormal(worldPosition, this.scratchNormal);
      if (dist === null || dist > (sa.maxEffectiveDistance ?? Infinity)) continue;
      if (this.scratchNormal.lengthSq() < 1e-8) continue;

      contributed = true;
      this.scratchNormal.normalize();
      out.addScaledVector(this.scratchNormal, -sa.gravityMagnitude);
    }

    if (!contributed) {
      out.copy(this.defaultGravity);
    }

    return out;
  }

  public computeUpVector(
    worldPosition: THREE.Vector3,
    out: THREE.Vector3 = new THREE.Vector3()
  ): THREE.Vector3 {
    this.computeAcceleration(worldPosition, out);
    if (out.lengthSq() < 1e-8) {
      return out.set(0, 1, 0);
    }
    return out.negate().normalize();
  }

  public applyToBody(body: PhysicsBodyProxy, dt: number): THREE.Vector3 {
    const g = this.computeAcceleration(body.position, this.scratchAccel);
    body.linearVelocity.addScaledVector(g, dt);
    return g;
  }

  public clear(): void {
    this.regions.length = 0;
    this.radialAttractors.length = 0;
    this.surfaceAttractors.length = 0;
  }

  public dispose(): void {
    this.clear();
  }
}
