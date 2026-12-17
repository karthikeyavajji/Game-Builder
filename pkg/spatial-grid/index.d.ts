import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';
export interface SpatialEntry3D<T> {
    id: number;
    item: T;
    x: number;
    y: number;
    z: number;
    radius: number;
    minCx: number;
    minCy: number;
    minCz: number;
    maxCx: number;
    maxCy: number;
    maxCz: number;
}
export interface SpatialEntry2D<T> {
    id: number;
    item: T;
    x: number;
    z: number;
    radius: number;
    minCx: number;
    minCz: number;
    maxCx: number;
    maxCz: number;
}
export interface DDACellVisit3D {
    cx: number;
    cy: number;
    cz: number;
    tEnter: number;
    tExit: number;
}
export interface DDACellVisit2D {
    cx: number;
    cz: number;
    tEnter: number;
    tExit: number;
}
export interface SeededRng {
    next(): number;
    range(min: number, max: number): number;
    int(minInclusive: number, maxInclusive: number): number;
    sign(): number;
}
export declare function createSeededRng(seed: number): SeededRng;
export interface FixedStepOptions {
    fixedDt?: number;
    maxSubsteps?: number;
    maxFrameDt?: number;
}
export declare class FixedStepAccumulator implements Disposable {
    fixedDt: number;
    maxSubsteps: number;
    maxFrameDt: number;
    private accumulator;
    private totalTime;
    private stepCount;
    constructor(options?: FixedStepOptions);
    get elapsed(): number;
    get stepsExecuted(): number;
    get alpha(): number;
    step(dt: number, callback: (fixedDt: number, stepIndex: number) => void): number;
    reset(): void;
    dispose(): void;
}
export declare class SpatialHashGrid3D<T> implements Disposable {
    readonly cellSize: number;
    private readonly invCellSize;
    private readonly cells;
    private readonly entries;
    private readonly seenStamp;
    private nextId;
    private queryStamp;
    private readonly scratchVisit;
    constructor(cellSize?: number);
    get size(): number;
    insert(item: T, x: number, y: number, z: number, radius?: number): number;
    update(id: number, x: number, y: number, z: number, radius?: number): boolean;
    remove(id: number): boolean;
    queryRadius(center: THREE.Vector3, radius: number, out?: T[]): T[];
    queryBox(bounds: THREE.Box3, out?: T[]): T[];
    getCellItems(cx: number, cy: number, cz: number, out?: T[]): T[];
    traverseRayDDA(origin: THREE.Vector3, direction: THREE.Vector3, maxDistance: number, visitor: (cell: DDACellVisit3D, itemsInCell: readonly number[]) => boolean | void): void;
    getEntryById(id: number): SpatialEntry3D<T> | undefined;
    clear(): void;
    dispose(): void;
    private addEntryToCells;
    private removeEntryFromCells;
}
export declare class SpatialHashGrid2D<T> implements Disposable {
    readonly cellSize: number;
    private readonly invCellSize;
    private readonly cells;
    private readonly entries;
    private readonly seenStamp;
    private nextId;
    private queryStamp;
    private readonly scratchVisit;
    constructor(cellSize?: number);
    get size(): number;
    insert(item: T, x: number, z: number, radius?: number): number;
    update(id: number, x: number, z: number, radius?: number): boolean;
    remove(id: number): boolean;
    queryRadius(x: number, z: number, radius: number, out?: T[]): T[];
    queryBox(minX: number, minZ: number, maxX: number, maxZ: number, out?: T[]): T[];
    traverseRayDDA(originX: number, originZ: number, dirX: number, dirZ: number, maxDistance: number, visitor: (cell: DDACellVisit2D, itemsInCell: readonly number[]) => boolean | void): void;
    getEntryById(id: number): SpatialEntry2D<T> | undefined;
    clear(): void;
    dispose(): void;
    private addEntryToCells;
    private removeEntryFromCells;
}
//# sourceMappingURL=index.d.ts.map