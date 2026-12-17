import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';
export interface ParticlePoolOptions {
    maxParticles?: number;
    geometry?: THREE.BufferGeometry;
    blending?: THREE.Blending;
    depthWrite?: boolean;
}
export interface ParticleBurstOptions {
    origin: THREE.Vector3;
    count: number;
    baseVelocity?: THREE.Vector3;
    speedMin?: number;
    speedMax?: number;
    spreadAngle?: number;
    gravity?: number;
    drag?: number;
    lifetimeMin?: number;
    lifetimeMax?: number;
    sizeStart?: number;
    sizeEnd?: number;
    colorStart?: THREE.ColorRepresentation;
    colorEnd?: THREE.ColorRepresentation;
}
export interface RibbonTrailOptions {
    maxSegments?: number;
    width?: number;
    lifetime?: number;
    colorStart?: THREE.ColorRepresentation;
    colorEnd?: THREE.ColorRepresentation;
    blending?: THREE.Blending;
}
export declare class GPUParticlePool implements Disposable {
    readonly mesh: THREE.InstancedMesh;
    readonly maxParticles: number;
    private readonly active;
    private readonly ages;
    private readonly lifetimes;
    private readonly pos;
    private readonly vel;
    private readonly grav;
    private readonly drag;
    private readonly sizeStart;
    private readonly sizeEnd;
    private readonly colorStart;
    private readonly colorEnd;
    private cursor;
    private rngState;
    private readonly ownsGeometry;
    constructor(options?: ParticlePoolOptions);
    private nextRand;
    get activeCount(): number;
    emitBurst(opts: ParticleBurstOptions): void;
    update(dt: number): void;
    dispose(): void;
}
export declare class RibbonTrail implements Disposable {
    readonly mesh: THREE.Mesh;
    readonly maxSegments: number;
    private readonly width;
    private readonly lifetime;
    private readonly colorStart;
    private readonly colorEnd;
    private readonly samplePos;
    private readonly sampleAges;
    private readonly sampleWidths;
    private sampleCount;
    private readonly vertPositions;
    private readonly vertColors;
    private readonly posAttr;
    private readonly colAttr;
    constructor(options?: RibbonTrailOptions);
    pushSample(worldPosition: THREE.Vector3, widthScale?: number): void;
    update(dt: number, cameraPosition: THREE.Vector3): void;
    clear(): void;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map