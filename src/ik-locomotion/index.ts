import * as THREE from 'three';
import type { Disposable, HeightQueryFn } from '../contracts/index.js';

export interface LimbChainSpec {
  id: string;
  upperBone: THREE.Bone;
  lowerBone: THREE.Bone;
  endBone: THREE.Bone;
  poleLocalOffset?: THREE.Vector3;
  restFootLocalOffset: THREE.Vector3;
  phaseGroup: number;
  stepLength?: number;
  stepHeight?: number;
  stepTriggerDistance?: number;
}

export interface GaitControllerOptions {
  stepDuration?: number;
  stridePredictScale?: number;
  pelvisBobAmplitude?: number;
  pelvisBankFactor?: number;
  torsoLeanFactor?: number;
  torsoAimSpeed?: number;
}

interface LimbRuntime {
  spec: LimbChainSpec;
  upperLen: number;
  lowerLen: number;
  plantedWorldPos: THREE.Vector3;
  plantedWorldNormal: THREE.Vector3;
  swingStartPos: THREE.Vector3;
  swingTargetPos: THREE.Vector3;
  swingTargetNormal: THREE.Vector3;
  swingProgress: number;
  isSwinging: boolean;
  currentFootPos: THREE.Vector3;
}

const _rootWorldPos = new THREE.Vector3();
const _rootWorldQuat = new THREE.Quaternion();
const _idealWorldPos = new THREE.Vector3();
const _upperPos = new THREE.Vector3();
const _endPos = new THREE.Vector3();
const _poleWorld = new THREE.Vector3();
const _toEnd = new THREE.Vector3();
const _toPole = new THREE.Vector3();
const _bendAxis = new THREE.Vector3();
const _dirA = new THREE.Vector3();
const _dirB = new THREE.Vector3();
const _midTarget = new THREE.Vector3();
const _curChildPos = new THREE.Vector3();
const _curBonePos = new THREE.Vector3();
const _curDir = new THREE.Vector3();
const _deltaQuat = new THREE.Quaternion();
const _parentQuat = new THREE.Quaternion();
const _invParentQuat = new THREE.Quaternion();
const _worldQuat = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _flatVel = new THREE.Vector3();
const _rightVec = new THREE.Vector3();

export class MultiLimbGaitController implements Disposable {
  readonly limbs: LimbRuntime[] = [];
  private readonly rootObject: THREE.Object3D;
  private readonly pelvisBone?: THREE.Bone;
  private readonly spineBone?: THREE.Bone;

  private readonly stepDuration: number;
  private readonly stridePredictScale: number;
  private readonly pelvisBobAmplitude: number;
  private readonly pelvisBankFactor: number;
  private readonly torsoLeanFactor: number;
  private readonly torsoAimSpeed: number;

  private readonly restPelvisY: number;
  private readonly restPelvisQuat = new THREE.Quaternion();
  private readonly restSpineQuat = new THREE.Quaternion();
  private activePhaseGroup = 0;

  constructor(
    rootObject: THREE.Object3D,
    limbSpecs: LimbChainSpec[],
    options?: GaitControllerOptions & {
      pelvisBone?: THREE.Bone;
      spineBone?: THREE.Bone;
    }
  ) {
    this.rootObject = rootObject;
    this.pelvisBone = options?.pelvisBone;
    this.spineBone = options?.spineBone;
    this.stepDuration = Math.max(0.08, options?.stepDuration ?? 0.28);
    this.stridePredictScale = options?.stridePredictScale ?? 0.22;
    this.pelvisBobAmplitude = options?.pelvisBobAmplitude ?? 0.045;
    this.pelvisBankFactor = options?.pelvisBankFactor ?? 0.08;
    this.torsoLeanFactor = options?.torsoLeanFactor ?? 0.035;
    this.torsoAimSpeed = options?.torsoAimSpeed ?? 8;

    this.restPelvisY = this.pelvisBone ? this.pelvisBone.position.y : 0;
    if (this.pelvisBone) this.restPelvisQuat.copy(this.pelvisBone.quaternion);
    if (this.spineBone) this.restSpineQuat.copy(this.spineBone.quaternion);

    rootObject.updateMatrixWorld(true);
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();
    const pC = new THREE.Vector3();

    for (let i = 0; i < limbSpecs.length; i++) {
      const spec = limbSpecs[i];
      spec.upperBone.getWorldPosition(pA);
      spec.lowerBone.getWorldPosition(pB);
      spec.endBone.getWorldPosition(pC);

      const upperLen = Math.max(0.05, pA.distanceTo(pB));
      const lowerLen = Math.max(0.05, pB.distanceTo(pC));

      this.limbs.push({
        spec,
        upperLen,
        lowerLen,
        plantedWorldPos: pC.clone(),
        plantedWorldNormal: new THREE.Vector3(0, 1, 0),
        swingStartPos: pC.clone(),
        swingTargetPos: pC.clone(),
        swingTargetNormal: new THREE.Vector3(0, 1, 0),
        swingProgress: 0,
        isSwinging: false,
        currentFootPos: pC.clone(),
      });
    }
  }

  private solveTwoBoneIK(
    limb: LimbRuntime,
    targetWorldPos: THREE.Vector3,
    targetNormal: THREE.Vector3
  ): void {
    const { upperBone, lowerBone, endBone } = limb.spec;
    upperBone.getWorldPosition(_upperPos);

    _toEnd.subVectors(targetWorldPos, _upperPos);
    const maxReach = (limb.upperLen + limb.lowerLen) * 0.995;
    const minReach = Math.abs(limb.upperLen - limb.lowerLen) + 0.02;
    const dist = THREE.MathUtils.clamp(_toEnd.length(), minReach, maxReach);
    _dirA.copy(_toEnd).normalize();

    // Law of cosines for knee/elbow bend angle
    const a = limb.upperLen;
    const b = limb.lowerLen;
    const cosUpper = THREE.MathUtils.clamp(
      (a * a + dist * dist - b * b) / (2 * a * dist),
      -1,
      1
    );
    const sinUpper = Math.sqrt(Math.max(0, 1 - cosUpper * cosUpper));

    // Pole direction in world space
    if (limb.spec.poleLocalOffset) {
      _poleWorld.copy(limb.spec.poleLocalOffset).applyQuaternion(_rootWorldQuat).add(_upperPos);
    } else {
      _poleWorld.set(0, 0, 1).applyQuaternion(_rootWorldQuat).add(_upperPos);
    }

    _toPole.subVectors(_poleWorld, _upperPos);
    _bendAxis.crossVectors(_dirA, _toPole);
    if (_bendAxis.lengthSq() < 1e-6) {
      _bendAxis.set(1, 0, 0).applyQuaternion(_rootWorldQuat);
    } else {
      _bendAxis.normalize();
    }

    // Mid-joint world target
    _dirB.crossVectors(_bendAxis, _dirA).normalize();
    _midTarget
      .copy(_upperPos)
      .addScaledVector(_dirA, a * cosUpper)
      .addScaledVector(_dirB, a * sinUpper);

    // Align upperBone toward _midTarget
    this.aimBoneToward(upperBone, lowerBone, _midTarget);
    // Align lowerBone toward targetWorldPos
    this.aimBoneToward(lowerBone, endBone, targetWorldPos);

    // Align endBone (foot/ankle) to ground slope normal
    if (endBone.parent) {
      endBone.parent.getWorldQuaternion(_parentQuat);
      _invParentQuat.copy(_parentQuat).invert();
    } else {
      _invParentQuat.identity();
    }
    _deltaQuat.setFromUnitVectors(_up, targetNormal);
    _worldQuat.copy(_deltaQuat).multiply(_rootWorldQuat);
    endBone.quaternion.copy(_invParentQuat).multiply(_worldQuat).normalize();
    endBone.updateMatrixWorld(true);
  }

  private aimBoneToward(
    bone: THREE.Bone,
    childBone: THREE.Bone,
    worldTarget: THREE.Vector3
  ): void {
    bone.updateMatrixWorld(true);
    bone.getWorldPosition(_curBonePos);
    childBone.getWorldPosition(_curChildPos);

    _curDir.subVectors(_curChildPos, _curBonePos);
    _toEnd.subVectors(worldTarget, _curBonePos);
    if (_curDir.lengthSq() < 1e-8 || _toEnd.lengthSq() < 1e-8) return;

    _curDir.normalize();
    _toEnd.normalize();

    if (bone.parent) {
      bone.parent.getWorldQuaternion(_parentQuat);
      _invParentQuat.copy(_parentQuat).invert();
    } else {
      _invParentQuat.identity();
    }

    _deltaQuat.setFromUnitVectors(_curDir, _toEnd);
    bone.getWorldQuaternion(_worldQuat);
    _worldQuat.premultiply(_deltaQuat);
    bone.quaternion.copy(_invParentQuat).multiply(_worldQuat).normalize();
    bone.updateMatrixWorld(true);
  }

  update(
    dt: number,
    rootVelocity: THREE.Vector3,
    heightQuery?: HeightQueryFn,
    aimWorldDirection?: THREE.Vector3
  ): void {
    const clampedDt = Math.min(dt, 0.05);
    this.rootObject.updateMatrixWorld(true);
    this.rootObject.getWorldPosition(_rootWorldPos);
    this.rootObject.getWorldQuaternion(_rootWorldQuat);

    // Check if any limb in current phase group is already swinging
    let anySwingingInOtherGroup = false;
    let currentGroupDone = true;
    for (let i = 0; i < this.limbs.length; i++) {
      const l = this.limbs[i];
      if (l.isSwinging) {
        if (l.spec.phaseGroup !== this.activePhaseGroup) anySwingingInOtherGroup = true;
        else currentGroupDone = false;
      }
    }

    if (currentGroupDone && !anySwingingInOtherGroup) {
      // Alternate group when idle or step needed
      const groups = new Set(this.limbs.map((l) => l.spec.phaseGroup));
      const groupList = Array.from(groups);
      if (groupList.length > 1) {
        const curIdx = groupList.indexOf(this.activePhaseGroup);
        this.activePhaseGroup = groupList[(curIdx + 1) % groupList.length];
      }
    }

    let swingingCount = 0;
    let avgFootY = 0;

    for (let i = 0; i < this.limbs.length; i++) {
      const l = this.limbs[i];
      const stepTrigger = l.spec.stepTriggerDistance ?? 0.35;
      const stepH = l.spec.stepHeight ?? 0.22;

      _idealWorldPos
        .copy(l.spec.restFootLocalOffset)
        .applyQuaternion(_rootWorldQuat)
        .add(_rootWorldPos)
        .addScaledVector(rootVelocity, this.stridePredictScale);

      if (heightQuery) {
        const hq = heightQuery(_idealWorldPos.x, _idealWorldPos.z);
        _idealWorldPos.y = hq.height;
        if (hq.normal) l.swingTargetNormal.copy(hq.normal).normalize();
        else l.swingTargetNormal.set(0, 1, 0);
      } else {
        _idealWorldPos.y = 0;
        l.swingTargetNormal.set(0, 1, 0);
      }

      if (!l.isSwinging) {
        const distFromIdeal = l.plantedWorldPos.distanceTo(_idealWorldPos);
        if (
          distFromIdeal > stepTrigger &&
          l.spec.phaseGroup === this.activePhaseGroup
        ) {
          l.isSwinging = true;
          l.swingProgress = 0;
          l.swingStartPos.copy(l.plantedWorldPos);
          l.swingTargetPos.copy(_idealWorldPos);
        }
        l.currentFootPos.copy(l.plantedWorldPos);
      }

      if (l.isSwinging) {
        swingingCount++;
        l.swingProgress += clampedDt / this.stepDuration;
        if (l.swingProgress >= 1) {
          l.isSwinging = false;
          l.swingProgress = 0;
          l.plantedWorldPos.copy(l.swingTargetPos);
          l.plantedWorldNormal.copy(l.swingTargetNormal);
          l.currentFootPos.copy(l.plantedWorldPos);
        } else {
          const t = l.swingProgress;
          const smoothT = t * t * (3 - 2 * t);
          l.currentFootPos.lerpVectors(l.swingStartPos, l.swingTargetPos, smoothT);
          // Parabolic arc lift
          l.currentFootPos.y += Math.sin(t * Math.PI) * stepH;
        }
      }

      avgFootY += l.currentFootPos.y;
    }

    avgFootY /= Math.max(1, this.limbs.length);

    // Pelvis vertical bob + lateral bank
    const speed = Math.hypot(rootVelocity.x, rootVelocity.z);
    if (this.pelvisBone) {
      const swingLift = swingingCount > 0 ? this.pelvisBobAmplitude : 0;
      const targetPelvisY = this.restPelvisY - Math.min(0.08, speed * 0.01) + swingLift * 0.5;
      this.pelvisBone.position.y = THREE.MathUtils.lerp(
        this.pelvisBone.position.y,
        targetPelvisY,
        1 - Math.exp(-12 * clampedDt)
      );
      _rightVec.set(1, 0, 0).applyQuaternion(_rootWorldQuat);
      const latSpeed = rootVelocity.dot(_rightVec);
      _deltaQuat.setFromAxisAngle(
        new THREE.Vector3(0, 0, 1),
        THREE.MathUtils.clamp(-latSpeed * this.pelvisBankFactor, -0.22, 0.22)
      );
      this.pelvisBone.quaternion.copy(this.restPelvisQuat).multiply(_deltaQuat);
    }

    // Upper torso velocity lean + optional aim twist
    if (this.spineBone) {
      _flatVel.set(rootVelocity.x, 0, rootVelocity.z);
      const leanAngle = THREE.MathUtils.clamp(
        _flatVel.length() * this.torsoLeanFactor,
        0,
        0.28
      );
      _deltaQuat.setFromAxisAngle(new THREE.Vector3(1, 0, 0), leanAngle);
      let targetQuat = this.restSpineQuat.clone().multiply(_deltaQuat);

      if (aimWorldDirection && aimWorldDirection.lengthSq() > 1e-6) {
        const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(_rootWorldQuat);
        const aimFlat = new THREE.Vector3(aimWorldDirection.x, 0, aimWorldDirection.z).normalize();
        const yawDiff = THREE.MathUtils.clamp(
          Math.atan2(
            fwd.z * aimFlat.x - fwd.x * aimFlat.z,
            fwd.x * aimFlat.x + fwd.z * aimFlat.z
          ),
          -0.8,
          0.8
        );
        const yawQ = new THREE.Quaternion().setFromAxisAngle(_up, yawDiff * 0.5);
        targetQuat.premultiply(yawQ);
      }

      this.spineBone.quaternion.slerp(
        targetQuat,
        1 - Math.exp(-this.torsoAimSpeed * clampedDt)
      );
    }

    void avgFootY;

    // Solve two-bone IK for all limbs
    for (let i = 0; i < this.limbs.length; i++) {
      const l = this.limbs[i];
      this.solveTwoBoneIK(l, l.currentFootPos, l.plantedWorldNormal);
    }
  }

  dispose(): void {
    this.limbs.length = 0;
  }
}
