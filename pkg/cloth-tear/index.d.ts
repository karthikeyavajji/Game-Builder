import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';
export interface ClothGridOptions {
    width: number;
    height: number;
    segmentsX: number;
    segmentsY: number;
    mass?: number;
    stretchCompliance?: number;
    bendCompliance?: number;
    tearRatio?: number;
    gravity?: number;
    damping?: number;
    substeps?: number;
    pinTopEdge?: boolean;
    origin?: THREE.Vector3;
}
export interface ClothColliderSphere {
    center: THREE.Vector3;
    radius: number;
}
export declare class TearableClothSolver implements Disposable {
    readonly geometry: THREE.BufferGeometry;
    private readonly positions;
    private readonly prevPositions;
    private readonly velocities;
    private readonly uvs;
    private readonly invMasses;
    private readonly indices;
    private vertexCount;
    private readonly maxVertices;
    private triCount;
    private readonly constraints;
    private readonly vertexConstraints;
    private readonly pinnedAnchors;
    private readonly tearRatio;
    private readonly gravity;
    private readonly damping;
    private readonly substeps;
    private readonly posAttr;
    private readonly normAttr;
    private readonly indexAttr;
    private tearCount;
    constructor(options: ClothGridOptions);
    get activeTearCount(): number;
    get activeVertexCount(): number;
    pinVertex(vertexIndex: number, target?: THREE.Object3D | THREE.Vector3): void;
    private splitVertexAlongConstraint;
    update(dt: number, windField?: THREE.Vector3, colliders?: ClothColliderSphere[], time?: number): void;
    private recomputeNormals;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map