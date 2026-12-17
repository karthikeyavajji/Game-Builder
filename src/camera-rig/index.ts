import * as THREE from 'three';
import type { Disposable, RaycastQueryFn } from '../contracts/index.js';

export type CameraRigMode =
  | 'orbit'
  | 'first-person'
  | 'shoulder-aim'
  | 'top-down'
  | 'vehicle-follow';

export interface CameraModeProfile {
  distance: number;
  shoulderOffsetX: number;
  heightOffset: number;
  fov: number;
  pitchMin: number;
  pitchMax: number;
  lookAheadScale: number;
}

export interface CameraRigOptions {
  initialMode?: CameraRigMode;
  baseFov?: number;
  maxFovBoost?: number;
  fovSpeedReference?: number;
  collisionMargin?: number;
  pushInSpeed?: number;
  zoomOutSpeed?: number;
  dampingLambda?: number;
  traumaDecay?: number;
  maxShakeOffset?: number;
  maxShakeAngleRad?: number;
}

const DEFAULT_PROFILES: Record<CameraRigMode, CameraModeProfile> = {
  orbit: {
    distance: 6.5,
    shoulderOffsetX: 0,
    heightOffset: 1.6,
    fov: 55,
    pitchMin: -1.15,
    pitchMax: 1.25,
    lookAheadScale: 0.15,
  },
  'first-person': {
    distance: 0.01,
    shoulderOffsetX: 0,
    heightOffset: 1.65,
    fov: 72,
    pitchMin: -1.45,
    pitchMax: 1.45,
    lookAheadScale: 0,
  },
  'shoulder-aim': {
    distance: 2.2,
    shoulderOffsetX: 0.65,
    heightOffset: 1.55,
    fov: 44,
    pitchMin: -1.1,
    pitchMax: 1.1,
    lookAheadScale: 0.08,
  },
  'top-down': {
    distance: 18,
    shoulderOffsetX: 0,
    heightOffset: 0.5,
    fov: 48,
    pitchMin: 0.85,
    pitchMax: 1.45,
    lookAheadScale: 0.35,
  },
  'vehicle-follow': {
    distance: 7.5,
    shoulderOffsetX: 0,
    heightOffset: 2.1,
    fov: 62,
    pitchMin: -0.4,
    pitchMax: 0.9,
    lookAheadScale: 0.25,
  },
};

const _targetPivot = new THREE.Vector3();
const _rayDir = new THREE.Vector3();
const _desiredPos = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _lookTarget = new THREE.Vector3();
const _shakeOffset = new THREE.Vector3();
const _rotQuat = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

export class CinemaCameraRig implements Disposable {
  readonly camera: THREE.PerspectiveCamera;
  private mode: CameraRigMode;
  private yaw = 0;
  private pitch = 0.28;

  private currentDistance: number;
  private currentShoulderX: number;
  private currentHeightOffset: number;
  private currentFov: number;
  private readonly currentPivot = new THREE.Vector3();
  private readonly currentPosition = new THREE.Vector3();

  private trauma = 0;
  private shakeClock = 0;
  private readonly shakeBiasDir = new THREE.Vector3(1, 1, 1);

  private readonly maxFovBoost: number;
  private readonly fovSpeedReference: number;
  private readonly collisionMargin: number;
  private readonly pushInSpeed: number;
  private readonly zoomOutSpeed: number;
  private readonly dampingLambda: number;
  private readonly traumaDecay: number;
  private readonly maxShakeOffset: number;
  private readonly maxShakeAngleRad: number;

  private readonly profiles: Record<CameraRigMode, CameraModeProfile>;

  constructor(camera: THREE.PerspectiveCamera, options?: CameraRigOptions) {
    this.camera = camera;
    this.profiles = { ...DEFAULT_PROFILES };
    this.mode = options?.initialMode ?? 'orbit';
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

  get currentMode(): CameraRigMode {
    return this.mode;
  }

  setMode(mode: CameraRigMode): void {
    this.mode = mode;
    const p = this.profiles[mode];
    this.pitch = THREE.MathUtils.clamp(this.pitch, p.pitchMin, p.pitchMax);
  }

  setProfile(mode: CameraRigMode, overrides: Partial<CameraModeProfile>): void {
    this.profiles[mode] = { ...this.profiles[mode], ...overrides };
  }

  addInput(deltaYaw: number, deltaPitch: number): void {
    const p = this.profiles[this.mode];
    this.yaw += deltaYaw;
    this.pitch = THREE.MathUtils.clamp(this.pitch + deltaPitch, p.pitchMin, p.pitchMax);
  }

  setAngles(yaw: number, pitch: number): void {
    const p = this.profiles[this.mode];
    this.yaw = yaw;
    this.pitch = THREE.MathUtils.clamp(pitch, p.pitchMin, p.pitchMax);
  }

  addTrauma(amount: number, directionalBias?: THREE.Vector3): void {
    this.trauma = THREE.MathUtils.clamp(this.trauma + amount, 0, 1);
    if (directionalBias && directionalBias.lengthSq() > 1e-6) {
      this.shakeBiasDir.copy(directionalBias).normalize();
    } else {
      this.shakeBiasDir.set(1, 1, 1);
    }
  }

  update(
    targetPosition: THREE.Vector3,
    targetVelocity: THREE.Vector3 | null,
    dt: number,
    raycastFn?: RaycastQueryFn
  ): void {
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

    _euler.set(-this.pitch, this.yaw, 0, 'YXZ');
    _rotQuat.setFromEuler(_euler);

    _right.set(1, 0, 0).applyQuaternion(_rotQuat);
    const pivotWithShoulderX = this.currentPivot.x + _right.x * this.currentShoulderX;
    const pivotWithShoulderY = this.currentPivot.y + _right.y * this.currentShoulderX;
    const pivotWithShoulderZ = this.currentPivot.z + _right.z * this.currentShoulderX;

    // Direction from pivot backward to camera
    _rayDir.set(0, 0, 1).applyQuaternion(_rotQuat).normalize();

    let desiredDist = p.distance;
    if (raycastFn && desiredDist > 0.1) {
      _lookTarget.set(pivotWithShoulderX, pivotWithShoulderY, pivotWithShoulderZ);
      const hit = raycastFn(_lookTarget, _rayDir, desiredDist + this.collisionMargin);
      if (hit) {
        desiredDist = Math.max(0.15, hit.distance - this.collisionMargin);
      }
    }

    // Fast push-in on collision, smooth zoom-out recovery
    const distRate =
      desiredDist < this.currentDistance ? this.pushInSpeed : this.zoomOutSpeed;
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

    // Speed-linked FOV widening
    const speed = targetVelocity ? targetVelocity.length() : 0;
    const speedRatio = THREE.MathUtils.clamp(speed / this.fovSpeedReference, 0, 1);
    const targetFov = p.fov + speedRatio * this.maxFovBoost;
    this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, dampT);
    if (Math.abs(this.camera.fov - this.currentFov) > 1e-3) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    // Trigonometric multi-octave trauma shake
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

    if (this.mode === 'first-person') {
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

  dispose(): void {
    this.trauma = 0;
  }
}
