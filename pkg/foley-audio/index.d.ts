import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';
export interface FoleyAudioOptions {
    masterVolume?: number;
    speedOfSound?: number;
    maxVoicePool?: number;
    defaultBaseCutoffHz?: number;
}
export interface SpatialSourceOptions {
    position: THREE.Vector3;
    velocity?: THREE.Vector3;
    occlusion?: number;
    refDistance?: number;
    maxDistance?: number;
}
export declare function computeDopplerPitch(listenerPos: THREE.Vector3, listenerVel: THREE.Vector3, sourcePos: THREE.Vector3, sourceVel: THREE.Vector3, speedOfSound?: number): number;
export declare class FoleyAudioEngine implements Disposable {
    private ctx;
    private masterGain;
    private noiseBuffer;
    private windFilter;
    private windGain;
    private windSource;
    private readonly continuousVoices;
    private readonly speedOfSound;
    private readonly defaultBaseCutoffHz;
    private readonly listenerPos;
    private readonly listenerVel;
    private masterVolume;
    constructor(options?: FoleyAudioOptions);
    get isAudioAvailable(): boolean;
    resume(): boolean;
    private createWhiteNoiseBuffer;
    setMasterVolume(volume: number): void;
    updateListener(position: THREE.Vector3, forward: THREE.Vector3, up: THREE.Vector3, velocity?: THREE.Vector3): void;
    private configurePanner;
    playImpact(worldPos: THREE.Vector3, impactSpeed: number, hardness?: number, occlusion?: number): void;
    updateFrictionScrape(id: string, worldPos: THREE.Vector3, slipSpeed: number, hardness?: number, occlusion?: number): void;
    updateEngineHarmonics(id: string, worldPos: THREE.Vector3, velocity: THREE.Vector3, rpmNorm: number, throttleLoad: number, baseHz?: number, occlusion?: number): void;
    updateWind(speed: number, altitude?: number): void;
    stopVoice(id: string): void;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map