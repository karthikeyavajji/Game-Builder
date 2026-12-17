import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';
export interface SplineEdgeSpec {
    id: string;
    fromNodeId: string;
    toNodeId: string;
    controlPoints: THREE.Vector3[];
    bankAngles?: number[];
    speedLimit?: number;
    arcSamples?: number;
}
export interface SplinePose {
    position: THREE.Vector3;
    tangent: THREE.Vector3;
    normal: THREE.Vector3;
    quaternion: THREE.Quaternion;
    bankAngle: number;
    edgeId: string;
    distanceAlongEdge: number;
}
export interface TransitFollower {
    id: string;
    edgeId: string;
    distance: number;
    speed: number;
    length: number;
}
export interface ArticulatedUnitPose {
    unitIndex: number;
    pose: SplinePose;
}
export declare class SplineTransitNetwork implements Disposable {
    private readonly edges;
    private readonly outgoing;
    private readonly switches;
    private readonly followers;
    addEdge(spec: SplineEdgeSpec): void;
    setSwitch(nodeId: string, edgeId: string): boolean;
    getEdgeLength(edgeId: string): number;
    getNextEdge(currentEdgeId: string): string | null;
    sampleEdgeAtDistance(edgeId: string, distance: number, outPose?: SplinePose): SplinePose | null;
    registerFollower(follower: TransitFollower): void;
    advanceFollower(id: string, dt: number): SplinePose | null;
    sampleArticulatedChain(leadEdgeId: string, leadDistance: number, unitOffsets: number[], edgeHistory?: string[]): ArticulatedUnitPose[];
    queryAheadFollower(followerId: string, maxLookahead: number): {
        follower: TransitFollower;
        gap: number;
    } | null;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map