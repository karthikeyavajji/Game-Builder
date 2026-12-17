// src/platform-motion/index.ts
import * as THREE from "three";
var _invPrev = new THREE.Matrix4();
var _deltaMat = new THREE.Matrix4();
var _localPt = new THREE.Vector3();
var _nextPt = new THREE.Vector3();
var _scale = new THREE.Vector3();
var _pos = new THREE.Vector3();
var _forward = new THREE.Vector3();
var PlatformRiderTracker = class {
  constructor() {
    this.activeSurfaceId = null;
    this.prevWorldMatrix = new THREE.Matrix4();
    this.currWorldMatrix = new THREE.Matrix4();
    this.lastSurfaceVelocity = new THREE.Vector3();
    this.hasPreviousSample = false;
    this.reusableDelta = {
      deltaPosition: new THREE.Vector3(),
      deltaQuaternion: new THREE.Quaternion(),
      deltaYaw: 0,
      surfaceVelocity: new THREE.Vector3(),
      angularVelocityY: 0,
      hasSurfaceChanged: false
    };
  }
  get currentSurfaceId() {
    return this.activeSurfaceId;
  }
  get inheritedVelocity() {
    return this.lastSurfaceVelocity;
  }
  reset() {
    this.activeSurfaceId = null;
    this.hasPreviousSample = false;
    this.lastSurfaceVelocity.set(0, 0, 0);
  }
  trackObject(surface, surfaceId, riderWorldPosition, dt) {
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
  trackSnapshot(snapshot, riderWorldPosition, dt) {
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
  computeFromMatrices(prevMat, currMat, riderWorldPosition, dt, hasSurfaceChanged) {
    _invPrev.copy(prevMat).invert();
    _localPt.copy(riderWorldPosition).applyMatrix4(_invPrev);
    _nextPt.copy(_localPt).applyMatrix4(currMat);
    this.reusableDelta.deltaPosition.subVectors(_nextPt, riderWorldPosition);
    _deltaMat.multiplyMatrices(currMat, _invPrev);
    _deltaMat.decompose(_pos, this.reusableDelta.deltaQuaternion, _scale);
    this.reusableDelta.deltaQuaternion.normalize();
    _forward.set(0, 0, 1).applyQuaternion(this.reusableDelta.deltaQuaternion);
    const deltaYaw = Math.atan2(_forward.x, _forward.z);
    this.reusableDelta.deltaYaw = deltaYaw;
    const invDt = dt > 1e-6 ? 1 / dt : 0;
    this.reusableDelta.surfaceVelocity.copy(this.reusableDelta.deltaPosition).multiplyScalar(invDt);
    this.reusableDelta.angularVelocityY = deltaYaw * invDt;
    this.reusableDelta.hasSurfaceChanged = hasSurfaceChanged;
    this.lastSurfaceVelocity.copy(this.reusableDelta.surfaceVelocity);
    return this.reusableDelta;
  }
  detach(outVelocity, baseVelocity, momentumRetention = 1) {
    outVelocity.copy(this.lastSurfaceVelocity).multiplyScalar(momentumRetention);
    if (baseVelocity) {
      outVelocity.add(baseVelocity);
    }
    this.activeSurfaceId = null;
    this.hasPreviousSample = false;
    return outVelocity;
  }
  dispose() {
    this.reset();
  }
};
export {
  PlatformRiderTracker
};
//# sourceMappingURL=index.js.map
