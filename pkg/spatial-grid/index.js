// src/spatial-grid/index.ts
function createSeededRng(seed) {
  let state = (seed | 0) >>> 0;
  if (state === 0) state = 1831565813;
  const next = () => {
    state = state + 1831565813 >>> 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  return {
    next,
    range(min, max) {
      return min + (max - min) * next();
    },
    int(minInclusive, maxInclusive) {
      const lo = Math.ceil(minInclusive);
      const hi = Math.floor(maxInclusive);
      if (hi <= lo) return lo;
      return lo + Math.floor(next() * (hi - lo + 1));
    },
    sign() {
      return next() < 0.5 ? -1 : 1;
    }
  };
}
var FixedStepAccumulator = class {
  constructor(options = {}) {
    this.accumulator = 0;
    this.totalTime = 0;
    this.stepCount = 0;
    this.fixedDt = Math.max(1e-5, options.fixedDt ?? 1 / 60);
    this.maxSubsteps = Math.max(1, Math.floor(options.maxSubsteps ?? 8));
    this.maxFrameDt = Math.max(this.fixedDt, options.maxFrameDt ?? 0.25);
  }
  get elapsed() {
    return this.totalTime;
  }
  get stepsExecuted() {
    return this.stepCount;
  }
  get alpha() {
    return this.accumulator / this.fixedDt;
  }
  step(dt, callback) {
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
  reset() {
    this.accumulator = 0;
    this.totalTime = 0;
    this.stepCount = 0;
  }
  dispose() {
    this.reset();
  }
};
var KEY_OFFSET = 1048576;
var KEY_STRIDE_2D = 2097152;
function packCellKey2D(cx, cz) {
  return (cx + KEY_OFFSET) * KEY_STRIDE_2D + (cz + KEY_OFFSET);
}
function packCellKey3D(cx, cy, cz) {
  const bx = BigInt(cx + KEY_OFFSET);
  const by = BigInt(cy + KEY_OFFSET);
  const bz = BigInt(cz + KEY_OFFSET);
  return bx << 42n | by << 21n | bz;
}
var SpatialHashGrid3D = class {
  constructor(cellSize = 4) {
    this.cells = /* @__PURE__ */ new Map();
    this.entries = /* @__PURE__ */ new Map();
    this.seenStamp = /* @__PURE__ */ new Map();
    this.nextId = 1;
    this.queryStamp = 1;
    this.scratchVisit = { cx: 0, cy: 0, cz: 0, tEnter: 0, tExit: 0 };
    this.cellSize = Math.max(1e-4, cellSize);
    this.invCellSize = 1 / this.cellSize;
  }
  get size() {
    return this.entries.size;
  }
  insert(item, x, y, z, radius = 0) {
    const id = this.nextId++;
    const r = Math.max(0, radius);
    const minCx = Math.floor((x - r) * this.invCellSize);
    const minCy = Math.floor((y - r) * this.invCellSize);
    const minCz = Math.floor((z - r) * this.invCellSize);
    const maxCx = Math.floor((x + r) * this.invCellSize);
    const maxCy = Math.floor((y + r) * this.invCellSize);
    const maxCz = Math.floor((z + r) * this.invCellSize);
    const entry = {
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
      maxCz
    };
    this.entries.set(id, entry);
    this.addEntryToCells(entry);
    return id;
  }
  update(id, x, y, z, radius) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    const r = radius !== void 0 ? Math.max(0, radius) : entry.radius;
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
    if (minCx === entry.minCx && minCy === entry.minCy && minCz === entry.minCz && maxCx === entry.maxCx && maxCy === entry.maxCy && maxCz === entry.maxCz) {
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
  remove(id) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    this.removeEntryFromCells(entry);
    this.entries.delete(id);
    this.seenStamp.delete(id);
    return true;
  }
  queryRadius(center, radius, out = []) {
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
  queryBox(bounds, out = []) {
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
            if (entry.x + r >= bounds.min.x && entry.x - r <= bounds.max.x && entry.y + r >= bounds.min.y && entry.y - r <= bounds.max.y && entry.z + r >= bounds.min.z && entry.z - r <= bounds.max.z) {
              out.push(entry.item);
            }
          }
        }
      }
    }
    return out;
  }
  getCellItems(cx, cy, cz, out = []) {
    out.length = 0;
    const bucket = this.cells.get(packCellKey3D(cx, cy, cz));
    if (!bucket) return out;
    for (let i = 0; i < bucket.length; i++) {
      const entry = this.entries.get(bucket[i]);
      if (entry) out.push(entry.item);
    }
    return out;
  }
  traverseRayDDA(origin, direction, maxDistance, visitor) {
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
  getEntryById(id) {
    return this.entries.get(id);
  }
  clear() {
    this.cells.clear();
    this.entries.clear();
    this.seenStamp.clear();
  }
  dispose() {
    this.clear();
  }
  addEntryToCells(entry) {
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
  removeEntryFromCells(entry) {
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
};
var EMPTY_IDS = [];
var SpatialHashGrid2D = class {
  constructor(cellSize = 4) {
    this.cells = /* @__PURE__ */ new Map();
    this.entries = /* @__PURE__ */ new Map();
    this.seenStamp = /* @__PURE__ */ new Map();
    this.nextId = 1;
    this.queryStamp = 1;
    this.scratchVisit = { cx: 0, cz: 0, tEnter: 0, tExit: 0 };
    this.cellSize = Math.max(1e-4, cellSize);
    this.invCellSize = 1 / this.cellSize;
  }
  get size() {
    return this.entries.size;
  }
  insert(item, x, z, radius = 0) {
    const id = this.nextId++;
    const r = Math.max(0, radius);
    const minCx = Math.floor((x - r) * this.invCellSize);
    const minCz = Math.floor((z - r) * this.invCellSize);
    const maxCx = Math.floor((x + r) * this.invCellSize);
    const maxCz = Math.floor((z + r) * this.invCellSize);
    const entry = {
      id,
      item,
      x,
      z,
      radius: r,
      minCx,
      minCz,
      maxCx,
      maxCz
    };
    this.entries.set(id, entry);
    this.addEntryToCells(entry);
    return id;
  }
  update(id, x, z, radius) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    const r = radius !== void 0 ? Math.max(0, radius) : entry.radius;
    const minCx = Math.floor((x - r) * this.invCellSize);
    const minCz = Math.floor((z - r) * this.invCellSize);
    const maxCx = Math.floor((x + r) * this.invCellSize);
    const maxCz = Math.floor((z + r) * this.invCellSize);
    entry.x = x;
    entry.z = z;
    entry.radius = r;
    if (minCx === entry.minCx && minCz === entry.minCz && maxCx === entry.maxCx && maxCz === entry.maxCz) {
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
  remove(id) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    this.removeEntryFromCells(entry);
    this.entries.delete(id);
    this.seenStamp.delete(id);
    return true;
  }
  queryRadius(x, z, radius, out = []) {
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
  queryBox(minX, minZ, maxX, maxZ, out = []) {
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
          if (entry.x + r >= minX && entry.x - r <= maxX && entry.z + r >= minZ && entry.z - r <= maxZ) {
            out.push(entry.item);
          }
        }
      }
    }
    return out;
  }
  traverseRayDDA(originX, originZ, dirX, dirZ, maxDistance, visitor) {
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
  getEntryById(id) {
    return this.entries.get(id);
  }
  clear() {
    this.cells.clear();
    this.entries.clear();
    this.seenStamp.clear();
  }
  dispose() {
    this.clear();
  }
  addEntryToCells(entry) {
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
  removeEntryFromCells(entry) {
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
};
export {
  FixedStepAccumulator,
  SpatialHashGrid2D,
  SpatialHashGrid3D,
  createSeededRng
};
//# sourceMappingURL=index.js.map
