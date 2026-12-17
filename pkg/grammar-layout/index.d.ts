import * as THREE from 'three';
export interface OBB3D {
    center: THREE.Vector3;
    axes: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    halfExtents: THREE.Vector3;
}
export interface PlanarGraphNode {
    id: number;
    x: number;
    z: number;
}
export interface PlanarGraphEdge {
    a: number;
    b: number;
    length: number;
    isMst: boolean;
}
export interface PlanarGraphResult {
    nodes: PlanarGraphNode[];
    edges: PlanarGraphEdge[];
    filletSegments: Array<{
        points: THREE.Vector3[];
    }>;
}
export interface VoronoiCell2D {
    site: THREE.Vector2;
    siteIndex: number;
    polygon: THREE.Vector2[];
}
export interface IntersectionFilletMesh {
    nodeId: number;
    geometry: THREE.BufferGeometry;
    outline: THREE.Vector2[];
}
export interface TransformSocket {
    id: string;
    position: THREE.Vector3;
    normal: THREE.Vector3;
    roll?: number;
    tagMask: number;
}
export interface SocketPlacementResult {
    matchedHostSocket: TransformSocket;
    matchedPartSocket: TransformSocket;
    worldPosition: THREE.Vector3;
    worldQuaternion: THREE.Quaternion;
    fitsWithoutOverlap: boolean;
}
export declare function splitOBBByRatio(obb: OBB3D, axisIndex: 0 | 1 | 2, ratio: number, gap?: number): [OBB3D, OBB3D];
export declare function insetPolygon2D(polygon: THREE.Vector2[], inset: number): THREE.Vector2[];
export declare function partitionPolygonVoronoi(boundaryPolygon2D: THREE.Vector2[], sites: THREE.Vector2[], insetMargin?: number): VoronoiCell2D[];
export declare function extrudeProfileWithCap(polygon: THREE.Vector2[], height: number, bevel?: number): THREE.BufferGeometry;
export declare function generatePlanarGraph(bounds: {
    minX: number;
    minZ: number;
    maxX: number;
    maxZ: number;
}, options?: {
    cols?: number;
    rows?: number;
    jitter?: number;
    loopProbability?: number;
    filletRadius?: number;
    seed?: number;
}): PlanarGraphResult;
export declare function createIntersectionFillets(graph: PlanarGraphResult, width: number, filletRadius?: number, segments?: number): IntersectionFilletMesh[];
export declare function solveSocketAttachment(hostSockets: TransformSocket[], partSockets: TransformSocket[], partLocalBounds: THREE.Box3, occupiedWorldBounds: THREE.Box3[]): SocketPlacementResult | null;
//# sourceMappingURL=index.d.ts.map