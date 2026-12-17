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

export function createSeededRng(seed: number): SeededRng {
  let state = (seed | 0) >>> 0;
  if (state === 0) state = 0x6d2b79f5;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  return {
    next,
    range(min: number, max: number): number {
      return min + (max - min) * next();
    },
    int(minInclusive: number, maxInclusive: number): number {
      const lo = Math.ceil(minInclusive);
      const hi = Math.floor(maxInclusive);
      if (hi <= lo) return lo;
      return lo + Math.floor(next() * (hi - lo + 1));
    },
    sign(): number {
      return next() < 0.5 ? -1 : 1;
    },
  };
}

export interface FixedStepOptions {
  fixedDt?: number;
  maxSubsteps?: number;
  maxFrameDt?: number;
}

export class FixedStepAccumulator implements Disposable {
  public fixedDt: number;
  public maxSubsteps: number;
  public maxFrameDt: number;
  private accumulator = 0;
  private totalTime = 0;
  private stepCount = 0;

  constructor(options: FixedStepOptions = {}) {
    this.fixedDt = Math.max(1e-5, options.fixedDt ?? 1 / 60);
    this.maxSubsteps = Math.max(1, Math.floor(options.maxSubsteps ?? 8));
    this.maxFrameDt = Math.max(this.fixedDt, options.maxFrameDt ?? 0.25);
  }

  public get elapsed(): number {
    return this.totalTime;
  }

  public get stepsExecuted(): number {
    return this.stepCount;
  }

  public get alpha(): number {
    return this.accumulator / this.fixedDt;
  }

  public step(dt: number, callback: (fixedDt: number, stepIndex: number) => void): number {
    const clampedDt = Math.min(this.maxFrameDt, Math.max(0, dt));
    this.accumulator += clampedDt;

    let substeps = 0;
    while (this.accumulator >= this.fixedDt && substeps < this.maxSubsteps) {
      callback(this.fixedDt, this.stepCount);
      this.accumulator -= this.fixedDt;
      this.totalTime += this.fixedDt;
      this.stepCount++;
      substeps++;
    }

    if (substeps === this.maxSubsteps && this.accumulator > this.fixedDt) {
      this.accumulator = this.accumulator % this.fixedDt;
    }

    return this.accumulator / this.fixedDt;
  }

  public reset(): void {
    this.accumulator = 0;
    this.totalTime = 0;
    this.stepCount = 0;
  }

  public dispose(): void {
    this.reset();
  }
}

const KEY_OFFSET = 1048576; // 2^20 offset supports [-1M, +1M] cells cleanly in BigInt/Float64 packing
const KEY_STRIDE_2D = 2097152; // 2^21

function packCellKey2D(cx: number, cz: number): number {
  return (cx + KEY_OFFSET) * KEY_STRIDE_2D + (cz + KEY_OFFSET);
}

function packCellKey3D(cx: number, cy: number, cz: number): bigint {
  const bx = BigInt(cx + KEY_OFFSET);
  const by = BigInt(cy + KEY_OFFSET);
  const bz = BigInt(cz + KEY_OFFSET);
  return (bx << 42n) | (by << 21n) | bz;
}

export class SpatialHashGrid3D<T> implements Disposable {
  public readonly cellSize: number;
  private readonly invCellSize: number;
  private readonly cells = new Map<bigint, number[]>();
  private readonly entries = new Map<number, SpatialEntry3D<T>>();
  private readonly seenStamp = new Map<number, number>();
  private nextId = 1;
  private queryStamp = 1;
  private readonly scratchVisit: DDACellVisit3D = { cx: 0, cy: 0, cz: 0, tEnter: 0, tExit: 0 };

  constructor(cellSize = 4) {
    this.cellSize = Math.max(1e-4, cellSize);
    this.invCellSize = 1 / this.cellSize;
  }

  public get size(): number {
    return this.entries.size;
  }

  public insert(item: T, x: number, y: number, z: number, radius = 0): number {
    const id = this.nextId++;
    const r = Math.max(0, radius);
    const minCx = Math.floor((x - r) * this.invCellSize);
    const minCy = Math.floor((y - r) * this.invCellSize);
    const minCz = Math.floor((z - r) * this.invCellSize);
    const maxCx = Math.floor((x + r) * this.invCellSize);
    const maxCy = Math.floor((y + r) * this.invCellSize);
    const maxCz = Math.floor((z + r) * this.invCellSize);

    const entry: SpatialEntry3D<T> = {
      id,
      item,
      x,
      y,
      z,
      radius: r,
      minCx,
      minCy,
      minCz,
      maxCx,
      maxCy,
      maxCz,
    };
    this.entries.set(id, entry);
    this.addEntryToCells(entry);
    return id;
  }

  public update(id: number, x: number, y: number, z: number, radius?: number): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;

    const r = radius !== undefined ? Math.max(0, radius) : entry.radius;
    const minCx = Math.floor((x - r) * this.invCellSize);
    const minCy = Math.floor((y - r) * this.invCellSize);
    const minCz = Math.floor((z - r) * this.invCellSize);
    const maxCx = Math.floor((x + r) * this.invCellSize);
    const maxCy = Math.floor((y + r) * this.invCellSize);
    const maxCz = Math.floor((z + r) * this.invCellSize);

    entry.x = x;
    entry.y = y;
    entry.z = z;
    entry.radius = r;

    if (
      minCx === entry.minCx &&
      minCy === entry.minCy &&
      minCz === entry.minCz &&
      maxCx === entry.maxCx &&
      maxCy === entry.maxCy &&
      maxCz === entry.maxCz
    ) {
      return true;
    }

    this.removeEntryFromCells(entry);
    entry.minCx = minCx;
    entry.minCy = minCy;
    entry.minCz = minCz;
    entry.maxCx = maxCx;
    entry.maxCy = maxCy;
    entry.maxCz = maxCz;
    this.addEntryToCells(entry);
    return true;
  }

  public remove(id: number): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    this.removeEntryFromCells(entry);
    this.entries.delete(id);
    this.seenStamp.delete(id);
    return true;
  }

  public queryRadius(center: THREE.Vector3, radius: number, out: T[] = []): T[] {
    out.length = 0;
    const r = Math.max(0, radius);
    const minCx = Math.floor((center.x - r) * this.invCellSize);
    const minCy = Math.floor((center.y - r) * this.invCellSize);
    const minCz = Math.floor((center.z - r) * this.invCellSize);
    const maxCx = Math.floor((center.x + r) * this.invCellSize);
    const maxCy = Math.floor((center.y + r) * this.invCellSize);
    const maxCz = Math.floor((center.z + r) * this.invCellSize);

    const stamp = ++this.queryStamp;

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        for (let cz = minCz; cz <= maxCz; cz++) {
          const bucket = this.cells.get(packCellKey3D(cx, cy, cz));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const id = bucket[i];
            if (this.seenStamp.get(id) === stamp) continue;
            this.seenStamp.set(id, stamp);
            const entry = this.entries.get(id);
            if (!entry) continue;
            const dx = entry.x - center.x;
            const dy = entry.y - center.y;
            const dz = entry.z - center.z;
            const reach = r + entry.radius;
            if (dx * dx + dy * dy + dz * dz <= reach * reach) {
              out.push(entry.item);
            }
          }
        }
      }
    }

    return out;
  }

  public queryBox(bounds: THREE.Box3, out: T[] = []): T[] {
    out.length = 0;
    if (bounds.isEmpty()) return out;

    const minCx = Math.floor(bounds.min.x * this.invCellSize);
    const minCy = Math.floor(bounds.min.y * this.invCellSize);
    const minCz = Math.floor(bounds.min.z * this.invCellSize);
    const maxCx = Math.floor(bounds.max.x * this.invCellSize);
    const maxCy = Math.floor(bounds.max.y * this.invCellSize);
    const maxCz = Math.floor(bounds.max.z * this.invCellSize);

    const stamp = ++this.queryStamp;

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        for (let cz = minCz; cz <= maxCz; cz++) {
          const bucket = this.cells.get(packCellKey3D(cx, cy, cz));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const id = bucket[i];
            if (this.seenStamp.get(id) === stamp) continue;
            this.seenStamp.set(id, stamp);
            const entry = this.entries.get(id);
            if (!entry) continue;
            const r = entry.radius;
            if (
              entry.x + r >= bounds.min.x &&
              entry.x - r <= bounds.max.x &&
              entry.y + r >= bounds.min.y &&
              entry.y - r <= bounds.max.y &&
              entry.z + r >= bounds.min.z &&
              entry.z - r <= bounds.max.z
            ) {
              out.push(entry.item);
            }
          }
        }
      }
    }

    return out;
  }

  public getCellItems(cx: number, cy: number, cz: number, out: T[] = []): T[] {
    out.length = 0;
    const bucket = this.cells.get(packCellKey3D(cx, cy, cz));
    if (!bucket) return out;
    for (let i = 0; i < bucket.length; i++) {
      const entry = this.entries.get(bucket[i]);
      if (entry) out.push(entry.item);
    }
    return out;
  }

  public traverseRayDDA(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxDistance: number,
    visitor: (cell: DDACellVisit3D, itemsInCell: readonly number[]) => boolean | void
  ): void {
    const dirLen = Math.hypot(direction.x, direction.y, direction.z);
    if (dirLen < 1e-8 || maxDistance <= 0) return;

    const dx = direction.x / dirLen;
    const dy = direction.y / dirLen;
    const dz = direction.z / dirLen;

    let cx = Math.floor(origin.x * this.invCellSize);
    let cy = Math.floor(origin.y * this.invCellSize);
    let cz = Math.floor(origin.z * this.invCellSize);

    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

    const tDeltaX = stepX !== 0 ? this.cellSize / Math.abs(dx) : Infinity;
    const tDeltaY = stepY !== 0 ? this.cellSize / Math.abs(dy) : Infinity;
    const tDeltaZ = stepZ !== 0 ? this.cellSize / Math.abs(dz) : Infinity;

    const nextBoundaryX = (cx + (stepX > 0 ? 1 : 0)) * this.cellSize;
    const nextBoundaryY = (cy + (stepY > 0 ? 1 : 0)) * this.cellSize;
    const nextBoundaryZ = (cz + (stepZ > 0 ? 1 : 0)) * this.cellSize;

    let tMaxX = stepX !== 0 ? (nextBoundaryX - origin.x) / dx : Infinity;
    let tMaxY = stepY !== 0 ? (nextBoundaryY - origin.y) / dy : Infinity;
    let tMaxZ = stepZ !== 0 ? (nextBoundaryZ - origin.z) / dz : Infinity;

    let tCurrent = 0;
    const maxIterations = Math.ceil(maxDistance * this.invCellSize) * 3 + 16;

    for (let iter = 0; iter < maxIterations && tCurrent <= maxDistance; iter++) {
      const tNext = Math.min(tMaxX, tMaxY, tMaxZ, maxDistance);
      this.scratchVisit.cx = cx;
      this.scratchVisit.cy = cy;
      this.scratchVisit.cz = cz;
      this.scratchVisit.tEnter = tCurrent;
      this.scratchVisit.tExit = tNext;

      const bucket = this.cells.get(packCellKey3D(cx, cy, cz)) ?? EMPTY_IDS;
      const shouldStop = visitor(this.scratchVisit, bucket);
      if (shouldStop === false || tNext >= maxDistance) break;

      tCurrent = tNext;
      if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
        cx += stepX;
        tMaxX += tDeltaX;
      } else if (tMaxY <= tMaxZ) {
        cy += stepY;
        tMaxY += tDeltaY;
      } else {
        cz += stepZ;
        tMaxZ += tDeltaZ;
      }
    }
  }

  public getEntryById(id: number): SpatialEntry3D<T> | undefined {
    return this.entries.get(id);
  }

  public clear(): void {
    this.cells.clear();
    this.entries.clear();
    this.seenStamp.clear();
  }

  public dispose(): void {
    this.clear();
  }

  private addEntryToCells(entry: SpatialEntry3D<T>): void {
    for (let cx = entry.minCx; cx <= entry.maxCx; cx++) {
      for (let cy = entry.minCy; cy <= entry.maxCy; cy++) {
        for (let cz = entry.minCz; cz <= entry.maxCz; cz++) {
          const key = packCellKey3D(cx, cy, cz);
          let bucket = this.cells.get(key);
          if (!bucket) {
            bucket = [];
            this.cells.set(key, bucket);
          }
          bucket.push(entry.id);
        }
      }
    }
  }

  private removeEntryFromCells(entry: SpatialEntry3D<T>): void {
    for (let cx = entry.minCx; cx <= entry.maxCx; cx++) {
      for (let cy = entry.minCy; cy <= entry.maxCy; cy++) {
        for (let cz = entry.minCz; cz <= entry.maxCz; cz++) {
          const key = packCellKey3D(cx, cy, cz);
          const bucket = this.cells.get(key);
          if (!bucket) continue;
          const idx = bucket.indexOf(entry.id);
          if (idx >= 0) {
            const last = bucket.length - 1;
            if (idx !== last) bucket[idx] = bucket[last];
            bucket.pop();
            if (bucket.length === 0) this.cells.delete(key);
          }
        }
      }
    }
  }
}

const EMPTY_IDS: readonly number[] = [];

export class SpatialHashGrid2D<T> implements Disposable {
  public readonly cellSize: number;
  private readonly invCellSize: number;
  private readonly cells = new Map<number, number[]>();
  private readonly entries = new Map<number, SpatialEntry2D<T>>();
  private readonly seenStamp = new Map<number, number>();
  private nextId = 1;
  private queryStamp = 1;
  private readonly scratchVisit: DDACellVisit2D = { cx: 0, cz: 0, tEnter: 0, tExit: 0 };

  constructor(cellSize = 4) {
    this.cellSize = Math.max(1e-4, cellSize);
    this.invCellSize = 1 / this.cellSize;
  }

  public get size(): number {
    return this.entries.size;
  }

  public insert(item: T, x: number, z: number, radius = 0): number {
    const id = this.nextId++;
    const r = Math.max(0, radius);
    const minCx = Math.floor((x - r) * this.invCellSize);
    const minCz = Math.floor((z - r) * this.invCellSize);
    const maxCx = Math.floor((x + r) * this.invCellSize);
    const maxCz = Math.floor((z + r) * this.invCellSize);

    const entry: SpatialEntry2D<T> = {
      id,
      item,
      x,
      z,
      radius: r,
      minCx,
      minCz,
      maxCx,
      maxCz,
    };
    this.entries.set(id, entry);
    this.addEntryToCells(entry);
    return id;
  }

  public update(id: number, x: number, z: number, radius?: number): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;

    const r = radius !== undefined ? Math.max(0, radius) : entry.radius;
    const minCx = Math.floor((x - r) * this.invCellSize);
    const minCz = Math.floor((z - r) * this.invCellSize);
    const maxCx = Math.floor((x + r) * this.invCellSize);
    const maxCz = Math.floor((z + r) * this.invCellSize);

    entry.x = x;
    entry.z = z;
    entry.radius = r;

    if (
      minCx === entry.minCx &&
      minCz === entry.minCz &&
      maxCx === entry.maxCx &&
      maxCz === entry.maxCz
    ) {
      return true;
    }

    this.removeEntryFromCells(entry);
    entry.minCx = minCx;
    entry.minCz = minCz;
    entry.maxCx = maxCx;
    entry.maxCz = maxCz;
    this.addEntryToCells(entry);
    return true;
  }

  public remove(id: number): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    this.removeEntryFromCells(entry);
    this.entries.delete(id);
    this.seenStamp.delete(id);
    return true;
  }

  public queryRadius(x: number, z: number, radius: number, out: T[] = []): T[] {
    out.length = 0;
    const r = Math.max(0, radius);
    const minCx = Math.floor((x - r) * this.invCellSize);
    const minCz = Math.floor((z - r) * this.invCellSize);
    const maxCx = Math.floor((x + r) * this.invCellSize);
    const maxCz = Math.floor((z + r) * this.invCellSize);

    const stamp = ++this.queryStamp;

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const bucket = this.cells.get(packCellKey2D(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const id = bucket[i];
          if (this.seenStamp.get(id) === stamp) continue;
          this.seenStamp.set(id, stamp);
          const entry = this.entries.get(id);
          if (!entry) continue;
          const dx = entry.x - x;
          const dz = entry.z - z;
          const reach = r + entry.radius;
          if (dx * dx + dz * dz <= reach * reach) {
            out.push(entry.item);
          }
        }
      }
    }

    return out;
  }

  public queryBox(minX: number, minZ: number, maxX: number, maxZ: number, out: T[] = []): T[] {
    out.length = 0;
    const minCx = Math.floor(minX * this.invCellSize);
    const minCz = Math.floor(minZ * this.invCellSize);
    const maxCx = Math.floor(maxX * this.invCellSize);
    const maxCz = Math.floor(maxZ * this.invCellSize);

    const stamp = ++this.queryStamp;

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const bucket = this.cells.get(packCellKey2D(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const id = bucket[i];
          if (this.seenStamp.get(id) === stamp) continue;
          this.seenStamp.set(id, stamp);
          const entry = this.entries.get(id);
          if (!entry) continue;
          const r = entry.radius;
          if (
            entry.x + r >= minX &&
            entry.x - r <= maxX &&
            entry.z + r >= minZ &&
            entry.z - r <= maxZ
          ) {
            out.push(entry.item);
          }
        }
      }
    }

    return out;
  }

  public traverseRayDDA(
    originX: number,
    originZ: number,
    dirX: number,
    dirZ: number,
    maxDistance: number,
    visitor: (cell: DDACellVisit2D, itemsInCell: readonly number[]) => boolean | void
  ): void {
    const dirLen = Math.hypot(dirX, dirZ);
    if (dirLen < 1e-8 || maxDistance <= 0) return;

    const dx = dirX / dirLen;
    const dz = dirZ / dirLen;

    let cx = Math.floor(originX * this.invCellSize);
    let cz = Math.floor(originZ * this.invCellSize);

    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

    const tDeltaX = stepX !== 0 ? this.cellSize / Math.abs(dx) : Infinity;
    const tDeltaZ = stepZ !== 0 ? this.cellSize / Math.abs(dz) : Infinity;

    const nextBoundaryX = (cx + (stepX > 0 ? 1 : 0)) * this.cellSize;
    const nextBoundaryZ = (cz + (stepZ > 0 ? 1 : 0)) * this.cellSize;

    let tMaxX = stepX !== 0 ? (nextBoundaryX - originX) / dx : Infinity;
    let tMaxZ = stepZ !== 0 ? (nextBoundaryZ - originZ) / dz : Infinity;

    let tCurrent = 0;
    const maxIterations = Math.ceil(maxDistance * this.invCellSize) * 2 + 16;

    for (let iter = 0; iter < maxIterations && tCurrent <= maxDistance; iter++) {
      const tNext = Math.min(tMaxX, tMaxZ, maxDistance);
      this.scratchVisit.cx = cx;
      this.scratchVisit.cz = cz;
      this.scratchVisit.tEnter = tCurrent;
      this.scratchVisit.tExit = tNext;

      const bucket = this.cells.get(packCellKey2D(cx, cz)) ?? EMPTY_IDS;
      const shouldStop = visitor(this.scratchVisit, bucket);
      if (shouldStop === false || tNext >= maxDistance) break;

      tCurrent = tNext;
      if (tMaxX <= tMaxZ) {
        cx += stepX;
        tMaxX += tDeltaX;
      } else {
        cz += stepZ;
        tMaxZ += tDeltaZ;
      }
    }
  }

  public getEntryById(id: number): SpatialEntry2D<T> | undefined {
    return this.entries.get(id);
  }

  public clear(): void {
    this.cells.clear();
    this.entries.clear();
    this.seenStamp.clear();
  }

  public dispose(): void {
    this.clear();
  }

  private addEntryToCells(entry: SpatialEntry2D<T>): void {
    for (let cx = entry.minCx; cx <= entry.maxCx; cx++) {
      for (let cz = entry.minCz; cz <= entry.maxCz; cz++) {
        const key = packCellKey2D(cx, cz);
        let bucket = this.cells.get(key);
        if (!bucket) {
          bucket = [];
          this.cells.set(key, bucket);
        }
        bucket.push(entry.id);
      }
    }
  }

  private removeEntryFromCells(entry: SpatialEntry2D<T>): void {
    for (let cx = entry.minCx; cx <= entry.maxCx; cx++) {
      for (let cz = entry.minCz; cz <= entry.maxCz; cz++) {
        const key = packCellKey2D(cx, cz);
        const bucket = this.cells.get(key);
        if (!bucket) continue;
        const idx = bucket.indexOf(entry.id);
        if (idx >= 0) {
          const last = bucket.length - 1;
          if (idx !== last) bucket[idx] = bucket[last];
          bucket.pop();
          if (bucket.length === 0) this.cells.delete(key);
        }
      }
    }
  }
}
