import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';
export interface ViewportProjectionResult {
    x: number;
    y: number;
    clampedX: number;
    clampedY: number;
    ndcX: number;
    ndcY: number;
    ndcZ: number;
    isBehindCamera: boolean;
    isOffScreen: boolean;
    edgeAngleRad: number;
    distanceToCamera: number;
}
export declare function projectWorldToViewport(worldPos: THREE.Vector3, camera: THREE.Camera, viewportWidth: number, viewportHeight: number, clampMargin?: number, out?: ViewportProjectionResult): ViewportProjectionResult;
export declare class ScreenMarkerSpring {
    x: number;
    y: number;
    vx: number;
    vy: number;
    frequency: number;
    dampingRatio: number;
    constructor(initialX?: number, initialY?: number, frequency?: number, dampingRatio?: number);
    snap(x: number, y: number): void;
    step(targetX: number, targetY: number, dt: number): void;
}
export interface ReplaySnapshot<T> {
    time: number;
    state: T;
}
export type SnapshotInterpolator<T> = (a: T, b: T, alpha: number, out: T) => T;
export declare class StateReplayBuffer<T> implements Disposable {
    readonly capacity: number;
    private readonly ring;
    private head;
    private count;
    constructor(capacity?: number);
    get length(): number;
    get earliestTime(): number;
    get latestTime(): number;
    record(time: number, state: T, cloneFn?: (src: T, dst?: T) => T): void;
    sampleAtTime(time: number, out: T, interpolator?: SnapshotInterpolator<T>): T | null;
    clear(): void;
    dispose(): void;
    private at;
}
//# sourceMappingURL=index.d.ts.map