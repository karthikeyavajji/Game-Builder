// src/camera-rig/index.ts
import * as THREE from "three";
var DEFAULT_PROFILES = {
  orbit: {
    distance: 6.5,
    shoulderOffsetX: 0,
    heightOffset: 1.6,
    fov: 55,
    pitchMin: -1.15,
    pitchMax: 1.25,
    lookAheadScale: 0.15
  },
  "first-person": {
    distance: 0.01,
    shoulderOffsetX: 0,
    heightOffset: 1.65,
    fov: 72,
    pitchMin: -1.45,
    pitchMax: 1.45,
    lookAheadScale: 0
  },
  "shoulder-aim": {
    distance: 2.2,
    shoulderOffsetX: 0.65,
    heightOffset: 1.55,
    fov: 44,
    pitchMin: -1.1,
    pitchMax: 1.1,
    lookAheadScale: 0.08
  },
  "top-down": {
    distance: 18,
    shoulderOffsetX: 0,
    heightOffset: 0.5,
    fov: 48,
    pitchMin: 0.85,
    pitchMax: 1.45,
    lookAheadScale: 0.35
  },
  "vehicle-follow": {
    distance: 7.5,
    shoulderOffsetX: 0,
    heightOffset: 2.1,
    fov: 62,
    pitchMin: -0.4,
    pitchMax: 0.9,
    lookAheadScale: 0.25
  }
};
var _targetPivot = new THREE.Vector3();
var _rayDir = new THREE.Vector3();
var _desiredPos = new THREE.Vector3();
var _right = new THREE.Vector3();
var _up = new THREE.Vector3(0, 1, 0);
var _lookTarget = new THREE.Vector3();
var _shakeOffset = new THREE.Vector3();
var _rotQuat = new THREE.Quaternion();
var _euler = new THREE.Euler(0, 0, 0, "YXZ");
var CinemaCameraRig = class {
  constructor(camera, options) {
    this.yaw = 0;
    this.pitch = 0.28;
    this.currentPivot = new THREE.Vector3();
    this.currentPosition = new THREE.Vector3();
    this.trauma = 0;
    this.shakeClock = 0;
    this.shakeBiasDir = new THREE.Vector3(1, 1, 1);
    this.camera = camera;
    this.profiles = { ...DEFAULT_PROFILES };
    this.mode = options?.initialMode ?? "orbit";
    const p = this.profiles[this.mode];
    this.currentDistance = p.distance;
    this.currentShoulderX = p.shoulderOffsetX;
    this.currentHeightOffset = p.heightOffset;
    this.currentFov = options?.baseFov ?? p.fov;
    this.maxFovBoost = options?.maxFovBoost ?? 16;
    this.fovSpeedReference = Math.max(1, options?.fovSpeedReference ?? 28);
    this.collisionMargin = options?.collisionMargin ?? 0.25;
    this.pushInSpeed = options?.pushInSpeed ?? 28;
    this.zoomOutSpeed = options?.zoomOutSpeed ?? 7;
    this.dampingLambda = options?.dampingLambda ?? 10;
    this.traumaDecay = options?.traumaDecay ?? 1.4;
    this.maxShakeOffset = options?.maxShakeOffset ?? 0.35;
    this.maxShakeAngleRad = options?.maxShakeAngleRad ?? 0.045;
  }
  get currentMode() {
    return this.mode;
  }
  setMode(mode) {
    this.mode = mode;
    const p = this.profiles[mode];
    this.pitch = THREE.MathUtils.clamp(this.pitch, p.pitchMin, p.pitchMax);
  }
  setProfile(mode, overrides) {
    this.profiles[mode] = { ...this.profiles[mode], ...overrides };
  }
  addInput(deltaYaw, deltaPitch) {
    const p = this.profiles[this.mode];
    this.yaw += deltaYaw;
    this.pitch = THREE.MathUtils.clamp(this.pitch + deltaPitch, p.pitchMin, p.pitchMax);
  }
  setAngles(yaw, pitch) {
    const p = this.profiles[this.mode];
    this.yaw = yaw;
    this.pitch = THREE.MathUtils.clamp(pitch, p.pitchMin, p.pitchMax);
  }
  addTrauma(amount, directionalBias) {
    this.trauma = THREE.MathUtils.clamp(this.trauma + amount, 0, 1);
    if (directionalBias && directionalBias.lengthSq() > 1e-6) {
      this.shakeBiasDir.copy(directionalBias).normalize();
    } else {
      this.shakeBiasDir.set(1, 1, 1);
    }
  }
  update(targetPosition, targetVelocity, dt, raycastFn) {
    const clampedDt = Math.min(dt, 0.05);
    const p = this.profiles[this.mode];
    const dampT = 1 - Math.exp(-this.dampingLambda * clampedDt);
    this.currentShoulderX = THREE.MathUtils.lerp(this.currentShoulderX, p.shoulderOffsetX, dampT);
    this.currentHeightOffset = THREE.MathUtils.lerp(this.currentHeightOffset, p.heightOffset, dampT);
    _targetPivot.copy(targetPosition);
    _targetPivot.y += this.currentHeightOffset;
    if (targetVelocity && p.lookAheadScale > 0) {
      _targetPivot.addScaledVector(targetVelocity, p.lookAheadScale);
    }
    if (this.currentPivot.lengthSq() === 0 && targetPosition.lengthSq() > 0) {
      this.currentPivot.copy(_targetPivot);
    } else {
      this.currentPivot.lerp(_targetPivot, dampT);
    }
    _euler.set(-this.pitch, this.yaw, 0, "YXZ");
    _rotQuat.setFromEuler(_euler);
    _right.set(1, 0, 0).applyQuaternion(_rotQuat);
    const pivotWithShoulderX = this.currentPivot.x + _right.x * this.currentShoulderX;
    const pivotWithShoulderY = this.currentPivot.y + _right.y * this.currentShoulderX;
    const pivotWithShoulderZ = this.currentPivot.z + _right.z * this.currentShoulderX;
    _rayDir.set(0, 0, 1).applyQuaternion(_rotQuat).normalize();
    let desiredDist = p.distance;
    if (raycastFn && desiredDist > 0.1) {
      _lookTarget.set(pivotWithShoulderX, pivotWithShoulderY, pivotWithShoulderZ);
      const hit = raycastFn(_lookTarget, _rayDir, desiredDist + this.collisionMargin);
      if (hit) {
        desiredDist = Math.max(0.15, hit.distance - this.collisionMargin);
      }
    }
    const distRate = desiredDist < this.currentDistance ? this.pushInSpeed : this.zoomOutSpeed;
    const distAlpha = 1 - Math.exp(-distRate * clampedDt);
    this.currentDistance = THREE.MathUtils.lerp(this.currentDistance, desiredDist, distAlpha);
    _desiredPos.set(
      pivotWithShoulderX + _rayDir.x * this.currentDistance,
      pivotWithShoulderY + _rayDir.y * this.currentDistance,
      pivotWithShoulderZ + _rayDir.z * this.currentDistance
    );
    if (this.currentPosition.lengthSq() === 0) {
      this.currentPosition.copy(_desiredPos);
    } else {
      this.currentPosition.lerp(_desiredPos, Math.min(1, dampT * 1.4));
    }
    const speed = targetVelocity ? targetVelocity.length() : 0;
    const speedRatio = THREE.MathUtils.clamp(speed / this.fovSpeedReference, 0, 1);
    const targetFov = p.fov + speedRatio * this.maxFovBoost;
    this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, dampT);
    if (Math.abs(this.camera.fov - this.currentFov) > 1e-3) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }
    this.shakeClock += clampedDt;
    const shakeSq = this.trauma * this.trauma;
    if (shakeSq > 1e-4) {
      const t = this.shakeClock;
      const sx = Math.sin(t * 27.3) * 0.65 + Math.sin(t * 53.1) * 0.35;
      const sy = Math.cos(t * 31.7) * 0.65 + Math.sin(t * 61.9) * 0.35;
      const sz = Math.sin(t * 21.9 + 1.1) * 0.65 + Math.cos(t * 47.3) * 0.35;
      _shakeOffset.set(
        sx * this.shakeBiasDir.x * this.maxShakeOffset * shakeSq,
        sy * this.shakeBiasDir.y * this.maxShakeOffset * shakeSq,
        sz * this.shakeBiasDir.z * this.maxShakeOffset * shakeSq
      );
      this.camera.position.copy(this.currentPosition).add(_shakeOffset);
      this.trauma = Math.max(0, this.trauma - this.traumaDecay * clampedDt);
    } else {
      this.camera.position.copy(this.currentPosition);
    }
    if (this.mode === "first-person") {
      _lookTarget.set(
        pivotWithShoulderX - _rayDir.x * 5,
        pivotWithShoulderY - _rayDir.y * 5,
        pivotWithShoulderZ - _rayDir.z * 5
      );
    } else {
      _lookTarget.set(pivotWithShoulderX, pivotWithShoulderY, pivotWithShoulderZ);
    }
    this.camera.up.copy(_up);
    this.camera.lookAt(_lookTarget);
    if (shakeSq > 1e-4) {
      this.camera.rotateZ(Math.sin(this.shakeClock * 37.1) * this.maxShakeAngleRad * shakeSq);
    }
  }
  dispose() {
    this.trauma = 0;
  }
};
export {
  CinemaCameraRig
};
//# sourceMappingURL=index.js.map
