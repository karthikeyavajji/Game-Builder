import * as THREE from 'three';
import type { Disposable, RaycastHit, RaycastQueryFn } from '../contracts/index.js';

export interface SurfaceBallisticMaterial {
  hardness?: number;
  resistance?: number;
  restitution?: number;
  ricochetBoost?: number;
}

export interface ProjectileSpawnOptions {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  mass?: number;
  dragAreaCoeff?: number;
  penetrationPower?: number;
  ricochetThresholdCos?: number;
  maxBounces?: number;
  maxPenetrations?: number;
  maxAge?: number;
  gravityScale?: number;
  userTag?: number;
}

export interface ProjectileState {
  readonly id: number;
  active: boolean;
  readonly position: THREE.Vector3;
  readonly previousPosition: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  mass: number;
  dragAreaCoeff: number;
  penetrationPower: number;
  ricochetThresholdCos: number;
  bouncesRemaining: number;
  penetrationsRemaining: number;
  age: number;
  maxAge: number;
  gravityScale: number;
  userTag: number;
}

export interface BallisticImpactEvent {
  projectile: ProjectileState;
  hit: RaycastHit;
  incidentVelocity: THREE.Vector3;
  incidentSpeed: number;
  impactEnergy: number;
  cosIncidence: number;
}

export interface BallisticSystemOptions {
  maxProjectiles?: number;
  gravity?: THREE.Vector3;
  wind?: THREE.Vector3;
  airDensity?: number;
  materialResolver?: (objectId: string | undefined, hit: RaycastHit) => SurfaceBallisticMaterial | undefined;
  onHit?: (event: BallisticImpactEvent) => void;
  onRicochet?: (event: BallisticImpactEvent, reflectedVelocity: THREE.Vector3) => void;
  onPenetrate?: (event: BallisticImpactEvent, exitPosition: THREE.Vector3, exitVelocity: THREE.Vector3) => void;
  onExpire?: (projectile: ProjectileState) => void;
}

export interface ShockwaveFalloffResult {
  distance: number;
  attenuation: number;
  impulse: THREE.Vector3;
}

const _shockDir = new THREE.Vector3();

export function computeShockwaveFalloff(
  origin: THREE.Vector3,
  targetPos: THREE.Vector3,
  radius: number,
  peakImpulse: number,
  out: ShockwaveFalloffResult = {
    distance: 0,
    attenuation: 0,
    impulse: new THREE.Vector3(),
  }
): ShockwaveFalloffResult {
  _shockDir.subVectors(targetPos, origin);
  const dist = _shockDir.length();
  out.distance = dist;

  if (radius <= 1e-6 || dist >= radius) {
    out.attenuation = 0;
    out.impulse.set(0, 0, 0);
    return out;
  }

  const normalized = 1 - dist / radius;
  const attenuation = normalized * normalized;
  out.attenuation = attenuation;

  if (dist > 1e-6) {
    _shockDir.divideScalar(dist);
  } else {
    _shockDir.set(0, 1, 0);
  }
  out.impulse.copy(_shockDir).multiplyScalar(peakImpulse * attenuation);
  return out;
}

export class BallisticSystem implements Disposable {
  public readonly maxProjectiles: number;
  public readonly gravity = new THREE.Vector3(0, -9.81, 0);
  public readonly wind = new THREE.Vector3(0, 0, 0);
  public airDensity: number;
  public materialResolver?: (objectId: string | undefined, hit: RaycastHit) => SurfaceBallisticMaterial | undefined;
  public onHit?: (event: BallisticImpactEvent) => void;
  public onRicochet?: (event: BallisticImpactEvent, reflectedVelocity: THREE.Vector3) => void;
  public onPenetrate?: (event: BallisticImpactEvent, exitPosition: THREE.Vector3, exitVelocity: THREE.Vector3) => void;
  public onExpire?: (projectile: ProjectileState) => void;

  private readonly pool: ProjectileState[] = [];
  private readonly activeIndices: number[] = [];
  private nextSpawnId = 1;

  // Scratch vectors & event object to eliminate per-frame heap allocations
  private readonly scratchRelVel = new THREE.Vector3();
  private readonly scratchAccel = new THREE.Vector3();
  private readonly scratchSegDir = new THREE.Vector3();
  private readonly scratchNormal = new THREE.Vector3();
  private readonly scratchReflected = new THREE.Vector3();
  private readonly scratchExitPos = new THREE.Vector3();
  private readonly scratchExitVel = new THREE.Vector3();
  private readonly scratchEvent: BallisticImpactEvent;

  constructor(options: BallisticSystemOptions = {}) {
    this.maxProjectiles = Math.max(1, Math.floor(options.maxProjectiles ?? 256));
    if (options.gravity) this.gravity.copy(options.gravity);
    if (options.wind) this.wind.copy(options.wind);
    this.airDensity = Math.max(0, options.airDensity ?? 1.225);
    this.materialResolver = options.materialResolver;
    this.onHit = options.onHit;
    this.onRicochet = options.onRicochet;
    this.onPenetrate = options.onPenetrate;
    this.onExpire = options.onExpire;

    for (let i = 0; i < this.maxProjectiles; i++) {
      this.pool.push({
        id: i,
        active: false,
        position: new THREE.Vector3(),
        previousPosition: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        mass: 0.01,
        dragAreaCoeff: 0.0001,
        penetrationPower: 1.0,
        ricochetThresholdCos: 0.35,
        bouncesRemaining: 1,
        penetrationsRemaining: 1,
        age: 0,
        maxAge: 5.0,
        gravityScale: 1.0,
        userTag: 0,
      });
    }

    this.scratchEvent = {
      projectile: this.pool[0],
      hit: { point: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), distance: 0 },
      incidentVelocity: new THREE.Vector3(),
      incidentSpeed: 0,
      impactEnergy: 0,
      cosIncidence: 0,
    };
  }

  public get activeCount(): number {
    return this.activeIndices.length;
  }

  public spawn(options: ProjectileSpawnOptions): ProjectileState | null {
    let slotIdx = -1;
    for (let i = 0; i < this.pool.length; i++) {
      if (!this.pool[i].active) {
        slotIdx = i;
        break;
      }
    }

    if (slotIdx === -1) {
      // Recycle oldest active projectile to keep fixed pool allocation
      if (this.activeIndices.length === 0) return null;
      slotIdx = this.activeIndices.shift()!;
      const recycled = this.pool[slotIdx];
      recycled.active = false;
      this.onExpire?.(recycled);
    }

    const p = this.pool[slotIdx];
    p.active = true;
    p.position.copy(options.position);
    p.previousPosition.copy(options.position);
    p.velocity.copy(options.velocity);
    p.mass = Math.max(1e-5, options.mass ?? 0.01);
    p.dragAreaCoeff = Math.max(0, options.dragAreaCoeff ?? 0.00008);
    p.penetrationPower = Math.max(0, options.penetrationPower ?? 1.0);
    p.ricochetThresholdCos = THREE.MathUtils.clamp(options.ricochetThresholdCos ?? 0.35, 0, 1);
    p.bouncesRemaining = Math.max(0, Math.floor(options.maxBounces ?? 1));
    p.penetrationsRemaining = Math.max(0, Math.floor(options.maxPenetrations ?? 1));
    p.age = 0;
    p.maxAge = Math.max(1e-3, options.maxAge ?? 5.0);
    p.gravityScale = options.gravityScale ?? 1.0;
    p.userTag = options.userTag ?? this.nextSpawnId++;
    this.activeIndices.push(slotIdx);
    return p;
  }

  public forEachActive(visitor: (projectile: ProjectileState) => void): void {
    for (let i = 0; i < this.activeIndices.length; i++) {
      const p = this.pool[this.activeIndices[i]];
      if (p.active) visitor(p);
    }
  }

  public step(dt: number, raycast?: RaycastQueryFn): void {
    if (dt <= 0) return;

    for (let i = this.activeIndices.length - 1; i >= 0; i--) {
      const poolIndex = this.activeIndices[i];
      const p = this.pool[poolIndex];
      if (!p.active) {
        this.deactivateAtActiveIndex(i);
        continue;
      }

      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.onExpire?.(p);
        this.deactivateAtActiveIndex(i);
        continue;
      }

      p.previousPosition.copy(p.position);

      // Relative airflow velocity (projectile velocity - wind)
      this.scratchRelVel.subVectors(p.velocity, this.wind);
      const relSpeed = this.scratchRelVel.length();

      // Quadratic aerodynamic drag: F_d = -0.5 * rho * (Cd * A) * |v_rel| * v_rel
      const dragFactor = (0.5 * this.airDensity * p.dragAreaCoeff * relSpeed) / p.mass;
      this.scratchAccel
        .copy(this.gravity)
        .multiplyScalar(p.gravityScale)
        .addScaledVector(this.scratchRelVel, -dragFactor);

      // Semi-implicit Euler integration
      p.velocity.addScaledVector(this.scratchAccel, dt);
      p.position.addScaledVector(p.velocity, dt);

      if (!raycast) continue;

      this.scratchSegDir.subVectors(p.position, p.previousPosition);
      const segLen = this.scratchSegDir.length();
      if (segLen <= 1e-7) continue;
      this.scratchSegDir.divideScalar(segLen);

      const hit = raycast(p.previousPosition, this.scratchSegDir, segLen);
      if (!hit || hit.distance > segLen) continue;

      const speed = p.velocity.length();
      this.scratchNormal.copy(hit.normal);
      if (this.scratchNormal.lengthSq() > 1e-8) {
        this.scratchNormal.normalize();
      } else {
        this.scratchNormal.copy(this.scratchSegDir).negate();
      }

      // Ensure normal opposes incoming velocity
      const incomingDotN = this.scratchSegDir.dot(this.scratchNormal);
      if (incomingDotN > 0) {
        this.scratchNormal.negate();
      }
      const cosIncidence = THREE.MathUtils.clamp(-this.scratchSegDir.dot(this.scratchNormal), 0, 1);

      const mat = this.materialResolver?.(hit.objectId, hit);
      const hardness = Math.max(0.05, mat?.hardness ?? 1.0);
      const resistance = Math.max(0.05, mat?.resistance ?? 1.0);
      const restitution = THREE.MathUtils.clamp(mat?.restitution ?? 0.65, 0.05, 0.99);
      const ricochetBoost = mat?.ricochetBoost ?? 0;

      this.scratchEvent.projectile = p;
      this.scratchEvent.hit = hit;
      this.scratchEvent.incidentVelocity.copy(p.velocity);
      this.scratchEvent.incidentSpeed = speed;
      this.scratchEvent.impactEnergy = 0.5 * p.mass * speed * speed;
      this.scratchEvent.cosIncidence = cosIncidence;

      const effectiveRicochetCos = THREE.MathUtils.clamp(
        p.ricochetThresholdCos + ricochetBoost * 0.25,
        0,
        0.95
      );

      // 1. Ricochet check at grazing angles on sufficiently hard surfaces
      if (
        p.bouncesRemaining > 0 &&
        cosIncidence > 0 &&
        cosIncidence < effectiveRicochetCos &&
        speed > 1.0
      ) {
        p.bouncesRemaining--;
        const vn = p.velocity.dot(this.scratchNormal);
        this.scratchReflected.copy(p.velocity).addScaledVector(this.scratchNormal, -(1 + restitution) * vn);
        const tangentDamping = THREE.MathUtils.clamp(1 - 0.15 * hardness, 0.4, 0.98);
        this.scratchReflected.multiplyScalar(tangentDamping);

        p.position.copy(hit.point).addScaledVector(this.scratchNormal, 1e-3);
        p.velocity.copy(this.scratchReflected);
        this.onRicochet?.(this.scratchEvent, this.scratchReflected);
        continue;
      }

      // 2. Penetration check when penetrationPower exceeds material resistance
      const requiredResistance = resistance * (1 + (1 - cosIncidence) * 0.5);
      if (p.penetrationsRemaining > 0 && p.penetrationPower > requiredResistance) {
        p.penetrationsRemaining--;
        const retention = THREE.MathUtils.clamp(
          1 - requiredResistance / Math.max(p.penetrationPower * 1.15, 1e-4),
          0.15,
          0.95
        );
        p.penetrationPower = Math.max(0, p.penetrationPower - requiredResistance * 0.65);

        this.scratchExitPos.copy(hit.point).addScaledVector(this.scratchSegDir, 0.05);
        this.scratchExitVel.copy(p.velocity).multiplyScalar(retention);

        p.position.copy(this.scratchExitPos);
        p.velocity.copy(this.scratchExitVel);
        this.onPenetrate?.(this.scratchEvent, this.scratchExitPos, this.scratchExitVel);
        continue;
      }

      // 3. Full stop impact
      p.position.copy(hit.point);
      this.onHit?.(this.scratchEvent);
      p.active = false;
      this.deactivateAtActiveIndex(i);
    }
  }

  public clear(): void {
    for (let i = 0; i < this.pool.length; i++) {
      this.pool[i].active = false;
    }
    this.activeIndices.length = 0;
  }

  public dispose(): void {
    this.clear();
  }

  private deactivateAtActiveIndex(activeIdx: number): void {
    const last = this.activeIndices.length - 1;
    if (activeIdx !== last) {
      this.activeIndices[activeIdx] = this.activeIndices[last];
    }
    this.activeIndices.pop();
  }
}
