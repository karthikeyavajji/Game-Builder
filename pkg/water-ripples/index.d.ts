import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';
export interface WaterRippleOptions {
    resolution?: number;
    worldSize?: number;
    origin?: THREE.Vector2;
    waveSpeed?: number;
    damping?: number;
    useGPU?: boolean;
}
export interface WaterSurfaceMaterialOptions {
    shallowColor?: THREE.ColorRepresentation;
    deepColor?: THREE.ColorRepresentation;
    foamColor?: THREE.ColorRepresentation;
    skyColor?: THREE.ColorRepresentation;
    sunDirection?: THREE.Vector3;
    swellAmplitude?: number;
    swellFrequency?: number;
    rippleStrength?: number;
    foamDepthThreshold?: number;
    simulator?: WaterRippleSimulator;
    sceneDepthTexture?: THREE.Texture | null;
    cameraNear?: number;
    cameraFar?: number;
}
export declare function sampleCausticPattern(x: number, z: number, time: number): number;
export declare class WaterRippleSimulator implements Disposable {
    readonly resolution: number;
    readonly worldSize: number;
    readonly origin: THREE.Vector2;
    private readonly waveSpeed;
    private readonly damping;
    private currGrid;
    private prevGrid;
    private nextGrid;
    private readonly cpuHeightData;
    readonly heightTexture: THREE.DataTexture;
    private rtA;
    private rtB;
    private simScene;
    private simCamera;
    private simMaterial;
    private simQuad;
    private pingPongIndex;
    private readonly impulseQueue;
    constructor(options?: WaterRippleOptions);
    private initGPUResources;
    addImpulse(worldX: number, worldZ: number, radius?: number, strength?: number): void;
    step(dt: number): void;
    renderGPU(renderer: THREE.WebGLRenderer): THREE.Texture;
    getActiveTexture(): THREE.Texture;
    sampleHeight(worldX: number, worldZ: number): number;
    dispose(): void;
}
export interface InteractiveWaterHandle extends Disposable {
    material: THREE.MeshStandardMaterial;
    update(time: number, rippleTexture?: THREE.Texture): void;
}
export declare function createInteractiveWaterMaterial(options?: WaterSurfaceMaterialOptions): InteractiveWaterHandle;
//# sourceMappingURL=index.d.ts.map