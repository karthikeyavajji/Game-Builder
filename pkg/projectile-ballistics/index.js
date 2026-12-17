// src/projectile-ballistics/index.ts
import * as THREE from "three";
var _shockDir = new THREE.Vector3();
function computeShockwaveFalloff(origin, targetPos, radius, peakImpulse, out = {
  distance: 0,
  attenuation: 0,
  impulse: new THREE.Vector3()
}) {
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
var BallisticSystem = class {
  constructor(options = {}) {
    this.gravity = new THREE.Vector3(0, -9.81, 0);
    this.wind = new THREE.Vector3(0, 0, 0);
    this.pool = [];
    this.activeIndices = [];
    this.nextSpawnId = 1;
    // Scratch vectors & event object to eliminate per-frame heap allocations
    this.scratchRelVel = new THREE.Vector3();
    this.scratchAccel = new THREE.Vector3();
    this.scratchSegDir = new THREE.Vector3();
    this.scratchNormal = new THREE.Vector3();
    this.scratchReflected = new THREE.Vector3();
    this.scratchExitPos = new THREE.Vector3();
    this.scratchExitVel = new THREE.Vector3();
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
        dragAreaCoeff: 1e-4,
        penetrationPower: 1,
        ricochetThresholdCos: 0.35,
        bouncesRemaining: 1,
        penetrationsRemaining: 1,
        age: 0,
        maxAge: 5,
        gravityScale: 1,
        userTag: 0
      });
    }
    this.scratchEvent = {
      projectile: this.pool[0],
      hit: { point: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), distance: 0 },
      incidentVelocity: new THREE.Vector3(),
      incidentSpeed: 0,
      impactEnergy: 0,
      cosIncidence: 0
    };
  }
  get activeCount() {
    return this.activeIndices.length;
  }
  spawn(options) {
    let slotIdx = -1;
    for (let i = 0; i < this.pool.length; i++) {
      if (!this.pool[i].active) {
        slotIdx = i;
        break;
      }
    }
    if (slotIdx === -1) {
      if (this.activeIndices.length === 0) return null;
      slotIdx = this.activeIndices.shift();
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
    p.dragAreaCoeff = Math.max(0, options.dragAreaCoeff ?? 8e-5);
    p.penetrationPower = Math.max(0, options.penetrationPower ?? 1);
    p.ricochetThresholdCos = THREE.MathUtils.clamp(options.ricochetThresholdCos ?? 0.35, 0, 1);
    p.bouncesRemaining = Math.max(0, Math.floor(options.maxBounces ?? 1));
    p.penetrationsRemaining = Math.max(0, Math.floor(options.maxPenetrations ?? 1));
    p.age = 0;
    p.maxAge = Math.max(1e-3, options.maxAge ?? 5);
    p.gravityScale = options.gravityScale ?? 1;
    p.userTag = options.userTag ?? this.nextSpawnId++;
    this.activeIndices.push(slotIdx);
    return p;
  }
  forEachActive(visitor) {
    for (let i = 0; i < this.activeIndices.length; i++) {
      const p = this.pool[this.activeIndices[i]];
      if (p.active) visitor(p);
    }
  }
  step(dt, raycast) {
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
      this.scratchRelVel.subVectors(p.velocity, this.wind);
      const relSpeed = this.scratchRelVel.length();
      const dragFactor = 0.5 * this.airDensity * p.dragAreaCoeff * relSpeed / p.mass;
      this.scratchAccel.copy(this.gravity).multiplyScalar(p.gravityScale).addScaledVector(this.scratchRelVel, -dragFactor);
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
      const incomingDotN = this.scratchSegDir.dot(this.scratchNormal);
      if (incomingDotN > 0) {
        this.scratchNormal.negate();
      }
      const cosIncidence = THREE.MathUtils.clamp(-this.scratchSegDir.dot(this.scratchNormal), 0, 1);
      const mat = this.materialResolver?.(hit.objectId, hit);
      const hardness = Math.max(0.05, mat?.hardness ?? 1);
      const resistance = Math.max(0.05, mat?.resistance ?? 1);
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
      if (p.bouncesRemaining > 0 && cosIncidence > 0 && cosIncidence < effectiveRicochetCos && speed > 1) {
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
      p.position.copy(hit.point);
      this.onHit?.(this.scratchEvent);
      p.active = false;
      this.deactivateAtActiveIndex(i);
    }
  }
  clear() {
    for (let i = 0; i < this.pool.length; i++) {
      this.pool[i].active = false;
    }
    this.activeIndices.length = 0;
  }
  dispose() {
    this.clear();
  }
  deactivateAtActiveIndex(activeIdx) {
    const last = this.activeIndices.length - 1;
    if (activeIdx !== last) {
      this.activeIndices[activeIdx] = this.activeIndices[last];
    }
    this.activeIndices.pop();
  }
};
export {
  BallisticSystem,
  computeShockwaveFalloff
};
//# sourceMappingURL=index.js.map
