import * as THREE from 'three';
import type { ColliderSyncAdapter, Disposable, HeightQueryFn } from '../contracts/index.js';
export interface FractureOptions {
    shardCount?: number;
    impactPoint?: THREE.Vector3;
    impactBias?: number;
    seed?: number;
    density?: number;
    capUvScale?: number;
    capGroupIndex?: number;
    exteriorGroupIndex?: number;
    anchorPlane?: THREE.Plane;
    anchorBox?: THREE.Box3;
    isAnchored?: (bounds: THREE.Box3, centroid: THREE.Vector3) => boolean;
    colliderAdapter?: ColliderSyncAdapter;
    sourceColliderId?: string;
}
export interface FracturedShardData {
    id: number;
    geometry: THREE.BufferGeometry;
    centroid: THREE.Vector3;
    bounds: THREE.Box3;
    volume: number;
    mass: number;
    anchored: boolean;
    neighbors: number[];
}
export interface FractureResult {
    shards: FracturedShardData[];
    anchorIds: number[];
}
export interface FracturePoolOptions {
    maxActiveShards?: number;
    maxTotalShards?: number;
    gravity?: number;
    restitution?: number;
    friction?: number;
    sleepLinearThreshold?: number;
    sleepAngularThreshold?: number;
    sleepDelay?: number;
    fadeDuration?: number;
    colliderAdapter?: ColliderSyncAdapter;
}
export interface ShardRuntimeState {
    id: number;
    mesh: THREE.Mesh;
    mass: number;
    volume: number;
    radius: number;
    anchored: boolean;
    broken: boolean;
    sleeping: boolean;
    sleepTimer: number;
    age: number;
    fading: boolean;
    fadeTimer: number;
    velocity: THREE.Vector3;
    angularVelocity: THREE.Vector3;
    neighbors: number[];
}
export declare function fractureGeometry(geometry: THREE.BufferGeometry, options?: FractureOptions): FractureResult;
export declare class FractureSystem implements Disposable {
    private readonly shards;
    private readonly parentGroup;
    private readonly options;
    private readonly queue;
    private readonly visited;
    constructor(parentGroup: THREE.Object3D, options?: FracturePoolOptions);
    addFracturedResult(result: FractureResult, materials: THREE.Material | THREE.Material[], worldOrigin?: THREE.Vector3): ShardRuntimeState[];
    getShard(id: number): ShardRuntimeState | undefined;
    getAllShards(): ShardRuntimeState[];
    breakShard(id: number, impulse?: THREE.Vector3, angularImpulse?: THREE.Vector3): number[];
    applyRadialImpulse(impactWorldPoint: THREE.Vector3, radius: number, impulseMagnitude: number, breakThreshold?: number): number[];
    recomputeStructuralSupport(): number[];
    update(dt: number, heightQuery?: HeightQueryFn): void;
    private enforcePoolBudget;
    removeShard(id: number): void;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map