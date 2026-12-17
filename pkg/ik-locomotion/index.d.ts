import * as THREE from 'three';
import type { Disposable, HeightQueryFn } from '../contracts/index.js';
export interface LimbChainSpec {
    id: string;
    upperBone: THREE.Bone;
    lowerBone: THREE.Bone;
    endBone: THREE.Bone;
    poleLocalOffset?: THREE.Vector3;
    restFootLocalOffset: THREE.Vector3;
    phaseGroup: number;
    stepLength?: number;
    stepHeight?: number;
    stepTriggerDistance?: number;
}
export interface GaitControllerOptions {
    stepDuration?: number;
    stridePredictScale?: number;
    pelvisBobAmplitude?: number;
    pelvisBankFactor?: number;
    torsoLeanFactor?: number;
    torsoAimSpeed?: number;
}
interface LimbRuntime {
    spec: LimbChainSpec;
    upperLen: number;
    lowerLen: number;
    plantedWorldPos: THREE.Vector3;
    plantedWorldNormal: THREE.Vector3;
    swingStartPos: THREE.Vector3;
    swingTargetPos: THREE.Vector3;
    swingTargetNormal: THREE.Vector3;
    swingProgress: number;
    isSwinging: boolean;
    currentFootPos: THREE.Vector3;
}
export declare class MultiLimbGaitController implements Disposable {
    readonly limbs: LimbRuntime[];
    private readonly rootObject;
    private readonly pelvisBone?;
    private readonly spineBone?;
    private readonly stepDuration;
    private readonly stridePredictScale;
    private readonly pelvisBobAmplitude;
    private readonly pelvisBankFactor;
    private readonly torsoLeanFactor;
    private readonly torsoAimSpeed;
    private readonly restPelvisY;
    private readonly restPelvisQuat;
    private readonly restSpineQuat;
    private activePhaseGroup;
    constructor(rootObject: THREE.Object3D, limbSpecs: LimbChainSpec[], options?: GaitControllerOptions & {
        pelvisBone?: THREE.Bone;
        spineBone?: THREE.Bone;
    });
    private solveTwoBoneIK;
    private aimBoneToward;
    update(dt: number, rootVelocity: THREE.Vector3, heightQuery?: HeightQueryFn, aimWorldDirection?: THREE.Vector3): void;
    dispose(): void;
}
export {};
//# sourceMappingURL=index.d.ts.map