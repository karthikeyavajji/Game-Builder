import * as THREE from 'three';
import type { Disposable, HeightQueryFn } from '../contracts/index.js';
export interface RagdollNode {
    index: number;
    bone: THREE.Bone;
    parentIndex: number;
    childIndices: number[];
    position: THREE.Vector3;
    prevPosition: THREE.Vector3;
    velocity: THREE.Vector3;
    invMass: number;
    radius: number;
    restLength: number;
    restLocalDirection: THREE.Vector3;
    restLocalQuaternion: THREE.Quaternion;
    swingLimitRad: number;
}
export interface RagdollOptions {
    gravity?: number;
    damping?: number;
    substeps?: number;
    constraintIterations?: number;
    defaultSwingLimitRad?: number;
    defaultCompliance?: number;
    sleepVelocityThreshold?: number;
    sleepDelay?: number;
    groundRestitution?: number;
    groundFriction?: number;
}
export declare class RagdollSolver implements Disposable {
    readonly nodes: RagdollNode[];
    private readonly rootObject;
    private readonly gravity;
    private readonly damping;
    private readonly substeps;
    private readonly constraintIterations;
    private readonly defaultCompliance;
    private readonly sleepVelocityThreshold;
    private readonly sleepDelay;
    private readonly groundRestitution;
    private readonly groundFriction;
    private active;
    private sleeping;
    private sleepTimer;
    private blendWeight;
    private readonly hitBlendWeights;
    private readonly hitSpringTargets;
    constructor(rootOrSkinned: THREE.Object3D | THREE.SkinnedMesh, options?: RagdollOptions);
    private extractBoneChain;
    get isActive(): boolean;
    get isSleeping(): boolean;
    setBlendWeight(weight: number): void;
    capturePose(dt?: number): void;
    activateFullRagdoll(initialImpulse?: THREE.Vector3): void;
    triggerHitReaction(boneOrIndex: THREE.Bone | number, impulse: THREE.Vector3, chainDepth?: number): void;
    update(dt: number, heightQuery?: HeightQueryFn): void;
    syncToBones(): void;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map