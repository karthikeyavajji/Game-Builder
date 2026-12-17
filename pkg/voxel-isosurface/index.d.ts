import * as THREE from 'three';
import type { ColliderSyncAdapter, Disposable } from '../contracts/index.js';
export interface VoxelVolumeOptions {
    chunkSize?: number;
    voxelSize?: number;
    origin?: THREE.Vector3;
}
export interface VoxelChunkData {
    readonly cx: number;
    readonly cy: number;
    readonly cz: number;
    readonly size: number;
    readonly voxelSize: number;
    readonly worldOrigin: THREE.Vector3;
    readonly materials: Uint16Array;
    readonly density: Float32Array;
    dirty: boolean;
}
export interface GreedyMeshOptions {
    enableVertexAO?: boolean;
    materialColors?: Record<number, THREE.ColorRepresentation>;
}
export declare class VoxelChunkVolume implements Disposable {
    readonly chunkSize: number;
    readonly voxelSize: number;
    readonly origin: THREE.Vector3;
    private readonly chunks;
    private readonly dirtyChunkList;
    constructor(options?: VoxelVolumeOptions);
    get chunkCount(): number;
    getOrCreateChunk(cx: number, cy: number, cz: number): VoxelChunkData;
    getChunk(cx: number, cy: number, cz: number): VoxelChunkData | undefined;
    getVoxel(vx: number, vy: number, vz: number): number;
    getDensity(vx: number, vy: number, vz: number): number;
    setVoxel(vx: number, vy: number, vz: number, materialId: number, density?: number): void;
    setSphere(centerWorld: THREE.Vector3, radiusWorld: number, materialId: number, blendSmooth?: boolean): number;
    carveCapsule(pointAWorld: THREE.Vector3, pointBWorld: THREE.Vector3, radiusWorld: number, materialId?: number): number;
    setBox(minWorld: THREE.Vector3, maxWorld: THREE.Vector3, materialId: number): number;
    flushDirtyChunks(): VoxelChunkData[];
    syncDirtyColliders(adapter: ColliderSyncAdapter, mode?: 'greedy' | 'isosurface', isoLevel?: number): number;
    getAllChunks(): VoxelChunkData[];
    clear(): void;
    dispose(): void;
    private markChunkDirty;
}
export declare function buildGreedyVoxelMesh(chunk: VoxelChunkData, options?: GreedyMeshOptions): THREE.BufferGeometry;
export declare function buildMarchingCubesMesh(chunk: VoxelChunkData, isoLevel?: number): THREE.BufferGeometry;
//# sourceMappingURL=index.d.ts.map