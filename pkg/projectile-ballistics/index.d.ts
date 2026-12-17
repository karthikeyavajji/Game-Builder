import * as THREE from 'three';
import type { Disposable, RaycastHit, RaycastQueryFn } from '../contracts/index.js';
export interface SurfaceBallisticMaterial {
    hardness?: number;
    resistance?: number;
    restitution?: number;
    ricochetBoost?: number;
}
export interface ProjectileSpawnOptions {
    position: THREE.Vector3;
    velocity: THREE.Vector3;
    mass?: number;
    dragAreaCoeff?: number;
    penetrationPower?: number;
    ricochetThresholdCos?: number;
    maxBounces?: number;
    maxPenetrations?: number;
    maxAge?: number;
    gravityScale?: number;
    userTag?: number;
}
export interface ProjectileState {
    readonly id: number;
    active: boolean;
    readonly position: THREE.Vector3;
    readonly previousPosition: THREE.Vector3;
    readonly velocity: THREE.Vector3;
    mass: number;
    dragAreaCoeff: number;
    penetrationPower: number;
    ricochetThresholdCos: number;
    bouncesRemaining: number;
    penetrationsRemaining: number;
    age: number;
    maxAge: number;
    gravityScale: number;
    userTag: number;
}
export interface BallisticImpactEvent {
    projectile: ProjectileState;
    hit: RaycastHit;
    incidentVelocity: THREE.Vector3;
    incidentSpeed: number;
    impactEnergy: number;
    cosIncidence: number;
}
export interface BallisticSystemOptions {
    maxProjectiles?: number;
    gravity?: THREE.Vector3;
    wind?: THREE.Vector3;
    airDensity?: number;
    materialResolver?: (objectId: string | undefined, hit: RaycastHit) => SurfaceBallisticMaterial | undefined;
    onHit?: (event: BallisticImpactEvent) => void;
    onRicochet?: (event: BallisticImpactEvent, reflectedVelocity: THREE.Vector3) => void;
    onPenetrate?: (event: BallisticImpactEvent, exitPosition: THREE.Vector3, exitVelocity: THREE.Vector3) => void;
    onExpire?: (projectile: ProjectileState) => void;
}
export interface ShockwaveFalloffResult {
    distance: number;
    attenuation: number;
    impulse: THREE.Vector3;
}
export declare function computeShockwaveFalloff(origin: THREE.Vector3, targetPos: THREE.Vector3, radius: number, peakImpulse: number, out?: ShockwaveFalloffResult): ShockwaveFalloffResult;
export declare class BallisticSystem implements Disposable {
    readonly maxProjectiles: number;
    readonly gravity: THREE.Vector3;
    readonly wind: THREE.Vector3;
    airDensity: number;
    materialResolver?: (objectId: string | undefined, hit: RaycastHit) => SurfaceBallisticMaterial | undefined;
    onHit?: (event: BallisticImpactEvent) => void;
    onRicochet?: (event: BallisticImpactEvent, reflectedVelocity: THREE.Vector3) => void;
    onPenetrate?: (event: BallisticImpactEvent, exitPosition: THREE.Vector3, exitVelocity: THREE.Vector3) => void;
    onExpire?: (projectile: ProjectileState) => void;
    private readonly pool;
    private readonly activeIndices;
    private nextSpawnId;
    private readonly scratchRelVel;
    private readonly scratchAccel;
    private readonly scratchSegDir;
    private readonly scratchNormal;
    private readonly scratchReflected;
    private readonly scratchExitPos;
    private readonly scratchExitVel;
    private readonly scratchEvent;
    constructor(options?: BallisticSystemOptions);
    get activeCount(): number;
    spawn(options: ProjectileSpawnOptions): ProjectileState | null;
    forEachActive(visitor: (projectile: ProjectileState) => void): void;
    step(dt: number, raycast?: RaycastQueryFn): void;
    clear(): void;
    dispose(): void;
    private deactivateAtActiveIndex;
}
//# sourceMappingURL=index.d.ts.map