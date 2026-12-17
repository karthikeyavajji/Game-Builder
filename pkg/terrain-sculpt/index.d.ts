import * as THREE from 'three';
import type { ColliderSyncAdapter } from '../contracts/index.js';
export interface RadialDeformOptions {
    centerLocal: THREE.Vector3;
    radius: number;
    depth: number;
    rimHeight?: number;
    rimWidth?: number;
    roughnessNoise?: number;
    seed?: number;
    scorchColor?: THREE.Color;
    colorBlend?: number;
    createColorAttribute?: boolean;
    colliderAdapter?: ColliderSyncAdapter;
    chunkId?: string;
}
export interface PolylineTrenchOptions {
    pointsLocal: THREE.Vector3[];
    width: number;
    depth: number;
    bankHeight?: number;
    bankWidth?: number;
    smoothness?: number;
    scorchColor?: THREE.Color;
    colorBlend?: number;
    createColorAttribute?: boolean;
    colliderAdapter?: ColliderSyncAdapter;
    chunkId?: string;
}
export interface TerrainDeformResult {
    dirtyBox: THREE.Box3;
    modifiedVertexCount: number;
}
export declare function applyRadialDeform(geometry: THREE.BufferGeometry, options: RadialDeformOptions): TerrainDeformResult;
export declare function applyPolylineTrench(geometry: THREE.BufferGeometry, options: PolylineTrenchOptions): TerrainDeformResult;
//# sourceMappingURL=index.d.ts.map