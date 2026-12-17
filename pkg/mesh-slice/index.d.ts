import * as THREE from 'three';
import type { ColliderSyncAdapter } from '../contracts/index.js';
export interface TriangleData {
    ax: number;
    ay: number;
    az: number;
    bx: number;
    by: number;
    bz: number;
    cx: number;
    cy: number;
    cz: number;
    nax: number;
    nay: number;
    naz: number;
    nbx: number;
    nby: number;
    nbz: number;
    ncx: number;
    ncy: number;
    ncz: number;
    uax: number;
    uay: number;
    ubx: number;
    uby: number;
    ucx: number;
    ucy: number;
    group: number;
}
export interface MeshHalfResult {
    geometry: THREE.BufferGeometry;
    volume: number;
    centroid: THREE.Vector3;
    bounds: THREE.Box3;
    triangleCount: number;
}
export interface MeshSliceOptions {
    capUvScale?: number;
    capGroupIndex?: number;
    exteriorGroupIndex?: number;
    planeEpsilon?: number;
    colliderAdapter?: ColliderSyncAdapter;
    positiveColliderId?: string;
    negativeColliderId?: string;
    recenterOrigin?: boolean;
}
export interface MeshSliceResult {
    positive: MeshHalfResult | null;
    negative: MeshHalfResult | null;
    cutSegmentCount: number;
    capLoopCount: number;
}
export declare function extractTriangleSoup(geometry: THREE.BufferGeometry, defaultGroup?: number): TriangleData[];
export declare function computeSoupMetrics(triangles: TriangleData[]): {
    volume: number;
    centroid: THREE.Vector3;
    bounds: THREE.Box3;
};
export declare function buildBufferGeometryFromSoup(triangles: TriangleData[], offset?: THREE.Vector3): THREE.BufferGeometry;
export declare function sliceTriangleSoup(triangles: TriangleData[], plane: THREE.Plane, options?: MeshSliceOptions): {
    positive: TriangleData[];
    negative: TriangleData[];
    cutSegmentCount: number;
    capLoopCount: number;
};
export declare function sliceGeometry(geometry: THREE.BufferGeometry, plane: THREE.Plane, options?: MeshSliceOptions): MeshSliceResult;
//# sourceMappingURL=index.d.ts.map