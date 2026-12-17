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

const _projVec = new THREE.Vector3();
const _camForward = new THREE.Vector3();
const _toTarget = new THREE.Vector3();
const _camWorldPos = new THREE.Vector3();

export function projectWorldToViewport(
  worldPos: THREE.Vector3,
  camera: THREE.Camera,
  viewportWidth: number,
  viewportHeight: number,
  clampMargin = 24,
  out: ViewportProjectionResult = {
    x: 0,
    y: 0,
    clampedX: 0,
    clampedY: 0,
    ndcX: 0,
    ndcY: 0,
    ndcZ: 0,
    isBehindCamera: false,
    isOffScreen: false,
    edgeAngleRad: 0,
    distanceToCamera: 0,
  }
): ViewportProjectionResult {
  camera.updateMatrixWorld();
  camera.getWorldPosition(_camWorldPos);
  camera.getWorldDirection(_camForward);

  _toTarget.subVectors(worldPos, _camWorldPos);
  out.distanceToCamera = _toTarget.length();
  const isBehind = _toTarget.dot(_camForward) < 0;

  _projVec.copy(worldPos).project(camera);

  // Flip projected XY when behind camera so edge indicator points toward target direction
  let ndcX = _projVec.x;
  let ndcY = _projVec.y;
  if (isBehind || _projVec.z > 1) {
    ndcX = -ndcX;
    ndcY = -ndcY;
  }

  const halfW = viewportWidth * 0.5;
  const halfH = viewportHeight * 0.5;
  const sx = (ndcX * 0.5 + 0.5) * viewportWidth;
  const sy = (-ndcY * 0.5 + 0.5) * viewportHeight;

  const minX = clampMargin;
  const maxX = Math.max(clampMargin, viewportWidth - clampMargin);
  const minY = clampMargin;
  const maxY = Math.max(clampMargin, viewportHeight - clampMargin);

  const isOffScreen = isBehind || sx < minX || sx > maxX || sy < minY || sy > maxY;

  let clampedX = sx;
  let clampedY = sy;

  const dx = sx - halfW;
  const dy = sy - halfH;
  const angle = Math.atan2(dy, dx);

  if (isOffScreen) {
    const boundX = Math.max(1, halfW - clampMargin);
    const boundY = Math.max(1, halfH - clampMargin);
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const tx = Math.abs(cosA) > 1e-6 ? boundX / Math.abs(cosA) : Infinity;
    const ty = Math.abs(sinA) > 1e-6 ? boundY / Math.abs(sinA) : Infinity;
    const scale = Math.min(tx, ty);
    clampedX = halfW + cosA * scale;
    clampedY = halfH + sinA * scale;
  }

  out.x = sx;
  out.y = sy;
  out.clampedX = clampedX;
  out.clampedY = clampedY;
  out.ndcX = ndcX;
  out.ndcY = ndcY;
  out.ndcZ = _projVec.z;
  out.isBehindCamera = isBehind;
  out.isOffScreen = isOffScreen;
  out.edgeAngleRad = angle;

  return out;
}

export class ScreenMarkerSpring {
  public x = 0;
  public y = 0;
  public vx = 0;
  public vy = 0;
  public frequency: number;
  public dampingRatio: number;

  constructor(initialX = 0, initialY = 0, frequency = 14, dampingRatio = 1.0) {
    this.x = initialX;
    this.y = initialY;
    this.frequency = Math.max(0.5, frequency);
    this.dampingRatio = Math.max(0.1, dampingRatio);
  }

  public snap(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
  }

  public step(targetX: number, targetY: number, dt: number): void {
    if (dt <= 0) return;
    const h = Math.min(0.05, dt);
    const omega = this.frequency;
    const zeta = this.dampingRatio;

    // Semi-implicit critically damped 2D spring
    const ax = omega * omega * (targetX - this.x) - 2 * zeta * omega * this.vx;
    const ay = omega * omega * (targetY - this.y) - 2 * zeta * omega * this.vy;
    this.vx += ax * h;
    this.vy += ay * h;
    this.x += this.vx * h;
    this.y += this.vy * h;
  }
}

export interface ReplaySnapshot<T> {
  time: number;
  state: T;
}

export type SnapshotInterpolator<T> = (a: T, b: T, alpha: number, out: T) => T;

export class StateReplayBuffer<T> implements Disposable {
  public readonly capacity: number;
  private readonly ring: Array<ReplaySnapshot<T> | undefined>;
  private head = 0; // index of oldest element
  private count = 0;

  constructor(capacity = 600) {
    this.capacity = Math.max(2, Math.floor(capacity));
    this.ring = new Array<ReplaySnapshot<T> | undefined>(this.capacity);
  }

  public get length(): number {
    return this.count;
  }

  public get earliestTime(): number {
    if (this.count === 0) return 0;
    return this.ring[this.head]!.time;
  }

  public get latestTime(): number {
    if (this.count === 0) return 0;
    const tail = (this.head + this.count - 1) % this.capacity;
    return this.ring[tail]!.time;
  }

  public record(time: number, state: T, cloneFn?: (src: T, dst?: T) => T): void {
    let writeIdx: number;
    if (this.count < this.capacity) {
      writeIdx = (this.head + this.count) % this.capacity;
      this.count++;
    } else {
      writeIdx = this.head;
      this.head = (this.head + 1) % this.capacity;
    }

    const existing = this.ring[writeIdx];
    if (existing) {
      existing.time = time;
      existing.state = cloneFn ? cloneFn(state, existing.state) : state;
    } else {
      this.ring[writeIdx] = {
        time,
        state: cloneFn ? cloneFn(state) : state,
      };
    }
  }

  public sampleAtTime(
    time: number,
    out: T,
    interpolator?: SnapshotInterpolator<T>
  ): T | null {
    if (this.count === 0) return null;

    const first = this.at(0);
    if (this.count === 1 || time <= first.time) {
      return interpolator ? interpolator(first.state, first.state, 0, out) : first.state;
    }

    const last = this.at(this.count - 1);
    if (time >= last.time) {
      return interpolator ? interpolator(last.state, last.state, 1, out) : last.state;
    }

    // Binary search for interval [lo, lo + 1] bracketing time
    let lo = 0;
    let hi = this.count - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1;
      if (this.at(mid).time <= time) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    const a = this.at(lo);
    const b = this.at(lo + 1);
    const span = b.time - a.time;
    const alpha = span > 1e-8 ? THREE.MathUtils.clamp((time - a.time) / span, 0, 1) : 0;

    if (interpolator) {
      return interpolator(a.state, b.state, alpha, out);
    }
    return alpha < 0.5 ? a.state : b.state;
  }

  public clear(): void {
    this.ring.fill(undefined);
    this.head = 0;
    this.count = 0;
  }

  public dispose(): void {
    this.clear();
  }

  private at(logicalIndex: number): ReplaySnapshot<T> {
    const physical = (this.head + logicalIndex) % this.capacity;
    return this.ring[physical]!;
  }
}
