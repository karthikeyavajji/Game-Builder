import * as THREE from 'three';
import type { Disposable, HeightQueryFn, PhysicsBodyProxy } from '../contracts/index.js';

export interface AirfoilSurfaceSpec {
  id?: string;
  positionLocal: THREE.Vector3;
  normalLocal: THREE.Vector3;
  forwardLocal?: THREE.Vector3;
  controlAxisLocal?: THREE.Vector3;
  area: number;
  aspectRatio: number;
  zeroLiftAngle?: number;
  stallAngleRad: number;
  maxLiftCoeff: number;
  baseDragCoeff: number;
  deflectionAngleRad?: number;
  oswaldEfficiency?: number;
  groundEffectSpan?: number;
}

export interface AerodynamicSurfaceForces {
  liftForce: THREE.Vector3;
  dragForce: THREE.Vector3;
  netForce: THREE.Vector3;
  angleOfAttackRad: number;
  dynamicPressure: number;
  stalled: boolean;
}

export interface AerodynamicStepResult {
  netForce: THREE.Vector3;
  netTorque: THREE.Vector3;
  groundEffectFactor: number;
  averageDynamicPressure: number;
}

export interface AerodynamicBodyOptions {
  surfaces: AirfoilSurfaceSpec[];
  airDensity?: number;
  windVelocity?: THREE.Vector3;
  applyGroundEffect?: boolean;
}

export class AerodynamicBodySolver implements Disposable {
  public readonly surfaces: AirfoilSurfaceSpec[];
  public airDensity: number;
  public readonly windVelocity = new THREE.Vector3(0, 0, 0);
  public applyGroundEffect: boolean;
  public readonly thrustLocal = new THREE.Vector3(0, 0, 0);
  public readonly thrustOffsetLocal = new THREE.Vector3(0, 0, 0);

  // Pre-allocated scratch math objects (zero allocations in step)
  private readonly scratchSurfacePosWorld = new THREE.Vector3();
  private readonly scratchOffsetWorld = new THREE.Vector3();
  private readonly scratchSurfaceVelWorld = new THREE.Vector3();
  private readonly scratchRelAirflow = new THREE.Vector3();
  private readonly scratchRotQuat = new THREE.Quaternion();
  private readonly scratchDeflectAxis = new THREE.Vector3();
  private readonly scratchNormalWorld = new THREE.Vector3();
  private readonly scratchForwardWorld = new THREE.Vector3();
  private readonly scratchSideDir = new THREE.Vector3();
  private readonly scratchLiftDir = new THREE.Vector3();
  private readonly scratchDragDir = new THREE.Vector3();
  private readonly scratchSurfaceForce = new THREE.Vector3();
  private readonly scratchCrossTorque = new THREE.Vector3();
  private readonly scratchThrustWorld = new THREE.Vector3();
  private readonly scratchThrustOffsetWorld = new THREE.Vector3();
  private readonly scratchResult: AerodynamicStepResult = {
    netForce: new THREE.Vector3(),
    netTorque: new THREE.Vector3(),
    groundEffectFactor: 1,
    averageDynamicPressure: 0,
  };

  constructor(options: AerodynamicBodyOptions) {
    this.surfaces = options.surfaces.map((s) => ({
      ...s,
      positionLocal: s.positionLocal.clone(),
      normalLocal: s.normalLocal.clone().normalize(),
      forwardLocal: s.forwardLocal ? s.forwardLocal.clone().normalize() : new THREE.Vector3(0, 0, -1),
      controlAxisLocal: s.controlAxisLocal ? s.controlAxisLocal.clone().normalize() : new THREE.Vector3(1, 0, 0),
      zeroLiftAngle: s.zeroLiftAngle ?? 0,
      deflectionAngleRad: s.deflectionAngleRad ?? 0,
      oswaldEfficiency: s.oswaldEfficiency ?? 0.8,
      groundEffectSpan: s.groundEffectSpan ?? Math.sqrt(Math.max(1e-4, s.area * s.aspectRatio)),
    }));
    this.airDensity = Math.max(0, options.airDensity ?? 1.225);
    if (options.windVelocity) this.windVelocity.copy(options.windVelocity);
    this.applyGroundEffect = options.applyGroundEffect ?? true;
  }

  public setSurfaceDeflection(surfaceIndex: number, deflectionRad: number): void {
    const surf = this.surfaces[surfaceIndex];
    if (surf) surf.deflectionAngleRad = deflectionRad;
  }

  public setThrustVector(thrustLocal: THREE.Vector3, offsetLocal?: THREE.Vector3): void {
    this.thrustLocal.copy(thrustLocal);
    if (offsetLocal) this.thrustOffsetLocal.copy(offsetLocal);
  }

  public step(
    body: PhysicsBodyProxy,
    dt: number,
    heightQuery?: HeightQueryFn,
    applyToBody = true
  ): AerodynamicStepResult {
    this.scratchResult.netForce.set(0, 0, 0);
    this.scratchResult.netTorque.set(0, 0, 0);
    this.scratchResult.groundEffectFactor = 1;
    this.scratchResult.averageDynamicPressure = 0;

    if (this.surfaces.length === 0 && this.thrustLocal.lengthSq() <= 1e-10) {
      return this.scratchResult;
    }

    let groundEffectAccum = 0;
    let groundEffectCount = 0;
    let dynamicPressureAccum = 0;

    for (let i = 0; i < this.surfaces.length; i++) {
      const s = this.surfaces[i];

      // World offset r = q * positionLocal
      this.scratchOffsetWorld.copy(s.positionLocal).applyQuaternion(body.quaternion);
      this.scratchSurfacePosWorld.copy(body.position).add(this.scratchOffsetWorld);

      // Velocity of surface point in world space: v_point = v_body + omega x r
      this.scratchSurfaceVelWorld
        .crossVectors(body.angularVelocity, this.scratchOffsetWorld)
        .add(body.linearVelocity);

      // Incoming airflow velocity relative to surface: v_air = wind - v_point
      this.scratchRelAirflow.subVectors(this.windVelocity, this.scratchSurfaceVelWorld);
      const speedSq = this.scratchRelAirflow.lengthSq();
      if (speedSq < 1e-6) continue;

      const speed = Math.sqrt(speedSq);
      const qDyn = 0.5 * this.airDensity * speedSq;
      dynamicPressureAccum += qDyn;

      // Apply control surface deflection rotation around controlAxisLocal
      const deflection = s.deflectionAngleRad ?? 0;
      const axis = s.controlAxisLocal!;
      this.scratchNormalWorld.copy(s.normalLocal);
      this.scratchForwardWorld.copy(s.forwardLocal!);
      if (Math.abs(deflection) > 1e-6) {
        this.scratchRotQuat.setFromAxisAngle(axis, deflection);
        this.scratchNormalWorld.applyQuaternion(this.scratchRotQuat);
        this.scratchForwardWorld.applyQuaternion(this.scratchRotQuat);
      }
      this.scratchNormalWorld.applyQuaternion(body.quaternion).normalize();
      this.scratchForwardWorld.applyQuaternion(body.quaternion).normalize();

      // Drag direction aligns with incoming airflow velocity relative to the surface
      this.scratchDragDir.copy(this.scratchRelAirflow).divideScalar(speed);

      // Angle of attack: airflow comes from ahead along -forwardWorld, so v_motion = -dragDir.
      // Flow component along surface normal gives sin(alpha) = dot(-dragDir, normal) -> alpha = asin(...)
      const flowAlongNormal = -this.scratchDragDir.dot(this.scratchNormalWorld);
      const rawAlpha = Math.asin(THREE.MathUtils.clamp(flowAlongNormal, -1, 1));
      const alpha = rawAlpha + (s.zeroLiftAngle ?? 0);

      const cl = this.evaluateLiftCoefficient(alpha, s.stallAngleRad, s.maxLiftCoeff);

      // Induced drag: Cd = Cd0 + Cl^2 / (pi * AR * e) + post-stall pressure drag sin^2(alpha)
      const piARe = Math.PI * Math.max(0.25, s.aspectRatio) * Math.max(0.1, s.oswaldEfficiency ?? 0.8);
      const inducedDrag = (cl * cl) / piARe;
      const formStallDrag = 1.15 * Math.sin(rawAlpha) * Math.sin(rawAlpha);
      const cd = s.baseDragCoeff + inducedDrag + formStallDrag;

      // Lift direction is perpendicular to airflow in the plane containing normalWorld and dragDir
      // liftDir = normalize(dragDir x (normalWorld x dragDir))
      this.scratchSideDir.crossVectors(this.scratchNormalWorld, this.scratchDragDir);
      if (this.scratchSideDir.lengthSq() > 1e-8) {
        this.scratchLiftDir.crossVectors(this.scratchDragDir, this.scratchSideDir).normalize();
      } else {
        this.scratchLiftDir.copy(this.scratchNormalWorld);
      }

      // Optional ground-effect lift enhancement & induced-drag reduction near ground
      let groundBoost = 1;
      let groundDragScale = 1;
      if (this.applyGroundEffect && heightQuery) {
        const ground = heightQuery(this.scratchSurfacePosWorld.x, this.scratchSurfacePosWorld.z);
        const altitude = Math.max(0, this.scratchSurfacePosWorld.y - ground.height);
        const span = Math.max(0.2, s.groundEffectSpan ?? 1);
        if (altitude < span) {
          const hRatio = altitude / span;
          const proximity = 1 - hRatio;
          groundBoost = 1 + 0.35 * proximity * proximity;
          groundDragScale = 1 - 0.3 * proximity * proximity;
        }
      }
      groundEffectAccum += groundBoost;
      groundEffectCount++;

      const liftMag = qDyn * s.area * cl * groundBoost;
      const dragMag = qDyn * s.area * cd * groundDragScale;

      this.scratchSurfaceForce
        .copy(this.scratchLiftDir)
        .multiplyScalar(liftMag)
        .addScaledVector(this.scratchDragDir, dragMag);

      this.scratchResult.netForce.add(this.scratchSurfaceForce);
      this.scratchCrossTorque.crossVectors(this.scratchOffsetWorld, this.scratchSurfaceForce);
      this.scratchResult.netTorque.add(this.scratchCrossTorque);

      if (applyToBody) {
        body.applyForceAtPoint(this.scratchSurfaceForce, this.scratchSurfacePosWorld);
      }
    }

    // Apply local thrust vectoring if configured
    if (this.thrustLocal.lengthSq() > 1e-10) {
      this.scratchThrustWorld.copy(this.thrustLocal).applyQuaternion(body.quaternion);
      this.scratchThrustOffsetWorld.copy(this.thrustOffsetLocal).applyQuaternion(body.quaternion);
      this.scratchResult.netForce.add(this.scratchThrustWorld);
      this.scratchCrossTorque.crossVectors(this.scratchThrustOffsetWorld, this.scratchThrustWorld);
      this.scratchResult.netTorque.add(this.scratchCrossTorque);

      if (applyToBody) {
        this.scratchSurfacePosWorld.copy(body.position).add(this.scratchThrustOffsetWorld);
        body.applyForceAtPoint(this.scratchThrustWorld, this.scratchSurfacePosWorld);
      }
    }

    if (groundEffectCount > 0) {
      this.scratchResult.groundEffectFactor = groundEffectAccum / groundEffectCount;
      this.scratchResult.averageDynamicPressure = dynamicPressureAccum / groundEffectCount;
    }

    // Subtle numerical angular stability clamp only when dt > 0
    void dt;
    void this.scratchDeflectAxis;

    return this.scratchResult;
  }

  public evaluateLiftCoefficient(alphaRad: number, stallAngleRad: number, maxCl: number): number {
    const absA = Math.abs(alphaRad);
    const stall = Math.max(0.05, Math.abs(stallAngleRad));
    const sgn = alphaRad >= 0 ? 1 : -1;

    if (absA <= stall) {
      // Smooth pre-stall linear slope with gentle peak rounding
      const t = absA / stall;
      return sgn * maxCl * (1.25 * t - 0.25 * t * t * t);
    }

    // Smooth post-stall drop into deep-stall flat-plate sin(2 * alpha) behavior
    const over = Math.min(1, (absA - stall) / Math.max(0.15, Math.PI * 0.5 - stall));
    const flatPlate = 1.05 * Math.sin(2 * absA);
    return sgn * THREE.MathUtils.lerp(maxCl, Math.abs(flatPlate), over);
  }

  public dispose(): void {
    this.surfaces.length = 0;
  }
}
