import * as THREE from 'three';
import type { Disposable, PhysicsBodyProxy, WaterHeightFn } from '../contracts/index.js';
export interface BuoyancyOptions {
    resolution?: number;
    fluidDensity?: number;
    gravity?: number;
    linearDrag?: THREE.Vector3;
    angularDrag?: number;
    splashVelocityThreshold?: number;
    splashCooldown?: number;
}
export interface BuoyancySamplePoint {
    localPosition: THREE.Vector3;
    subVolume: number;
    radius: number;
    wasSubmerged: boolean;
    splashCooldownTimer: number;
}
export interface SplashEvent {
    position: THREE.Vector3;
    intensity: number;
}
export interface BuoyancyStepResult {
    submergedRatio: number;
    buoyantForce: THREE.Vector3;
    dragForce: THREE.Vector3;
    netTorque: THREE.Vector3;
    splashes: SplashEvent[];
}
export declare class HullBuoyancySolver implements Disposable {
    readonly samples: BuoyancySamplePoint[];
    readonly totalVolume: number;
    private readonly fluidDensity;
    private readonly gravity;
    private readonly linearDrag;
    private readonly angularDrag;
    private readonly splashVelocityThreshold;
    private readonly splashCooldown;
    private readonly splashPool;
    private readonly stepResult;
    constructor(geometry: THREE.BufferGeometry, options?: BuoyancyOptions);
    step(body: PhysicsBodyProxy, time: number, dt: number, waterHeightFn: WaterHeightFn): BuoyancyStepResult;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map