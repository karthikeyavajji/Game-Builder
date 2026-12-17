import * as THREE from 'three';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import type { Disposable } from '../contracts/index.js';

export interface DecalPoolOptions {
  maxDecals?: number;
  normalBias?: number;
  polygonOffsetFactor?: number;
  polygonOffsetUnits?: number;
  defaultLifetime?: number;
  fadeDuration?: number;
}

export interface DecalProjectOptions {
  roll?: number;
  lifetime?: number;
  opacity?: number;
  material?: THREE.Material;
  color?: THREE.ColorRepresentation;
  map?: THREE.Texture | null;
}

interface DecalSlot {
  mesh: THREE.Mesh;
  parent: THREE.Object3D;
  ownsMaterial: boolean;
  age: number;
  lifetime: number;
  baseOpacity: number;
  active: boolean;
}

const _localPos = new THREE.Vector3();
const _localNormal = new THREE.Vector3();
const _invWorldMat = new THREE.Matrix4();
const _normalMat = new THREE.Matrix3();
const _lookMat = new THREE.Matrix4();
const _origin = new THREE.Vector3(0, 0, 0);
const _up = new THREE.Vector3(0, 1, 0);
const _altUp = new THREE.Vector3(1, 0, 0);
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _rollQuat = new THREE.Quaternion();
const _zAxis = new THREE.Vector3(0, 0, 1);

export class DecalPool implements Disposable {
  private readonly maxDecals: number;
  private readonly normalBias: number;
  private readonly polygonOffsetFactor: number;
  private readonly polygonOffsetUnits: number;
  private readonly defaultLifetime: number;
  private readonly fadeDuration: number;
  private readonly sharedBaseMaterial: THREE.MeshStandardMaterial;
  private readonly slots: Array<DecalSlot | null>;
  private writeIndex = 0;

  constructor(options?: DecalPoolOptions) {
    this.maxDecals = Math.max(1, options?.maxDecals ?? 64);
    this.normalBias = options?.normalBias ?? 0.004;
    this.polygonOffsetFactor = options?.polygonOffsetFactor ?? -2;
    this.polygonOffsetUnits = options?.polygonOffsetUnits ?? -2;
    this.defaultLifetime = options?.defaultLifetime ?? 0;
    this.fadeDuration = options?.fadeDuration ?? 1.25;

    this.sharedBaseMaterial = new THREE.MeshStandardMaterial({
      color: 0x1a1a1a,
      roughness: 0.9,
      metalness: 0.05,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: this.polygonOffsetFactor,
      polygonOffsetUnits: this.polygonOffsetUnits,
    });

    this.slots = new Array<DecalSlot | null>(this.maxDecals).fill(null);
  }

  get activeCount(): number {
    let count = 0;
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i]?.active) count++;
    }
    return count;
  }

  project(
    targetMesh: THREE.Mesh,
    worldPosition: THREE.Vector3,
    worldNormal: THREE.Vector3,
    size: THREE.Vector3,
    options?: DecalProjectOptions
  ): THREE.Mesh | null {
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

    // Construct geometry in targetMesh's local space using a proxy mesh at identity
    let decalGeo: THREE.BufferGeometry;
    try {
      const localProxy = new THREE.Mesh(targetMesh.geometry);
      decalGeo = new DecalGeometry(localProxy, _localPos, _euler, size);
      const posAttr = decalGeo.getAttribute('position');
      if (!posAttr || posAttr.count === 0) {
        decalGeo.dispose();
        decalGeo = this.createFallbackQuad(size);
      }
    } catch {
      decalGeo = this.createFallbackQuad(size);
    }

    const lifetime = options?.lifetime ?? this.defaultLifetime;
    const baseOpacity = options?.opacity ?? 1;
    let mat: THREE.Material;
    let ownsMaterial = false;

    if (options?.material) {
      mat = options.material;
    } else if (lifetime > 0 || options?.color !== undefined || options?.map !== undefined) {
      const cloned = this.sharedBaseMaterial.clone();
      if (options?.color !== undefined) cloned.color.set(options.color);
      if (options?.map !== undefined) cloned.map = options.map;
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

    // If decalGeo used fallback quad, orient & position it locally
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
      active: true,
    };

    this.writeIndex = (this.writeIndex + 1) % this.maxDecals;
    return mesh;
  }

  private createFallbackQuad(size: THREE.Vector3): THREE.BufferGeometry {
    const plane = new THREE.PlaneGeometry(size.x, size.y);
    plane.userData.isFallbackQuad = true;
    return plane;
  }

  update(dt: number): void {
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
        if ('opacity' in mat && typeof mat.opacity === 'number') {
          mat.opacity = slot.baseOpacity * Math.max(0, remaining / this.fadeDuration);
        }
      }
    }
  }

  private disposeSlot(slot: DecalSlot): void {
    slot.active = false;
    slot.parent.remove(slot.mesh);
    slot.mesh.geometry.dispose();
    if (slot.ownsMaterial && !Array.isArray(slot.mesh.material)) {
      slot.mesh.material.dispose();
    }
  }

  clear(): void {
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (slot) {
        this.disposeSlot(slot);
        this.slots[i] = null;
      }
    }
    this.writeIndex = 0;
  }

  dispose(): void {
    this.clear();
    this.sharedBaseMaterial.dispose();
  }
}
