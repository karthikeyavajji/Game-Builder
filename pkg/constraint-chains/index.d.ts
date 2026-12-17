import * as THREE from 'three';
import type { Disposable, HeightQueryFn, PhysicsBodyProxy, RaycastQueryFn } from '../contracts/index.js';
export interface RopeOptions {
    points: THREE.Vector3[];
    nodeMass?: number;
    compliance?: number;
    bendCompliance?: number;
    maxTension?: number;
    gravity?: number;
    damping?: number;
    substeps?: number;
    pinStart?: boolean;
    pinEnd?: boolean;
    onBreak?: (linkIndex: number, worldPoint: THREE.Vector3) => void;
}
export interface RopeAnchor {
    nodeIndex: number;
    target: THREE.Object3D | THREE.Vector3;
    bodyProxy?: PhysicsBodyProxy;
}
export interface WheelSpec {
    id: string;
    localPosition: THREE.Vector3;
    restLength: number;
    maxTravel: number;
    wheelRadius: number;
    stiffness: number;
    damping: number;
    isSteerable?: boolean;
    isDriven?: boolean;
    antiRollPairId?: string;
    antiRollStiffness?: number;
}
export interface WheelRuntimeState {
    id: string;
    compression: number;
    prevCompression: number;
    grounded: boolean;
    contactPoint: THREE.Vector3;
    contactNormal: THREE.Vector3;
    steerAngle: number;
    spinAngle: number;
    angularSpeed: number;
    suspensionForce: number;
    longitudinalForce: number;
    lateralForce: number;
    slipRatio: number;
    slipAngle: number;
}
export interface VehicleControlInput {
    throttle: number;
    brake: number;
    handbrake: number;
    steerInput: number;
    maxSteerAngle?: number;
    wheelbase?: number;
    trackWidth?: number;
    driveForce?: number;
    brakeForce?: number;
}
export declare class ConstraintChain implements Disposable {
    readonly positions: THREE.Vector3[];
    readonly prevPositions: THREE.Vector3[];
    readonly velocities: THREE.Vector3[];
    readonly invMasses: Float32Array;
    readonly restLengths: Float32Array;
    readonly bendRestLengths: Float32Array;
    readonly brokenLinks: Uint8Array;
    readonly tensions: Float32Array;
    private readonly compliance;
    private readonly bendCompliance;
    private readonly maxTension;
    private readonly gravity;
    private readonly damping;
    private readonly substeps;
    private readonly anchors;
    private readonly onBreak?;
    constructor(options: RopeOptions);
    attachAnchor(anchor: RopeAnchor): void;
    update(dt: number, heightQuery?: HeightQueryFn): void;
    syncInstancedMesh(instancedMesh: THREE.InstancedMesh, linkRadius?: number): void;
    dispose(): void;
}
export declare function computeAckermannAngles(steerInputAngle: number, wheelbase: number, trackWidth: number): {
    leftAngle: number;
    rightAngle: number;
};
export declare class VehicleSuspensionSystem implements Disposable {
    readonly specs: WheelSpec[];
    readonly states: WheelRuntimeState[];
    private readonly specMap;
    constructor(wheels: WheelSpec[]);
    step(chassis: PhysicsBodyProxy, controls: VehicleControlInput, dt: number, querySurface: RaycastQueryFn | HeightQueryFn): void;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map