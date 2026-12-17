import * as THREE from 'three';
import type { Disposable, HeightQueryFn } from '../contracts/index.js';

export interface RagdollNode {
  index: number;
  bone: THREE.Bone;
  parentIndex: number;
  childIndices: number[];
  position: THREE.Vector3;
  prevPosition: THREE.Vector3;
  velocity: THREE.Vector3;
  invMass: number;
  radius: number;
  restLength: number;
  restLocalDirection: THREE.Vector3;
  restLocalQuaternion: THREE.Quaternion;
  swingLimitRad: number;
}

export interface RagdollOptions {
  gravity?: number;
  damping?: number;
  substeps?: number;
  constraintIterations?: number;
  defaultSwingLimitRad?: number;
  defaultCompliance?: number;
  sleepVelocityThreshold?: number;
  sleepDelay?: number;
  groundRestitution?: number;
  groundFriction?: number;
}

const _worldPos = new THREE.Vector3();
const _childWorldPos = new THREE.Vector3();
const _diff = new THREE.Vector3();
const _corr = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _targetDir = new THREE.Vector3();
const _parentWorldQuat = new THREE.Quaternion();
const _invParentQuat = new THREE.Quaternion();
const _deltaQuat = new THREE.Quaternion();
const _targetWorldQuat = new THREE.Quaternion();
const _boneWorldPos = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();

export class RagdollSolver implements Disposable {
  readonly nodes: RagdollNode[] = [];
  private readonly rootObject: THREE.Object3D;
  private readonly gravity: number;
  private readonly damping: number;
  private readonly substeps: number;
  private readonly constraintIterations: number;
  private readonly defaultCompliance: number;
  private readonly sleepVelocityThreshold: number;
  private readonly sleepDelay: number;
  private readonly groundRestitution: number;
  private readonly groundFriction: number;

  private active = false;
  private sleeping = false;
  private sleepTimer = 0;
  private blendWeight = 1;
  private readonly hitBlendWeights: Float32Array;
  private readonly hitSpringTargets: THREE.Vector3[];

  constructor(
    rootOrSkinned: THREE.Object3D | THREE.SkinnedMesh,
    options?: RagdollOptions
  ) {
    this.rootObject = rootOrSkinned;
    this.gravity = options?.gravity ?? -9.81;
    this.damping = options?.damping ?? 0.985;
    this.substeps = Math.max(1, options?.substeps ?? 4);
    this.constraintIterations = Math.max(1, options?.constraintIterations ?? 6);
    this.defaultCompliance = options?.defaultCompliance ?? 1e-4;
    this.sleepVelocityThreshold = options?.sleepVelocityThreshold ?? 0.06;
    this.sleepDelay = options?.sleepDelay ?? 1.0;
    this.groundRestitution = options?.groundRestitution ?? 0.15;
    this.groundFriction = options?.groundFriction ?? 0.75;

    const swingLimit = options?.defaultSwingLimitRad ?? Math.PI * 0.45;
    this.extractBoneChain(rootOrSkinned, swingLimit);

    this.hitBlendWeights = new Float32Array(this.nodes.length);
    this.hitSpringTargets = this.nodes.map((n) => n.position.clone());
  }

  private extractBoneChain(
    rootOrSkinned: THREE.Object3D | THREE.SkinnedMesh,
    swingLimitRad: number
  ): void {
    rootOrSkinned.updateMatrixWorld(true);

    let bones: THREE.Bone[] = [];
    let skinnedMesh: THREE.SkinnedMesh | null = null;

    if ('isSkinnedMesh' in rootOrSkinned && (rootOrSkinned as THREE.SkinnedMesh).isSkinnedMesh) {
      skinnedMesh = rootOrSkinned as THREE.SkinnedMesh;
      bones = skinnedMesh.skeleton.bones.slice();
    } else {
      rootOrSkinned.traverse((obj) => {
        if ((obj as THREE.Bone).isBone) {
          bones.push(obj as THREE.Bone);
        }
      });
    }

    // Deduplicate and preserve topological parent-first order
    const boneSet = new Set<THREE.Bone>(bones);
    const ordered: THREE.Bone[] = [];
    const visited = new Set<THREE.Bone>();
    const visit = (b: THREE.Bone) => {
      if (visited.has(b)) return;
      if (b.parent && boneSet.has(b.parent as THREE.Bone)) {
        visit(b.parent as THREE.Bone);
      }
      visited.add(b);
      ordered.push(b);
    };
    for (let i = 0; i < bones.length; i++) visit(bones[i]);

    // Estimate per-bone radius from skin weights if SkinnedMesh is available
    const skinRadii = new Float32Array(ordered.length);
    const skinCounts = new Uint32Array(ordered.length);
    if (skinnedMesh) {
      const posAttr = skinnedMesh.geometry.getAttribute('position');
      const idxAttr = skinnedMesh.geometry.getAttribute('skinIndex');
      const wgtAttr = skinnedMesh.geometry.getAttribute('skinWeight');
      if (posAttr && idxAttr && wgtAttr) {
        const boneWorldPositions = ordered.map((b) => {
          const v = new THREE.Vector3();
          b.getWorldPosition(v);
          return v;
        });
        for (let vi = 0; vi < posAttr.count; vi++) {
          _worldPos.fromBufferAttribute(posAttr, vi).applyMatrix4(skinnedMesh.matrixWorld);
          for (let k = 0; k < 4; k++) {
            const w = k === 0 ? wgtAttr.getX(vi) : k === 1 ? wgtAttr.getY(vi) : k === 2 ? wgtAttr.getZ(vi) : wgtAttr.getW(vi);
            if (w > 0.25) {
              const bi = k === 0 ? idxAttr.getX(vi) : k === 1 ? idxAttr.getY(vi) : k === 2 ? idxAttr.getZ(vi) : idxAttr.getW(vi);
              if (bi >= 0 && bi < ordered.length) {
                skinRadii[bi] += _worldPos.distanceTo(boneWorldPositions[bi]);
                skinCounts[bi]++;
              }
            }
          }
        }
      }
    }

    const indexMap = new Map<THREE.Bone, number>();
    for (let i = 0; i < ordered.length; i++) {
      indexMap.set(ordered[i], i);
    }

    for (let i = 0; i < ordered.length; i++) {
      const bone = ordered[i];
      bone.getWorldPosition(_worldPos);
      const parentIdx =
        bone.parent && indexMap.has(bone.parent as THREE.Bone)
          ? indexMap.get(bone.parent as THREE.Bone)!
          : -1;

      let restLength = 0.2;
      const restLocalDir = new THREE.Vector3(0, 1, 0);

      if (parentIdx >= 0) {
        const parentNode = this.nodes[parentIdx];
        restLength = Math.max(0.02, _worldPos.distanceTo(parentNode.position));
        parentNode.childIndices.push(i);
        restLocalDir.copy(bone.position);
        if (restLocalDir.lengthSq() > 1e-8) {
          restLocalDir.normalize();
        } else {
          restLocalDir.set(0, 1, 0);
        }
      }

      const avgSkinRadius =
        skinCounts[i] > 0 ? skinRadii[i] / skinCounts[i] : restLength * 0.22;
      const radius = THREE.MathUtils.clamp(avgSkinRadius, 0.03, 0.25);

      this.nodes.push({
        index: i,
        bone,
        parentIndex: parentIdx,
        childIndices: [],
        position: _worldPos.clone(),
        prevPosition: _worldPos.clone(),
        velocity: new THREE.Vector3(),
        invMass: parentIdx === -1 ? 0.5 : 1.0,
        radius,
        restLength,
        restLocalDirection: restLocalDir,
        restLocalQuaternion: bone.quaternion.clone(),
        swingLimitRad,
      });
    }
  }

  get isActive(): boolean {
    return this.active;
  }

  get isSleeping(): boolean {
    return this.sleeping;
  }

  setBlendWeight(weight: number): void {
    this.blendWeight = THREE.MathUtils.clamp(weight, 0, 1);
  }

  capturePose(dt = 1 / 60): void {
    this.rootObject.updateMatrixWorld(true);
    const invDt = dt > 1e-5 ? 1 / dt : 60;
    for (let i = 0; i < this.nodes.length; i++) {
      const node = this.nodes[i];
      node.bone.getWorldPosition(_worldPos);
      node.velocity.subVectors(_worldPos, node.position).multiplyScalar(invDt);
      node.position.copy(_worldPos);
      node.prevPosition.copy(_worldPos).addScaledVector(node.velocity, -dt);
    }
  }

  activateFullRagdoll(initialImpulse?: THREE.Vector3): void {
    this.active = true;
    this.sleeping = false;
    this.sleepTimer = 0;
    this.blendWeight = 1;
    this.hitBlendWeights.fill(1);

    if (initialImpulse) {
      for (let i = 0; i < this.nodes.length; i++) {
        this.nodes[i].velocity.addScaledVector(initialImpulse, this.nodes[i].invMass);
      }
    }
  }

  triggerHitReaction(
    boneOrIndex: THREE.Bone | number,
    impulse: THREE.Vector3,
    chainDepth = 2
  ): void {
    let targetIdx = typeof boneOrIndex === 'number' ? boneOrIndex : -1;
    if (targetIdx === -1 && typeof boneOrIndex !== 'number') {
      targetIdx = this.nodes.findIndex((n) => n.bone === boneOrIndex);
    }
    if (targetIdx < 0 || targetIdx >= this.nodes.length) return;

    this.capturePose();
    this.active = true;
    this.sleeping = false;
    this.sleepTimer = 0;

    // Apply impulse to target node and propagate partial reaction along neighboring chain
    const visited = new Set<number>();
    const queue: Array<{ idx: number; depth: number }> = [{ idx: targetIdx, depth: 0 }];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (visited.has(cur.idx) || cur.depth > chainDepth) continue;
      visited.add(cur.idx);

      const node = this.nodes[cur.idx];
      const weight = 1 - cur.depth / (chainDepth + 1);
      this.hitBlendWeights[cur.idx] = Math.max(this.hitBlendWeights[cur.idx], weight);
      node.velocity.addScaledVector(impulse, node.invMass * weight);

      if (node.parentIndex >= 0) {
        queue.push({ idx: node.parentIndex, depth: cur.depth + 1 });
      }
      for (let c = 0; c < node.childIndices.length; c++) {
        queue.push({ idx: node.childIndices[c], depth: cur.depth + 1 });
      }
    }
  }

  update(dt: number, heightQuery?: HeightQueryFn): void {
    if (!this.active || this.sleeping || this.nodes.length === 0) return;

    const clampedDt = Math.min(dt, 0.05);
    const subDt = clampedDt / this.substeps;
    const alpha = this.defaultCompliance / (subDt * subDt);

    // Record current animated pose targets for partial hit-reaction springback
    if (this.blendWeight < 0.999) {
      this.rootObject.updateMatrixWorld(true);
      for (let i = 0; i < this.nodes.length; i++) {
        this.nodes[i].bone.getWorldPosition(this.hitSpringTargets[i]);
      }
    }

    for (let step = 0; step < this.substeps; step++) {
      // Integrate velocities & positions
      for (let i = 0; i < this.nodes.length; i++) {
        const n = this.nodes[i];
        const w = this.blendWeight * this.hitBlendWeights[i];
        if (w <= 1e-4) {
          n.bone.getWorldPosition(n.position);
          n.prevPosition.copy(n.position);
          n.velocity.set(0, 0, 0);
          continue;
        }

        n.velocity.y += this.gravity * subDt * w;
        if (w < 0.999) {
          _diff.subVectors(this.hitSpringTargets[i], n.position);
          n.velocity.addScaledVector(_diff, (1 - w) * 24 * subDt);
        }

        n.velocity.multiplyScalar(Math.pow(this.damping, subDt * 60));
        n.prevPosition.copy(n.position);
        n.position.addScaledVector(n.velocity, subDt);
      }

      // Solve XPBD distance & swing-cone constraints
      for (let iter = 0; iter < this.constraintIterations; iter++) {
        for (let i = 0; i < this.nodes.length; i++) {
          const child = this.nodes[i];
          if (child.parentIndex < 0) continue;
          const parent = this.nodes[child.parentIndex];

          _diff.subVectors(child.position, parent.position);
          const len = _diff.length();
          if (len > 1e-7) {
            const c = len - child.restLength;
            const wSum = parent.invMass + child.invMass + alpha;
            if (wSum > 1e-8) {
              const lambda = -c / wSum;
              _corr.copy(_diff).multiplyScalar(lambda / len);
              parent.position.addScaledVector(_corr, -parent.invMass);
              child.position.addScaledVector(_corr, child.invMass);
            }
          }

          // Swing cone limit relative to parent's parent direction (if grandparent exists)
          if (parent.parentIndex >= 0 && child.swingLimitRad < Math.PI - 0.05) {
            const grand = this.nodes[parent.parentIndex];
            _dir.subVectors(parent.position, grand.position).normalize();
            _targetDir.subVectors(child.position, parent.position);
            const clen = _targetDir.length();
            if (clen > 1e-6) {
              _targetDir.divideScalar(clen);
              const cosAngle = THREE.MathUtils.clamp(_dir.dot(_targetDir), -1, 1);
              const angle = Math.acos(cosAngle);
              if (angle > child.swingLimitRad) {
                const blend = (angle - child.swingLimitRad) * 0.35;
                _targetDir.lerp(_dir, blend).normalize();
                child.position.copy(parent.position).addScaledVector(_targetDir, clen);
              }
            }
          }
        }
      }

      // Ground height collision & velocity update
      for (let i = 0; i < this.nodes.length; i++) {
        const n = this.nodes[i];
        const groundY = heightQuery ? heightQuery(n.position.x, n.position.z).height : 0;
        const minY = groundY + n.radius;
        if (n.position.y < minY) {
          const pen = minY - n.position.y;
          n.position.y = minY;
          n.prevPosition.y -= pen * this.groundRestitution;
          const fric = Math.max(0, 1 - this.groundFriction * subDt * 10);
          n.prevPosition.x = n.position.x - (n.position.x - n.prevPosition.x) * fric;
          n.prevPosition.z = n.position.z - (n.position.z - n.prevPosition.z) * fric;
        }
        n.velocity.subVectors(n.position, n.prevPosition).divideScalar(subDt);
      }
    }

    // Decay hit-reaction weights when not in full ragdoll
    let maxSpeedSq = 0;
    for (let i = 0; i < this.nodes.length; i++) {
      const spSq = this.nodes[i].velocity.lengthSq();
      if (spSq > maxSpeedSq) maxSpeedSq = spSq;
      if (this.blendWeight < 0.999) {
        this.hitBlendWeights[i] = Math.max(0, this.hitBlendWeights[i] - clampedDt * 1.8);
      }
    }

    if (maxSpeedSq < this.sleepVelocityThreshold * this.sleepVelocityThreshold) {
      this.sleepTimer += clampedDt;
      if (this.sleepTimer >= this.sleepDelay) {
        this.sleeping = true;
      }
    } else {
      this.sleepTimer = 0;
    }

    this.syncToBones();
  }

  syncToBones(): void {
    if (this.nodes.length === 0) return;
    this.rootObject.updateMatrixWorld(true);

    for (let i = 0; i < this.nodes.length; i++) {
      const node = this.nodes[i];
      if (node.childIndices.length === 0) continue;

      const child = this.nodes[node.childIndices[0]];
      _targetDir.subVectors(child.position, node.position);
      if (_targetDir.lengthSq() < 1e-8) continue;
      _targetDir.normalize();

      if (node.bone.parent) {
        node.bone.parent.getWorldQuaternion(_parentWorldQuat);
        _invParentQuat.copy(_parentWorldQuat).invert();
      } else {
        _parentWorldQuat.identity();
        _invParentQuat.identity();
      }

      // Current world direction of the bone's child offset
      child.bone.getWorldPosition(_childWorldPos);
      node.bone.getWorldPosition(_boneWorldPos);
      _dir.subVectors(_childWorldPos, _boneWorldPos);
      if (_dir.lengthSq() < 1e-8) continue;
      _dir.normalize();

      _deltaQuat.setFromUnitVectors(_dir, _targetDir);
      node.bone.getWorldQuaternion(_targetWorldQuat);
      _targetWorldQuat.premultiply(_deltaQuat);
      node.bone.quaternion.copy(_invParentQuat).multiply(_targetWorldQuat).normalize();
      node.bone.updateMatrixWorld(true);

      if (node.parentIndex === -1) {
        if (node.bone.parent) {
          _mat4.copy(node.bone.parent.matrixWorld).invert();
          _boneWorldPos.copy(node.position).applyMatrix4(_mat4);
          node.bone.position.copy(_boneWorldPos);
        } else {
          node.bone.position.copy(node.position);
        }
        node.bone.updateMatrixWorld(true);
      }
    }
  }

  dispose(): void {
    this.nodes.length = 0;
    this.hitSpringTargets.length = 0;
    this.active = false;
  }
}
