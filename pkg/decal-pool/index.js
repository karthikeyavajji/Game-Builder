// src/decal-pool/index.ts
import * as THREE from "three";
import { DecalGeometry } from "three/addons/geometries/DecalGeometry.js";
var _localPos = new THREE.Vector3();
var _localNormal = new THREE.Vector3();
var _invWorldMat = new THREE.Matrix4();
var _normalMat = new THREE.Matrix3();
var _lookMat = new THREE.Matrix4();
var _origin = new THREE.Vector3(0, 0, 0);
var _up = new THREE.Vector3(0, 1, 0);
var _altUp = new THREE.Vector3(1, 0, 0);
var _quat = new THREE.Quaternion();
var _euler = new THREE.Euler();
var _rollQuat = new THREE.Quaternion();
var _zAxis = new THREE.Vector3(0, 0, 1);
var DecalPool = class {
  constructor(options) {
    this.writeIndex = 0;
    this.maxDecals = Math.max(1, options?.maxDecals ?? 64);
    this.normalBias = options?.normalBias ?? 4e-3;
    this.polygonOffsetFactor = options?.polygonOffsetFactor ?? -2;
    this.polygonOffsetUnits = options?.polygonOffsetUnits ?? -2;
    this.defaultLifetime = options?.defaultLifetime ?? 0;
    this.fadeDuration = options?.fadeDuration ?? 1.25;
    this.sharedBaseMaterial = new THREE.MeshStandardMaterial({
      color: 1710618,
      roughness: 0.9,
      metalness: 0.05,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: this.polygonOffsetFactor,
      polygonOffsetUnits: this.polygonOffsetUnits
    });
    this.slots = new Array(this.maxDecals).fill(null);
  }
  get activeCount() {
    let count = 0;
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i]?.active) count++;
    }
    return count;
  }
  project(targetMesh, worldPosition, worldNormal, size, options) {
    targetMesh.updateMatrixWorld(true);
    _invWorldMat.copy(targetMesh.matrixWorld).invert();
    _normalMat.getNormalMatrix(_invWorldMat);
    _localPos.copy(worldPosition).applyMatrix4(_invWorldMat);
    _localNormal.copy(worldNormal).applyMatrix3(_normalMat).normalize();
    _localPos.addScaledVector(_localNormal, this.normalBias);
    const upVec = Math.abs(_localNormal.y) > 0.95 ? _altUp : _up;
    _lookMat.lookAt(_localNormal, _origin, upVec);
    _quat.setFromRotationMatrix(_lookMat);
    if (options?.roll) {
      _rollQuat.setFromAxisAngle(_zAxis, options.roll);
      _quat.multiply(_rollQuat);
    }
    _euler.setFromQuaternion(_quat);
    let decalGeo;
    try {
      const localProxy = new THREE.Mesh(targetMesh.geometry);
      decalGeo = new DecalGeometry(localProxy, _localPos, _euler, size);
      const posAttr = decalGeo.getAttribute("position");
      if (!posAttr || posAttr.count === 0) {
        decalGeo.dispose();
        decalGeo = this.createFallbackQuad(size);
      }
    } catch {
      decalGeo = this.createFallbackQuad(size);
    }
    const lifetime = options?.lifetime ?? this.defaultLifetime;
    const baseOpacity = options?.opacity ?? 1;
    let mat;
    let ownsMaterial = false;
    if (options?.material) {
      mat = options.material;
    } else if (lifetime > 0 || options?.color !== void 0 || options?.map !== void 0) {
      const cloned = this.sharedBaseMaterial.clone();
      if (options?.color !== void 0) cloned.color.set(options.color);
      if (options?.map !== void 0) cloned.map = options.map;
      cloned.opacity = baseOpacity;
      cloned.needsUpdate = true;
      mat = cloned;
      ownsMaterial = true;
    } else {
      mat = this.sharedBaseMaterial;
    }
    const mesh = new THREE.Mesh(decalGeo, mat);
    mesh.renderOrder = 2;
    mesh.receiveShadow = true;
    if (decalGeo.userData.isFallbackQuad) {
      mesh.position.copy(_localPos);
      mesh.quaternion.copy(_quat);
    }
    targetMesh.add(mesh);
    const existing = this.slots[this.writeIndex];
    if (existing) {
      this.disposeSlot(existing);
    }
    this.slots[this.writeIndex] = {
      mesh,
      parent: targetMesh,
      ownsMaterial,
      age: 0,
      lifetime,
      baseOpacity,
      active: true
    };
    this.writeIndex = (this.writeIndex + 1) % this.maxDecals;
    return mesh;
  }
  createFallbackQuad(size) {
    const plane = new THREE.PlaneGeometry(size.x, size.y);
    plane.userData.isFallbackQuad = true;
    return plane;
  }
  update(dt) {
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (!slot || !slot.active || slot.lifetime <= 0) continue;
      slot.age += dt;
      if (slot.age >= slot.lifetime) {
        this.disposeSlot(slot);
        this.slots[i] = null;
        continue;
      }
      const remaining = slot.lifetime - slot.age;
      if (remaining < this.fadeDuration && slot.ownsMaterial) {
        const mat = slot.mesh.material;
        if ("opacity" in mat && typeof mat.opacity === "number") {
          mat.opacity = slot.baseOpacity * Math.max(0, remaining / this.fadeDuration);
        }
      }
    }
  }
  disposeSlot(slot) {
    slot.active = false;
    slot.parent.remove(slot.mesh);
    slot.mesh.geometry.dispose();
    if (slot.ownsMaterial && !Array.isArray(slot.mesh.material)) {
      slot.mesh.material.dispose();
    }
  }
  clear() {
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (slot) {
        this.disposeSlot(slot);
        this.slots[i] = null;
      }
    }
    this.writeIndex = 0;
  }
  dispose() {
    this.clear();
    this.sharedBaseMaterial.dispose();
  }
};
export {
  DecalPool
};
//# sourceMappingURL=index.js.map
