import * as THREE from 'three';
import type { Disposable, RaycastQueryFn } from '../contracts/index.js';
export type CameraRigMode = 'orbit' | 'first-person' | 'shoulder-aim' | 'top-down' | 'vehicle-follow';
export interface CameraModeProfile {
    distance: number;
    shoulderOffsetX: number;
    heightOffset: number;
    fov: number;
    pitchMin: number;
    pitchMax: number;
    lookAheadScale: number;
}
export interface CameraRigOptions {
    initialMode?: CameraRigMode;
    baseFov?: number;
    maxFovBoost?: number;
    fovSpeedReference?: number;
    collisionMargin?: number;
    pushInSpeed?: number;
    zoomOutSpeed?: number;
    dampingLambda?: number;
    traumaDecay?: number;
    maxShakeOffset?: number;
    maxShakeAngleRad?: number;
}
export declare class CinemaCameraRig implements Disposable {
    readonly camera: THREE.PerspectiveCamera;
    private mode;
    private yaw;
    private pitch;
    private currentDistance;
    private currentShoulderX;
    private currentHeightOffset;
    private currentFov;
    private readonly currentPivot;
    private readonly currentPosition;
    private trauma;
    private shakeClock;
    private readonly shakeBiasDir;
    private readonly maxFovBoost;
    private readonly fovSpeedReference;
    private readonly collisionMargin;
    private readonly pushInSpeed;
    private readonly zoomOutSpeed;
    private readonly dampingLambda;
    private readonly traumaDecay;
    private readonly maxShakeOffset;
    private readonly maxShakeAngleRad;
    private readonly profiles;
    constructor(camera: THREE.PerspectiveCamera, options?: CameraRigOptions);
    get currentMode(): CameraRigMode;
    setMode(mode: CameraRigMode): void;
    setProfile(mode: CameraRigMode, overrides: Partial<CameraModeProfile>): void;
    addInput(deltaYaw: number, deltaPitch: number): void;
    setAngles(yaw: number, pitch: number): void;
    addTrauma(amount: number, directionalBias?: THREE.Vector3): void;
    update(targetPosition: THREE.Vector3, targetVelocity: THREE.Vector3 | null, dt: number, raycastFn?: RaycastQueryFn): void;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map