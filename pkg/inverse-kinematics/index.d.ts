import * as THREE from 'three';
export interface IKJointConstraint {
    maxSwingRad?: number;
    hingeAxisLocal?: THREE.Vector3;
    minAngleRad?: number;
    maxAngleRad?: number;
}
export interface IKSolverResult {
    reached: boolean;
    finalError: number;
    iterationsUsed: number;
}
export declare function solveFABRIKChain(bones: THREE.Object3D[], targetWorld: THREE.Vector3, poleVectorWorld?: THREE.Vector3, iterations?: number, tolerance?: number): IKSolverResult;
export declare function solveCCDIKChain(bones: THREE.Object3D[], targetWorld: THREE.Vector3, constraints?: Array<IKJointConstraint | undefined>, iterations?: number, tolerance?: number): IKSolverResult;
export declare function applyMultiBoneAimTwist(spineBones: THREE.Object3D[], targetWorld: THREE.Vector3, weights: number[], maxAngleRad?: number, aimAxisLocal?: THREE.Vector3): void;
//# sourceMappingURL=index.d.ts.map