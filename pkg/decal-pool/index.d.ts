import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';
export interface DecalPoolOptions {
    maxDecals?: number;
    normalBias?: number;
    polygonOffsetFactor?: number;
    polygonOffsetUnits?: number;
    defaultLifetime?: number;
    fadeDuration?: number;
}
export interface DecalProjectOptions {
    roll?: number;
    lifetime?: number;
    opacity?: number;
    material?: THREE.Material;
    color?: THREE.ColorRepresentation;
    map?: THREE.Texture | null;
}
export declare class DecalPool implements Disposable {
    private readonly maxDecals;
    private readonly normalBias;
    private readonly polygonOffsetFactor;
    private readonly polygonOffsetUnits;
    private readonly defaultLifetime;
    private readonly fadeDuration;
    private readonly sharedBaseMaterial;
    private readonly slots;
    private writeIndex;
    constructor(options?: DecalPoolOptions);
    get activeCount(): number;
    project(targetMesh: THREE.Mesh, worldPosition: THREE.Vector3, worldNormal: THREE.Vector3, size: THREE.Vector3, options?: DecalProjectOptions): THREE.Mesh | null;
    private createFallbackQuad;
    update(dt: number): void;
    private disposeSlot;
    clear(): void;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map