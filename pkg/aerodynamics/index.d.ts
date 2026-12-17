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
export declare class AerodynamicBodySolver implements Disposable {
    readonly surfaces: AirfoilSurfaceSpec[];
    airDensity: number;
    readonly windVelocity: THREE.Vector3;
    applyGroundEffect: boolean;
    readonly thrustLocal: THREE.Vector3;
    readonly thrustOffsetLocal: THREE.Vector3;
    private readonly scratchSurfacePosWorld;
    private readonly scratchOffsetWorld;
    private readonly scratchSurfaceVelWorld;
    private readonly scratchRelAirflow;
    private readonly scratchRotQuat;
    private readonly scratchDeflectAxis;
    private readonly scratchNormalWorld;
    private readonly scratchForwardWorld;
    private readonly scratchSideDir;
    private readonly scratchLiftDir;
    private readonly scratchDragDir;
    private readonly scratchSurfaceForce;
    private readonly scratchCrossTorque;
    private readonly scratchThrustWorld;
    private readonly scratchThrustOffsetWorld;
    private readonly scratchResult;
    constructor(options: AerodynamicBodyOptions);
    setSurfaceDeflection(surfaceIndex: number, deflectionRad: number): void;
    setThrustVector(thrustLocal: THREE.Vector3, offsetLocal?: THREE.Vector3): void;
    step(body: PhysicsBodyProxy, dt: number, heightQuery?: HeightQueryFn, applyToBody?: boolean): AerodynamicStepResult;
    evaluateLiftCoefficient(alphaRad: number, stallAngleRad: number, maxCl: number): number;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map