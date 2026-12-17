// src/constraint-chains/index.ts
import * as THREE from "three";
var _diff = new THREE.Vector3();
var _corr = new THREE.Vector3();
var _tmpPt = new THREE.Vector3();
var _rayOrigin = new THREE.Vector3();
var _rayDir = new THREE.Vector3();
var _down = new THREE.Vector3(0, -1, 0);
var _up = new THREE.Vector3(0, 1, 0);
var _forward = new THREE.Vector3();
var _right = new THREE.Vector3();
var _wheelWorldPos = new THREE.Vector3();
var _wheelVel = new THREE.Vector3();
var _rCross = new THREE.Vector3();
var _forceVec = new THREE.Vector3();
var _wheelForward = new THREE.Vector3();
var _wheelRight = new THREE.Vector3();
var _steerQuat = new THREE.Quaternion();
var ConstraintChain = class {
  constructor(options) {
    this.anchors = [];
    const n = options.points.length;
    this.positions = options.points.map((p) => p.clone());
    this.prevPositions = options.points.map((p) => p.clone());
    this.velocities = options.points.map(() => new THREE.Vector3());
    this.invMasses = new Float32Array(n);
    const invM = options.nodeMass && options.nodeMass > 0 ? 1 / options.nodeMass : 1;
    this.invMasses.fill(invM);
    if (options.pinStart && n > 0) this.invMasses[0] = 0;
    if (options.pinEnd && n > 1) this.invMasses[n - 1] = 0;
    const segCount = Math.max(0, n - 1);
    this.restLengths = new Float32Array(segCount);
    this.brokenLinks = new Uint8Array(segCount);
    this.tensions = new Float32Array(segCount);
    for (let i = 0; i < segCount; i++) {
      this.restLengths[i] = Math.max(1e-4, options.points[i].distanceTo(options.points[i + 1]));
    }
    const bendCount = Math.max(0, n - 2);
    this.bendRestLengths = new Float32Array(bendCount);
    for (let i = 0; i < bendCount; i++) {
      this.bendRestLengths[i] = Math.max(1e-4, options.points[i].distanceTo(options.points[i + 2]));
    }
    this.compliance = options.compliance ?? 1e-5;
    this.bendCompliance = options.bendCompliance ?? 0.01;
    this.maxTension = options.maxTension ?? Infinity;
    this.gravity = options.gravity ?? -9.81;
    this.damping = options.damping ?? 0.99;
    this.substeps = Math.max(1, options.substeps ?? 5);
    this.onBreak = options.onBreak;
  }
  attachAnchor(anchor) {
    if (anchor.nodeIndex < 0 || anchor.nodeIndex >= this.positions.length) return;
    this.invMasses[anchor.nodeIndex] = 0;
    this.anchors.push(anchor);
  }
  update(dt, heightQuery) {
    const n = this.positions.length;
    if (n < 2) return;
    const clampedDt = Math.min(dt, 0.05);
    const subDt = clampedDt / this.substeps;
    const alpha = this.compliance / (subDt * subDt);
    const bendAlpha = this.bendCompliance / (subDt * subDt);
    this.tensions.fill(0);
    for (let s = 0; s < this.substeps; s++) {
      for (let a = 0; a < this.anchors.length; a++) {
        const anc = this.anchors[a];
        if ("isObject3D" in anc.target) {
          anc.target.getWorldPosition(_tmpPt);
        } else {
          _tmpPt.copy(anc.target);
        }
        this.positions[anc.nodeIndex].copy(_tmpPt);
        this.prevPositions[anc.nodeIndex].copy(_tmpPt);
      }
      for (let i = 0; i < n; i++) {
        if (this.invMasses[i] === 0) continue;
        this.velocities[i].y += this.gravity * subDt;
        this.velocities[i].multiplyScalar(Math.pow(this.damping, subDt * 60));
        this.prevPositions[i].copy(this.positions[i]);
        this.positions[i].addScaledVector(this.velocities[i], subDt);
      }
      const segCount = n - 1;
      for (let i = 0; i < segCount; i++) {
        if (this.brokenLinks[i]) continue;
        const w0 = this.invMasses[i];
        const w1 = this.invMasses[i + 1];
        const wSum = w0 + w1 + alpha;
        if (wSum <= 1e-10) continue;
        _diff.subVectors(this.positions[i + 1], this.positions[i]);
        const len = _diff.length();
        if (len < 1e-7) continue;
        const c = len - this.restLengths[i];
        const lambda = -c / wSum;
        const tension = Math.abs(lambda) / (subDt * subDt);
        if (tension > this.tensions[i]) this.tensions[i] = tension;
        if (tension > this.maxTension) {
          this.brokenLinks[i] = 1;
          if (this.onBreak) {
            _tmpPt.addVectors(this.positions[i], this.positions[i + 1]).multiplyScalar(0.5);
            this.onBreak(i, _tmpPt);
          }
          continue;
        }
        _corr.copy(_diff).multiplyScalar(lambda / len);
        if (w0 > 0) this.positions[i].addScaledVector(_corr, -w0);
        if (w1 > 0) this.positions[i + 1].addScaledVector(_corr, w1);
      }
      for (let i = 0; i < this.bendRestLengths.length; i++) {
        if (this.brokenLinks[i] || this.brokenLinks[i + 1]) continue;
        const w0 = this.invMasses[i];
        const w2 = this.invMasses[i + 2];
        const wSum = w0 + w2 + bendAlpha;
        if (wSum <= 1e-10) continue;
        _diff.subVectors(this.positions[i + 2], this.positions[i]);
        const len = _diff.length();
        if (len < 1e-7) continue;
        const c = len - this.bendRestLengths[i];
        const lambda = -c / wSum;
        _corr.copy(_diff).multiplyScalar(lambda / len);
        if (w0 > 0) this.positions[i].addScaledVector(_corr, -w0);
        if (w2 > 0) this.positions[i + 2].addScaledVector(_corr, w2);
      }
      for (let i = 0; i < n; i++) {
        if (this.invMasses[i] === 0) continue;
        if (heightQuery) {
          const groundY = heightQuery(this.positions[i].x, this.positions[i].z).height;
          if (this.positions[i].y < groundY) {
            this.positions[i].y = groundY;
          }
        }
        this.velocities[i].subVectors(this.positions[i], this.prevPositions[i]).divideScalar(subDt);
      }
    }
  }
  syncInstancedMesh(instancedMesh, linkRadius = 0.03) {
    const segCount = this.positions.length - 1;
    const mat = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const maxCount = Math.min(segCount, instancedMesh.count);
    for (let i = 0; i < maxCount; i++) {
      if (this.brokenLinks[i]) {
        scale.set(0, 0, 0);
        mat.compose(mid, quat, scale);
        instancedMesh.setMatrixAt(i, mat);
        continue;
      }
      _diff.subVectors(this.positions[i + 1], this.positions[i]);
      const len = _diff.length();
      mid.addVectors(this.positions[i], this.positions[i + 1]).multiplyScalar(0.5);
      if (len > 1e-6) {
        _diff.divideScalar(len);
        quat.setFromUnitVectors(up, _diff);
        scale.set(linkRadius, len, linkRadius);
      } else {
        scale.set(0, 0, 0);
      }
      mat.compose(mid, quat, scale);
      instancedMesh.setMatrixAt(i, mat);
    }
    instancedMesh.instanceMatrix.needsUpdate = true;
  }
  dispose() {
    this.positions.length = 0;
    this.prevPositions.length = 0;
    this.velocities.length = 0;
    this.anchors.length = 0;
  }
};
function computeAckermannAngles(steerInputAngle, wheelbase, trackWidth) {
  if (Math.abs(steerInputAngle) < 1e-5 || wheelbase <= 1e-4) {
    return { leftAngle: steerInputAngle, rightAngle: steerInputAngle };
  }
  const turnRadius = wheelbase / Math.tan(Math.abs(steerInputAngle));
  const inner = Math.atan2(wheelbase, Math.max(0.1, turnRadius - trackWidth * 0.5));
  const outer = Math.atan2(wheelbase, turnRadius + trackWidth * 0.5);
  return steerInputAngle > 0 ? { leftAngle: inner, rightAngle: outer } : { leftAngle: -outer, rightAngle: -inner };
}
function pacejkaCurve(slip, peak = 1.15, stiffness = 10, shape = 1.6) {
  const x = stiffness * slip;
  return peak * Math.sin(shape * Math.atan(x));
}
var VehicleSuspensionSystem = class {
  constructor(wheels) {
    this.specMap = /* @__PURE__ */ new Map();
    this.specs = wheels;
    this.states = wheels.map((w) => ({
      id: w.id,
      compression: 0,
      prevCompression: 0,
      grounded: false,
      contactPoint: new THREE.Vector3(),
      contactNormal: new THREE.Vector3(0, 1, 0),
      steerAngle: 0,
      spinAngle: 0,
      angularSpeed: 0,
      suspensionForce: 0,
      longitudinalForce: 0,
      lateralForce: 0,
      slipRatio: 0,
      slipAngle: 0
    }));
    for (let i = 0; i < wheels.length; i++) {
      this.specMap.set(wheels[i].id, i);
    }
  }
  step(chassis, controls, dt, querySurface) {
    const clampedDt = Math.min(dt, 0.05);
    const maxSteer = controls.maxSteerAngle ?? 0.55;
    const wheelbase = controls.wheelbase ?? 2.6;
    const trackWidth = controls.trackWidth ?? 1.6;
    const driveForce = controls.driveForce ?? 6500;
    const brakeForce = controls.brakeForce ?? 8e3;
    const ack = computeAckermannAngles(controls.steerInput * maxSteer, wheelbase, trackWidth);
    _forward.set(0, 0, 1).applyQuaternion(chassis.quaternion).normalize();
    _right.set(1, 0, 0).applyQuaternion(chassis.quaternion).normalize();
    _rayDir.copy(_down).applyQuaternion(chassis.quaternion).normalize();
    let drivenCount = 0;
    for (let i = 0; i < this.specs.length; i++) {
      if (this.specs[i].isDriven) drivenCount++;
    }
    const perWheelDrive = drivenCount > 0 ? controls.throttle * driveForce / drivenCount : 0;
    for (let i = 0; i < this.specs.length; i++) {
      const spec = this.specs[i];
      const st = this.states[i];
      st.prevCompression = st.compression;
      if (spec.isSteerable) {
        st.steerAngle = spec.localPosition.x >= 0 ? ack.leftAngle : ack.rightAngle;
      } else {
        st.steerAngle = 0;
      }
      _wheelWorldPos.copy(spec.localPosition).applyQuaternion(chassis.quaternion).add(chassis.position);
      _rayOrigin.copy(_wheelWorldPos);
      const maxRay = spec.restLength + spec.wheelRadius;
      let hitDist = maxRay + 1;
      let hitNormalX = 0;
      let hitNormalY = 1;
      let hitNormalZ = 0;
      if (querySurface.length >= 3) {
        const hit = querySurface(_rayOrigin, _rayDir, maxRay);
        if (hit) {
          hitDist = hit.distance;
          hitNormalX = hit.normal.x;
          hitNormalY = hit.normal.y;
          hitNormalZ = hit.normal.z;
        }
      } else {
        const hq = querySurface(_rayOrigin.x, _rayOrigin.z);
        const dist = _rayOrigin.y - hq.height;
        if (dist <= maxRay) {
          hitDist = dist;
          if (hq.normal) {
            hitNormalX = hq.normal.x;
            hitNormalY = hq.normal.y;
            hitNormalZ = hq.normal.z;
          }
        }
      }
      if (hitDist <= maxRay) {
        st.grounded = true;
        st.contactNormal.set(hitNormalX, hitNormalY, hitNormalZ).normalize();
        st.contactPoint.copy(_rayOrigin).addScaledVector(_rayDir, hitDist);
        const currentSpringLen = Math.max(
          spec.restLength - spec.maxTravel,
          hitDist - spec.wheelRadius
        );
        const comp = THREE.MathUtils.clamp(spec.restLength - currentSpringLen, 0, spec.maxTravel);
        st.compression = comp;
        const compVel = clampedDt > 1e-6 ? (comp - st.prevCompression) / clampedDt : 0;
        let springF = Math.max(0, spec.stiffness * comp + spec.damping * compVel);
        if (spec.antiRollPairId) {
          const pairIdx = this.specMap.get(spec.antiRollPairId);
          if (pairIdx !== void 0) {
            const pairComp = this.states[pairIdx].compression;
            const antiStiff = spec.antiRollStiffness ?? spec.stiffness * 0.25;
            springF = Math.max(0, springF + (comp - pairComp) * antiStiff);
          }
        }
        st.suspensionForce = springF;
        _forceVec.copy(st.contactNormal).multiplyScalar(springF);
        chassis.applyForceAtPoint(_forceVec, _wheelWorldPos);
        _steerQuat.setFromAxisAngle(_up, st.steerAngle);
        _wheelForward.copy(_forward).applyQuaternion(_steerQuat).normalize();
        _wheelRight.copy(_right).applyQuaternion(_steerQuat).normalize();
        _tmpPt.subVectors(st.contactPoint, chassis.position);
        _rCross.crossVectors(chassis.angularVelocity, _tmpPt);
        _wheelVel.copy(chassis.linearVelocity).add(_rCross);
        const vLong = _wheelVel.dot(_wheelForward);
        const vLat = _wheelVel.dot(_wheelRight);
        const speedRef = Math.max(1, Math.abs(vLong));
        st.slipAngle = Math.atan2(vLat, speedRef);
        const targetSpin = vLong / Math.max(0.05, spec.wheelRadius);
        st.angularSpeed = THREE.MathUtils.lerp(st.angularSpeed, targetSpin, 0.35);
        st.spinAngle += st.angularSpeed * clampedDt;
        const handbrakeFactor = !spec.isSteerable && controls.handbrake > 0 ? 0.35 : 1;
        const latMu = -pacejkaCurve(st.slipAngle, 1.15 * handbrakeFactor, 6.5, 1.4);
        st.lateralForce = springF * latMu;
        let longForce = spec.isDriven ? perWheelDrive : 0;
        const activeBrake = controls.brake + (!spec.isSteerable ? controls.handbrake : 0);
        if (activeBrake > 0 && Math.abs(vLong) > 0.05) {
          longForce -= Math.sign(vLong) * Math.min(1, activeBrake) * brakeForce * 0.25;
        }
        longForce -= vLong * 18;
        const maxTraction = springF * 1.25;
        st.longitudinalForce = THREE.MathUtils.clamp(longForce, -maxTraction, maxTraction);
        st.slipRatio = THREE.MathUtils.clamp(st.longitudinalForce / Math.max(1, maxTraction), -1, 1);
        _forceVec.copy(_wheelForward).multiplyScalar(st.longitudinalForce).addScaledVector(_wheelRight, st.lateralForce);
        chassis.applyForceAtPoint(_forceVec, st.contactPoint);
      } else {
        st.grounded = false;
        st.compression = 0;
        st.suspensionForce = 0;
        st.longitudinalForce = 0;
        st.lateralForce = 0;
        st.slipAngle = 0;
        st.slipRatio = 0;
      }
    }
  }
  dispose() {
    this.specs.length = 0;
    this.states.length = 0;
    this.specMap.clear();
  }
};
export {
  ConstraintChain,
  VehicleSuspensionSystem,
  computeAckermannAngles
};
//# sourceMappingURL=index.js.map
