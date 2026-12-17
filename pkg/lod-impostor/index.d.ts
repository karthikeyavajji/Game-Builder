import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';
export interface ImpostorBakeOptions {
    angles?: number;
    cellSize?: number;
    bakeNormals?: boolean;
    renderer?: THREE.WebGLRenderer;
}
export interface ImpostorBillboardOptions extends Partial<THREE.MeshStandardMaterialParameters> {
    billboardMode?: 'cross-card' | 'camera-facing';
}
export interface ImpostorAtlasResult extends Disposable {
    texture: THREE.Texture;
    normalTexture: THREE.Texture | null;
    angles: number;
    boundsSize: THREE.Vector3;
    boundsCenter: THREE.Vector3;
    createBillboardMesh(options?: ImpostorBillboardOptions): THREE.Mesh;
    updateImpostorView(billboardMesh: THREE.Mesh, cameraPosition: THREE.Vector3): number;
}
export interface LODClusterOptions {
    mediumDistance?: number;
    impostorDistance?: number;
    cullDistance?: number;
}
export declare function computeImpostorCellIndex(impostorWorldPos: THREE.Vector3, cameraPosition: THREE.Vector3, angles: number, impostorWorldQuat?: THREE.Quaternion): number;
export declare function bakeImpostorAtlas(sourceObject: THREE.Object3D, options?: ImpostorBakeOptions): ImpostorAtlasResult;
export declare class ImpostorLODManager implements Disposable {
    private readonly atlases;
    private readonly lodGroups;
    private readonly billboardEntries;
    private readonly instancedBatches;
    private readonly camPosTmp;
    createLOD(highDetail: THREE.Object3D, options?: LODClusterOptions & ImpostorBakeOptions & {
        billboardMode?: 'cross-card' | 'camera-facing';
    }): THREE.LOD;
    createInstancedImpostorCluster(sourceObject: THREE.Object3D, transforms: THREE.Matrix4[], options?: ImpostorBakeOptions): THREE.InstancedMesh;
    update(camera: THREE.Camera): void;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map