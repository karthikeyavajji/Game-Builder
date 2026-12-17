import * as THREE from 'three';
import type { RaycastQueryFn } from '../contracts/index.js';
export interface ObserverSpec {
    position: THREE.Vector3;
    forward: THREE.Vector3;
    fovRad: number;
    maxRange: number;
    eyeHeightOffset?: number;
}
export interface TargetSpec {
    position: THREE.Vector3;
    sampleOffsets?: THREE.Vector3[];
    lightExposure?: number;
    stealthFactor?: number;
}
export interface SightEvaluationResult {
    visible: boolean;
    visibilityRatio: number;
    distance: number;
    inCone: boolean;
    detectionScore: number;
}
export interface CoverCandidateEvaluation {
    position: THREE.Vector3;
    coverScore: number;
    occludedThreatCount: number;
    flankSafety: number;
    lightConcealment: number;
}
export declare function evaluateSight(observer: ObserverSpec, target: TargetSpec, raycastFn?: RaycastQueryFn): SightEvaluationResult;
export declare function evaluateCoverPoints(candidates: THREE.Vector3[], threatPositions: THREE.Vector3[], raycastFn: RaycastQueryFn, options?: {
    crouchHeight?: number;
    lightSampler?: (pos: THREE.Vector3) => number;
    preferredPosition?: THREE.Vector3;
    preferredRange?: number;
}): CoverCandidateEvaluation[];
//# sourceMappingURL=index.d.ts.map