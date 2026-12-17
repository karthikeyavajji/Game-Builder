import * as THREE from 'three';
import type { Disposable, HeightQueryFn } from '../contracts/index.js';
export interface AtmosphericFogOptions {
    fogColor?: THREE.ColorRepresentation;
    sunColor?: THREE.ColorRepresentation;
    sunDirection?: THREE.Vector3;
    density?: number;
    heightFalloff?: number;
    baseHeight?: number;
    scatterPower?: number;
}
export interface SkyDomeOptions {
    radius?: number;
    sunDirection?: THREE.Vector3;
    zenithColor?: THREE.ColorRepresentation;
    horizonColor?: THREE.ColorRepresentation;
    sunColor?: THREE.ColorRepresentation;
    cloudCoverage?: number;
    cloudDensity?: number;
    stormDarkness?: number;
    lightningFlash?: number;
}
export interface PrecipitationOptions {
    count?: number;
    volumeSize?: THREE.Vector3;
    fallVelocity?: THREE.Vector3;
    particleSize?: THREE.Vector2;
    color?: THREE.ColorRepresentation;
    opacity?: number;
}
export interface AtmosphericFogHandle extends Disposable {
    update(sunDirection: THREE.Vector3, density?: number): void;
}
export declare function patchAtmosphericFog(material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial, options?: AtmosphericFogOptions): AtmosphericFogHandle;
export interface SkyDomeHandle extends Disposable {
    mesh: THREE.Mesh;
    material: THREE.ShaderMaterial;
    update(time: number, sunDirection?: THREE.Vector3, stormDarkness?: number, lightningFlash?: number): void;
}
export declare function createAtmosphericSkyDome(options?: SkyDomeOptions): SkyDomeHandle;
export declare class PrecipitationSystem implements Disposable {
    readonly mesh: THREE.InstancedMesh;
    readonly count: number;
    private readonly volumeSize;
    private readonly fallVelocity;
    private readonly offsets;
    private readonly speeds;
    private readonly dummyPos;
    private readonly dummyQuat;
    private readonly dummyScale;
    private readonly dummyMat;
    private readonly upVec;
    private readonly velDir;
    constructor(options?: PrecipitationOptions);
    setFallVelocity(velocity: THREE.Vector3): void;
    update(dt: number, cameraPosition: THREE.Vector3, heightQuery?: HeightQueryFn, onGroundHit?: (worldX: number, worldY: number, worldZ: number) => void): void;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map