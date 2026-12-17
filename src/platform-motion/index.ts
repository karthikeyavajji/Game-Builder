import * as THREE from 'three';
import type { Disposable, GroundedSurfaceSnapshot } from '../contracts/index.js';

export interface PlatformFrameDelta {
  deltaPosition: THREE.Vector3;
  deltaQuaternion: THREE.Quaternion;
  deltaYaw: number;
  surfaceVelocity: THREE.Vector3;
  angularVelocityY: number;
  hasSurfaceChanged: boolean;
}

const _invPrev = new THREE.Matrix4();
const _deltaMat = new THREE.Matrix4();
const _localPt = new THREE.Vector3();
const _nextPt = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _forward = new THREE.Vector3();

export class PlatformRiderTracker implements Disposable {
  private activeSurfaceId: string | null = null;
  private readonly prevWorldMatrix = new THREE.Matrix4();
  private readonly currWorldMatrix = new THREE.Matrix4();
  private readonly lastSurfaceVelocity = new THREE.Vector3();
  private hasPreviousSample = false;

  private readonly reusableDelta: PlatformFrameDelta = {
    deltaPosition: new THREE.Vector3(),
    deltaQuaternion: new THREE.Quaternion(),
    deltaYaw: 0,
    surfaceVelocity: new THREE.Vector3(),
    angularVelocityY: 0,
    hasSurfaceChanged: false,
  };

  get currentSurfaceId(): string | null {
    return this.activeSurfaceId;
  }

  get inheritedVelocity(): THREE.Vector3 {
    return this.lastSurfaceVelocity;
  }

  reset(): void {
    this.activeSurfaceId = null;
    this.hasPreviousSample = false;
    this.lastSurfaceVelocity.set(0, 0, 0);
  }

  trackObject(
    surface: THREE.Object3D | null,
    surfaceId: string | null,
    riderWorldPosition: THREE.Vector3,
    dt: number
  ): PlatformFrameDelta {
    if (!surface || !surfaceId) {
      this.activeSurfaceId = null;
      this.hasPreviousSample = false;
      this.reusableDelta.deltaPosition.set(0, 0, 0);
      this.reusableDelta.deltaQuaternion.identity();
      this.reusableDelta.deltaYaw = 0;
      this.reusableDelta.surfaceVelocity.set(0, 0, 0);
      this.reusableDelta.angularVelocityY = 0;
      this.reusableDelta.hasSurfaceChanged = false;
      return this.reusableDelta;
    }

    surface.updateMatrixWorld(true);

    if (this.activeSurfaceId !== surfaceId || !this.hasPreviousSample) {
      this.activeSurfaceId = surfaceId;
      this.prevWorldMatrix.copy(surface.matrixWorld);
      this.currWorldMatrix.copy(surface.matrixWorld);
      this.hasPreviousSample = true;

      this.reusableDelta.deltaPosition.set(0, 0, 0);
      this.reusableDelta.deltaQuaternion.identity();
      this.reusableDelta.deltaYaw = 0;
      this.reusableDelta.surfaceVelocity.set(0, 0, 0);
      this.reusableDelta.angularVelocityY = 0;
      this.reusableDelta.hasSurfaceChanged = true;
      return this.reusableDelta;
    }

    this.currWorldMatrix.copy(surface.matrixWorld);
    const result = this.computeFromMatrices(
      this.prevWorldMatrix,
      this.currWorldMatrix,
      riderWorldPosition,
      dt,
      false
    );
    this.prevWorldMatrix.copy(this.currWorldMatrix);
    return result;
  }

  trackSnapshot(
    snapshot: GroundedSurfaceSnapshot | null,
    riderWorldPosition: THREE.Vector3,
    dt: number
  ): PlatformFrameDelta {
    if (!snapshot) {
      this.activeSurfaceId = null;
      this.hasPreviousSample = false;
      this.reusableDelta.deltaPosition.set(0, 0, 0);
      this.reusableDelta.deltaQuaternion.identity();
      this.reusableDelta.deltaYaw = 0;
      this.reusableDelta.surfaceVelocity.set(0, 0, 0);
      this.reusableDelta.angularVelocityY = 0;
      this.reusableDelta.hasSurfaceChanged = false;
      return this.reusableDelta;
    }

    const changed = this.activeSurfaceId !== snapshot.surfaceId;
    this.activeSurfaceId = snapshot.surfaceId;
    this.hasPreviousSample = true;
    this.prevWorldMatrix.copy(snapshot.previousWorldMatrix);
    this.currWorldMatrix.copy(snapshot.worldMatrix);

    return this.computeFromMatrices(
      snapshot.previousWorldMatrix,
      snapshot.worldMatrix,
      riderWorldPosition,
      dt,
      changed
    );
  }

  private computeFromMatrices(
    prevMat: THREE.Matrix4,
    currMat: THREE.Matrix4,
    riderWorldPosition: THREE.Vector3,
    dt: number,
    hasSurfaceChanged: boolean
  ): PlatformFrameDelta {
    _invPrev.copy(prevMat).invert();

    // Exact contact point transform: M_curr * inv(M_prev) * p
    _localPt.copy(riderWorldPosition).applyMatrix4(_invPrev);
    _nextPt.copy(_localPt).applyMatrix4(currMat);
    this.reusableDelta.deltaPosition.subVectors(_nextPt, riderWorldPosition);

    _deltaMat.multiplyMatrices(currMat, _invPrev);
    _deltaMat.decompose(_pos, this.reusableDelta.deltaQuaternion, _scale);
    this.reusableDelta.deltaQuaternion.normalize();

    // Extract yaw around world +Y
    _forward.set(0, 0, 1).applyQuaternion(this.reusableDelta.deltaQuaternion);
    const deltaYaw = Math.atan2(_forward.x, _forward.z);
    this.reusableDelta.deltaYaw = deltaYaw;

    const invDt = dt > 1e-6 ? 1 / dt : 0;
    this.reusableDelta.surfaceVelocity
      .copy(this.reusableDelta.deltaPosition)
      .multiplyScalar(invDt);
    this.reusableDelta.angularVelocityY = deltaYaw * invDt;
    this.reusableDelta.hasSurfaceChanged = hasSurfaceChanged;

    this.lastSurfaceVelocity.copy(this.reusableDelta.surfaceVelocity);
    return this.reusableDelta;
  }

  detach(
    outVelocity: THREE.Vector3,
    baseVelocity?: THREE.Vector3,
    momentumRetention = 1.0
  ): THREE.Vector3 {
    outVelocity.copy(this.lastSurfaceVelocity).multiplyScalar(momentumRetention);
    if (baseVelocity) {
      outVelocity.add(baseVelocity);
    }
    this.activeSurfaceId = null;
    this.hasPreviousSample = false;
    return outVelocity;
  }

  dispose(): void {
    this.reset();
  }
}
