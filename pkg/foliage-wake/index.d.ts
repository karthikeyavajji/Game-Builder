import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';
export declare const MAX_FOLIAGE_WAKE_ENTITIES = 32;
export interface FoliageWakeOptions {
    maxHeight?: number;
    windStrength?: number;
    windFrequency?: number;
    windDirection?: THREE.Vector2;
    bendStrength?: number;
    springRecovery?: number;
}
export declare class FoliageWakeController implements Disposable {
    private readonly entityPositions;
    private readonly entityVelocities;
    private readonly uniforms;
    private readonly activeFlags;
    private readonly springOffsets;
    private readonly springRecovery;
    constructor(options?: FoliageWakeOptions);
    patchMaterial(material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial): void;
    setEntity(index: number, worldPosition: THREE.Vector3, radius: number, velocity?: THREE.Vector3): void;
    clearEntity(index: number): void;
    update(dt: number, windStrength?: number): void;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map