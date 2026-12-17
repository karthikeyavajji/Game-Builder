import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';
export interface CrowdAgent {
    id: number;
    position: THREE.Vector3;
    velocity: THREE.Vector3;
    preferredVelocity: THREE.Vector3;
    radius: number;
    maxSpeed: number;
    maxAccel: number;
    groupId: number;
    active: boolean;
}
export interface StaticSegmentObstacle {
    ax: number;
    az: number;
    bx: number;
    bz: number;
}
export interface CrowdSolverOptions {
    maxAgents?: number;
    cellSize?: number;
    timeHorizon?: number;
    obstacleHorizon?: number;
    separationWeight?: number;
    cohesionWeight?: number;
    alignmentWeight?: number;
    is3D?: boolean;
}
export interface FlowFieldOptions {
    minX: number;
    minZ: number;
    cellSize: number;
    cols: number;
    rows: number;
}
export declare class GridFlowField {
    readonly minX: number;
    readonly minZ: number;
    readonly cellSize: number;
    readonly cols: number;
    readonly rows: number;
    private readonly blocked;
    private readonly cost;
    private readonly dirX;
    private readonly dirZ;
    private readonly queue;
    constructor(options: FlowFieldOptions);
    setBlockedCell(col: number, row: number, isBlocked: boolean): void;
    setBlockedWorldRect(minX: number, minZ: number, maxX: number, maxZ: number, isBlocked: boolean): void;
    buildTowardWorldGoal(goalX: number, goalZ: number): void;
    sampleDirection(worldX: number, worldZ: number, out: THREE.Vector3): THREE.Vector3;
}
export declare class CrowdAvoidanceSolver implements Disposable {
    readonly agents: CrowdAgent[];
    readonly obstacles: StaticSegmentObstacle[];
    private readonly cellSize;
    private readonly timeHorizon;
    private readonly obstacleHorizon;
    private readonly separationWeight;
    private readonly cohesionWeight;
    private readonly alignmentWeight;
    private readonly is3D;
    private readonly hashBuckets;
    private readonly neighborScratch;
    private readonly newVelocities;
    private readonly maxAgents;
    constructor(options?: CrowdSolverOptions);
    addAgent(position: THREE.Vector3, options?: Partial<Omit<CrowdAgent, 'id' | 'position'>>): CrowdAgent;
    addObstacleSegment(ax: number, az: number, bx: number, bz: number): void;
    private cellHash;
    private rebuildSpatialHash;
    private gatherNeighbors;
    step(dt: number, flowField?: GridFlowField): void;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map