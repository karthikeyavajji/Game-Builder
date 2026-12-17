import * as THREE from 'three';
import type { Disposable, PhysicsBodyProxy } from '../contracts/index.js';
export interface DirectionalGravityRegion {
    id: string;
    bounds: THREE.Box3;
    acceleration: THREE.Vector3;
    priority?: number;
    override?: boolean;
}
export interface RadialGravityAttractor {
    id: string;
    center: THREE.Vector3;
    gravitationalStrength: number;
    minRadius?: number;
    maxRadius?: number;
    surfaceRadius?: number;
    uniformInSphere?: boolean;
}
export interface SurfaceNormalAttractor {
    id: string;
    bounds?: THREE.Box3;
    sampleSurfaceNormal: (worldPosition: THREE.Vector3, outNormal: THREE.Vector3) => number | null;
    gravityMagnitude: number;
    maxEffectiveDistance?: number;
}
export interface GravityFieldOptions {
    defaultGravity?: THREE.Vector3;
}
export declare function computeSurfaceAlignQuaternion(currentQuat: THREE.Quaternion, surfaceNormal: THREE.Vector3, dt: number, slerpSpeed?: number, out?: THREE.Quaternion): THREE.Quaternion;
export declare class GravityFieldSolver implements Disposable {
    readonly defaultGravity: THREE.Vector3;
    private readonly regions;
    private readonly radialAttractors;
    private readonly surfaceAttractors;
    private readonly scratchAccel;
    private readonly scratchNormal;
    constructor(options?: GravityFieldOptions);
    addDirectionalRegion(region: DirectionalGravityRegion): void;
    addRadialAttractor(attractor: RadialGravityAttractor): void;
    addSurfaceAttractor(attractor: SurfaceNormalAttractor): void;
    removeById(id: string): boolean;
    computeAcceleration(worldPosition: THREE.Vector3, out?: THREE.Vector3): THREE.Vector3;
    computeUpVector(worldPosition: THREE.Vector3, out?: THREE.Vector3): THREE.Vector3;
    applyToBody(body: PhysicsBodyProxy, dt: number): THREE.Vector3;
    clear(): void;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map