import * as THREE from 'three';
import type { Disposable, GroundedSurfaceSnapshot } from '../contracts/index.js';
export interface PlatformFrameDelta {
    deltaPosition: THREE.Vector3;
    deltaQuaternion: THREE.Quaternion;
    deltaYaw: number;
    surfaceVelocity: THREE.Vector3;
    angularVelocityY: number;
    hasSurfaceChanged: boolean;
}
export declare class PlatformRiderTracker implements Disposable {
    private activeSurfaceId;
    private readonly prevWorldMatrix;
    private readonly currWorldMatrix;
    private readonly lastSurfaceVelocity;
    private hasPreviousSample;
    private readonly reusableDelta;
    get currentSurfaceId(): string | null;
    get inheritedVelocity(): THREE.Vector3;
    reset(): void;
    trackObject(surface: THREE.Object3D | null, surfaceId: string | null, riderWorldPosition: THREE.Vector3, dt: number): PlatformFrameDelta;
    trackSnapshot(snapshot: GroundedSurfaceSnapshot | null, riderWorldPosition: THREE.Vector3, dt: number): PlatformFrameDelta;
    private computeFromMatrices;
    detach(outVelocity: THREE.Vector3, baseVelocity?: THREE.Vector3, momentumRetention?: number): THREE.Vector3;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map