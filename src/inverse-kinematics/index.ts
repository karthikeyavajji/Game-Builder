import * as THREE from 'three';

export interface IKJointConstraint {
  maxSwingRad?: number;
  hingeAxisLocal?: THREE.Vector3;
  minAngleRad?: number;
  maxAngleRad?: number;
}

export interface IKSolverResult {
  reached: boolean;
  finalError: number;
  iterationsUsed: number;
}

const MAX_CHAIN_JOINTS = 64;
const _positions: THREE.Vector3[] = Array.from({ length: MAX_CHAIN_JOINTS }, () => new THREE.Vector3());
const _lengths = new Float64Array(MAX_CHAIN_JOINTS);
const _rootPos = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _curDir = new THREE.Vector3();
const _nextDir = new THREE.Vector3();
const _deltaQuat = new THREE.Quaternion();
const _parentWorldQuat = new THREE.Quaternion();
const _invParentQuat = new THREE.Quaternion();
const _jointWorldPos = new THREE.Vector3();
const _endWorldPos = new THREE.Vector3();
const _toEnd = new THREE.Vector3();
const _toTarget = new THREE.Vector3();
const _poleProj = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _hingeWorld = new THREE.Vector3();
const _twistQuat = new THREE.Quaternion();
const _aimForward = new THREE.Vector3();

function updateChainMatrices(bones: THREE.Object3D[]): void {
  if (bones.length === 0) return;
  let root: THREE.Object3D = bones[0];
  while (root.parent) {
    root = root.parent;
  }
  root.updateMatrixWorld(true);
}

function applyBoneOrientationsFromPositions(bones: THREE.Object3D[], positions: THREE.Vector3[]): void {
  const count = bones.length;
  for (let i = 0; i < count - 1; i++) {
    const bone = bones[i];
    const child = bones[i + 1];

    bone.updateMatrixWorld(true);
    child.getWorldPosition(_endWorldPos);
    bone.getWorldPosition(_jointWorldPos);

    _curDir.subVectors(_endWorldPos, _jointWorldPos);
    _nextDir.subVectors(positions[i + 1], positions[i]);

    if (_curDir.lengthSq() < 1e-10 || _nextDir.lengthSq() < 1e-10) continue;
    _curDir.normalize();
    _nextDir.normalize();

    const dot = THREE.MathUtils.clamp(_curDir.dot(_nextDir), -1, 1);
    if (dot > 0.99999) continue;

    if (dot < -0.99999) {
      _axis.set(0, 0, 1);
      if (Math.abs(_curDir.dot(_axis)) > 0.9) _axis.set(1, 0, 0);
      _axis.crossVectors(_curDir, _axis).normalize();
      _deltaQuat.setFromAxisAngle(_axis, Math.PI);
    } else {
      _deltaQuat.setFromUnitVectors(_curDir, _nextDir);
    }

    if (bone.parent) {
      bone.parent.getWorldQuaternion(_parentWorldQuat);
      _invParentQuat.copy(_parentWorldQuat).invert();
      bone.getWorldQuaternion(_twistQuat);
      _twistQuat.premultiply(_deltaQuat);
      bone.quaternion.multiplyQuaternions(_invParentQuat, _twistQuat).normalize();
    } else {
      bone.quaternion.premultiply(_deltaQuat).normalize();
    }
    bone.updateMatrixWorld(true);
  }
}

export function solveFABRIKChain(
  bones: THREE.Object3D[],
  targetWorld: THREE.Vector3,
  poleVectorWorld?: THREE.Vector3,
  iterations = 12,
  tolerance = 1e-3
): IKSolverResult {
  const n = Math.min(bones.length, MAX_CHAIN_JOINTS);
  if (n < 2) {
    return { reached: false, finalError: Infinity, iterationsUsed: 0 };
  }

  updateChainMatrices(bones);

  let totalLength = 0;
  for (let i = 0; i < n; i++) {
    bones[i].getWorldPosition(_positions[i]);
    if (i > 0) {
      const len = _positions[i].distanceTo(_positions[i - 1]);
      _lengths[i - 1] = len;
      totalLength += len;
    }
  }

  _rootPos.copy(_positions[0]);
  const distToTarget = _rootPos.distanceTo(targetWorld);

  if (distToTarget >= totalLength - 1e-6) {
    // Target out of reach: stretch straight toward target
    _dir.subVectors(targetWorld, _rootPos).normalize();
    for (let i = 1; i < n; i++) {
      _positions[i].copy(_positions[i - 1]).addScaledVector(_dir, _lengths[i - 1]);
    }
    applyBoneOrientationsFromPositions(bones.slice(0, n), _positions);
    const err = _positions[n - 1].distanceTo(targetWorld);
    return { reached: err <= tolerance, finalError: err, iterationsUsed: 1 };
  }

  let iter = 0;
  let finalError = _positions[n - 1].distanceTo(targetWorld);
  const maxIter = Math.max(1, Math.floor(iterations));

  while (iter < maxIter && finalError > tolerance) {
    // Backward reaching: pin end effector to target
    _positions[n - 1].copy(targetWorld);
    for (let i = n - 2; i >= 0; i--) {
      _dir.subVectors(_positions[i], _positions[i + 1]);
      const d = _dir.length();
      if (d > 1e-8) _dir.multiplyScalar(_lengths[i] / d);
      else _dir.set(0, -_lengths[i], 0);
      _positions[i].copy(_positions[i + 1]).add(_dir);
    }

    // Forward reaching: pin root back to original position
    _positions[0].copy(_rootPos);
    for (let i = 0; i < n - 1; i++) {
      _dir.subVectors(_positions[i + 1], _positions[i]);
      const d = _dir.length();
      if (d > 1e-8) _dir.multiplyScalar(_lengths[i] / d);
      else _dir.set(0, -_lengths[i], 0);
      _positions[i + 1].copy(_positions[i]).add(_dir);
    }

    // Optional pole-vector bend hint for intermediate joints
    if (poleVectorWorld && n >= 3) {
      _axis.subVectors(_positions[n - 1], _positions[0]);
      const spanLenSq = _axis.lengthSq();
      if (spanLenSq > 1e-8) {
        _axis.divideScalar(Math.sqrt(spanLenSq));
        for (let i = 1; i < n - 1; i++) {
          const projLen = _curDir.subVectors(_positions[i], _positions[0]).dot(_axis);
          _nextDir.copy(_positions[0]).addScaledVector(_axis, projLen);

          // Vector from line to joint
          _toEnd.subVectors(_positions[i], _nextDir);
          const radius = _toEnd.length();
          if (radius > 1e-5) {
            // Vector from line to pole
            const poleProjLen = _poleProj.subVectors(poleVectorWorld, _positions[0]).dot(_axis);
            _poleProj.copy(_positions[0]).addScaledVector(_axis, poleProjLen);
            _toTarget.subVectors(poleVectorWorld, _poleProj);
            if (_toTarget.lengthSq() > 1e-6) {
              _toTarget.normalize();
              _positions[i].copy(_nextDir).addScaledVector(_toTarget, radius);
            }
          }
        }
      }
    }

    finalError = _positions[n - 1].distanceTo(targetWorld);
    iter++;
  }

  applyBoneOrientationsFromPositions(bones.slice(0, n), _positions);
  bones[n - 1].getWorldPosition(_endWorldPos);
  finalError = _endWorldPos.distanceTo(targetWorld);

  return {
    reached: finalError <= tolerance,
    finalError,
    iterationsUsed: iter,
  };
}

export function solveCCDIKChain(
  bones: THREE.Object3D[],
  targetWorld: THREE.Vector3,
  constraints: Array<IKJointConstraint | undefined> = [],
  iterations = 15,
  tolerance = 1e-3
): IKSolverResult {
  const n = Math.min(bones.length, MAX_CHAIN_JOINTS);
  if (n < 2) {
    return { reached: false, finalError: Infinity, iterationsUsed: 0 };
  }

  updateChainMatrices(bones);

  const endBone = bones[n - 1];
  const maxIter = Math.max(1, Math.floor(iterations));
  let iter = 0;

  endBone.getWorldPosition(_endWorldPos);
  let err = _endWorldPos.distanceTo(targetWorld);

  while (iter < maxIter && err > tolerance) {
    for (let i = n - 2; i >= 0; i--) {
      const joint = bones[i];
      joint.getWorldPosition(_jointWorldPos);
      endBone.getWorldPosition(_endWorldPos);

      _toEnd.subVectors(_endWorldPos, _jointWorldPos);
      _toTarget.subVectors(targetWorld, _jointWorldPos);
      if (_toEnd.lengthSq() < 1e-10 || _toTarget.lengthSq() < 1e-10) continue;

      _toEnd.normalize();
      _toTarget.normalize();

      const c = constraints[i];
      if (c?.hingeAxisLocal) {
        joint.getWorldQuaternion(_parentWorldQuat);
        _hingeWorld.copy(c.hingeAxisLocal).normalize().applyQuaternion(_parentWorldQuat);

        // Project both vectors onto plane perpendicular to hinge axis
        _toEnd.addScaledVector(_hingeWorld, -_toEnd.dot(_hingeWorld));
        _toTarget.addScaledVector(_hingeWorld, -_toTarget.dot(_hingeWorld));
        if (_toEnd.lengthSq() < 1e-8 || _toTarget.lengthSq() < 1e-8) continue;
        _toEnd.normalize();
        _toTarget.normalize();

        const sinA = _axis.crossVectors(_toEnd, _toTarget).dot(_hingeWorld);
        const cosA = THREE.MathUtils.clamp(_toEnd.dot(_toTarget), -1, 1);
        const angle = Math.atan2(sinA, cosA);
        _deltaQuat.setFromAxisAngle(_hingeWorld, angle);
      } else {
        const dot = THREE.MathUtils.clamp(_toEnd.dot(_toTarget), -1, 1);
        if (dot > 0.99999) continue;
        const rawAngle = Math.acos(dot);
        const clampedAngle = c?.maxSwingRad !== undefined ? Math.min(rawAngle, Math.max(0, c.maxSwingRad)) : rawAngle;
        _axis.crossVectors(_toEnd, _toTarget);
        if (_axis.lengthSq() < 1e-10) continue;
        _axis.normalize();
        _deltaQuat.setFromAxisAngle(_axis, clampedAngle);
      }

      if (joint.parent) {
        joint.parent.getWorldQuaternion(_parentWorldQuat);
        _invParentQuat.copy(_parentWorldQuat).invert();
        joint.getWorldQuaternion(_twistQuat);
        _twistQuat.premultiply(_deltaQuat);
        joint.quaternion.multiplyQuaternions(_invParentQuat, _twistQuat).normalize();
      } else {
        joint.quaternion.premultiply(_deltaQuat).normalize();
      }

      // Clamp hinge angle if local min/max requested
      if (c?.hingeAxisLocal && (c.minAngleRad !== undefined || c.maxAngleRad !== undefined)) {
        const minA = c.minAngleRad ?? -Math.PI;
        const maxA = c.maxAngleRad ?? Math.PI;
        // Extract twist angle around hingeAxisLocal
        const q = joint.quaternion;
        const h = c.hingeAxisLocal;
        const proj = q.x * h.x + q.y * h.y + q.z * h.z;
        const currentAngle = 2 * Math.atan2(proj, q.w);
        const clamped = THREE.MathUtils.clamp(currentAngle, minA, maxA);
        if (Math.abs(clamped - currentAngle) > 1e-5) {
          joint.quaternion.setFromAxisAngle(h, clamped);
        }
      }

      joint.updateMatrixWorld(true);
    }

    endBone.getWorldPosition(_endWorldPos);
    err = _endWorldPos.distanceTo(targetWorld);
    iter++;
  }

  return {
    reached: err <= tolerance,
    finalError: err,
    iterationsUsed: iter,
  };
}

export function applyMultiBoneAimTwist(
  spineBones: THREE.Object3D[],
  targetWorld: THREE.Vector3,
  weights: number[],
  maxAngleRad = Math.PI * 0.65,
  aimAxisLocal: THREE.Vector3 = new THREE.Vector3(0, 0, 1)
): void {
  const n = spineBones.length;
  if (n === 0) return;

  updateChainMatrices(spineBones);

  let weightSum = 0;
  for (let i = 0; i < n; i++) {
    weightSum += Math.max(0, weights[i] ?? 1);
  }
  if (weightSum <= 1e-6) return;

  for (let i = 0; i < n; i++) {
    const bone = spineBones[i];
    const w = Math.max(0, weights[i] ?? 1) / weightSum;
    if (w <= 0) continue;

    bone.getWorldPosition(_jointWorldPos);
    bone.getWorldQuaternion(_twistQuat);
    _aimForward.copy(aimAxisLocal).normalize().applyQuaternion(_twistQuat);
    _toTarget.subVectors(targetWorld, _jointWorldPos);
    if (_toTarget.lengthSq() < 1e-8) continue;
    _toTarget.normalize();

    const dot = THREE.MathUtils.clamp(_aimForward.dot(_toTarget), -1, 1);
    const fullAngle = Math.min(Math.acos(dot), Math.max(0, maxAngleRad));
    const stepAngle = fullAngle * w;
    if (stepAngle <= 1e-5) continue;

    _axis.crossVectors(_aimForward, _toTarget);
    if (_axis.lengthSq() < 1e-8) continue;
    _axis.normalize();

    _deltaQuat.setFromAxisAngle(_axis, stepAngle);

    if (bone.parent) {
      bone.parent.getWorldQuaternion(_parentWorldQuat);
      _invParentQuat.copy(_parentWorldQuat).invert();
      _twistQuat.premultiply(_deltaQuat);
      bone.quaternion.multiplyQuaternions(_invParentQuat, _twistQuat).normalize();
    } else {
      bone.quaternion.premultiply(_deltaQuat).normalize();
    }
    bone.updateMatrixWorld(true);
  }
}
