import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';
export declare const MAX_SCORCH_SPHERES = 16;
export interface TriplanarDetailOptions {
    scale?: number;
    strength?: number;
    roughnessVariation?: number;
}
export interface SlopeAccumulationOptions {
    color?: THREE.ColorRepresentation;
    minSlopeY?: number;
    maxSlopeY?: number;
    minAltitude?: number;
    blendStrength?: number;
}
export interface DynamicWetnessOptions {
    wetness?: number;
    puddleThreshold?: number;
    rainIntensity?: number;
    darkenFactor?: number;
}
export interface ImpactScorchOptions {
    scorchColor?: THREE.ColorRepresentation;
    roughnessBoost?: number;
}
export interface SurfaceDetailOptions {
    triplanar?: TriplanarDetailOptions;
    slope?: SlopeAccumulationOptions;
    wetness?: DynamicWetnessOptions;
    scorch?: ImpactScorchOptions;
}
export interface SurfaceDetailHandle extends Disposable {
    setWetness(wetness: number, rainIntensity?: number): void;
    addScorchSphere(index: number, worldCenter: THREE.Vector3, radius: number): void;
    clearScorchSpheres(): void;
    update(time: number): void;
}
export declare function patchSurfaceDetail(material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial, options?: SurfaceDetailOptions): SurfaceDetailHandle;
//# sourceMappingURL=index.d.ts.map