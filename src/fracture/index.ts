import * as THREE from 'three';
import type { ColliderSyncAdapter, Disposable, HeightQueryFn } from '../contracts/index.js';
import {
  buildBufferGeometryFromSoup,
  computeSoupMetrics,
  extractTriangleSoup,
  sliceTriangleSoup,
  type TriangleData,
} from '../mesh-slice/index.js';

export interface FractureOptions {
  shardCount?: number;
  impactPoint?: THREE.Vector3;
  impactBias?: number;
  seed?: number;
  density?: number;
  capUvScale?: number;
  capGroupIndex?: number;
  exteriorGroupIndex?: number;
  anchorPlane?: THREE.Plane;
  anchorBox?: THREE.Box3;
  isAnchored?: (bounds: THREE.Box3, centroid: THREE.Vector3) => boolean;
  colliderAdapter?: ColliderSyncAdapter;
  sourceColliderId?: string;
}

export interface FracturedShardData {
  id: number;
  geometry: THREE.BufferGeometry;
  centroid: THREE.Vector3;
  bounds: THREE.Box3;
  volume: number;
  mass: number;
  anchored: boolean;
  neighbors: number[];
}

export interface FractureResult {
  shards: FracturedShardData[];
  anchorIds: number[];
}

export interface FracturePoolOptions {
  maxActiveShards?: number;
  maxTotalShards?: number;
  gravity?: number;
  restitution?: number;
  friction?: number;
  sleepLinearThreshold?: number;
  sleepAngularThreshold?: number;
  sleepDelay?: number;
  fadeDuration?: number;
  colliderAdapter?: ColliderSyncAdapter;
}

export interface ShardRuntimeState {
  id: number;
  mesh: THREE.Mesh;
  mass: number;
  volume: number;
  radius: number;
  anchored: boolean;
  broken: boolean;
  sleeping: boolean;
  sleepTimer: number;
  age: number;
  fading: boolean;
  fadeTimer: number;
  velocity: THREE.Vector3;
  angularVelocity: THREE.Vector3;
  neighbors: number[];
}

const _plane = new THREE.Plane();
const _normal = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _diff = new THREE.Vector3();
const _tmpVec = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _axis = new THREE.Vector3();

function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  if (state === 0) state = 0x6d2b79f5;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateVoronoiSites(
  bounds: THREE.Box3,
  count: number,
  seed: number,
  impactPoint?: THREE.Vector3,
  impactBias = 0.65
): THREE.Vector3[] {
  const rng = createPrng(seed);
  const size = new THREE.Vector3();
  const min = bounds.min;
  bounds.getSize(size);

  const sites: THREE.Vector3[] = [];
  const margin = 0.04;
  const maxDim = Math.max(size.x, size.y, size.z, 0.001);

  for (let i = 0; i < count; i++) {
    const p = new THREE.Vector3(
      min.x + (margin + rng() * (1 - 2 * margin)) * size.x,
      min.y + (margin + rng() * (1 - 2 * margin)) * size.y,
      min.z + (margin + rng() * (1 - 2 * margin)) * size.z
    );

    if (impactPoint && i < Math.ceil(count * impactBias)) {
      const r = Math.pow(rng(), 2.1) * maxDim * 0.45;
      const theta = rng() * Math.PI * 2;
      const phi = Math.acos(2 * rng() - 1);
      const sinPhi = Math.sin(phi);
      p.set(
        impactPoint.x + r * sinPhi * Math.cos(theta),
        impactPoint.y + r * Math.cos(phi),
        impactPoint.z + r * sinPhi * Math.sin(theta)
      );
      p.clamp(bounds.min, bounds.max);
    }

    // Enforce minimum separation so bisector planes stay well-conditioned
    let tooClose = false;
    for (let j = 0; j < sites.length; j++) {
      if (sites[j].distanceToSquared(p) < 1e-6) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) {
      p.x += (rng() - 0.5) * 0.05 * size.x;
      p.y += (rng() - 0.5) * 0.05 * size.y;
      p.z += (rng() - 0.5) * 0.05 * size.z;
    }
    sites.push(p);
  }
  return sites;
}

function aabbOutsideHalfSpace(bounds: THREE.Box3, plane: THREE.Plane): boolean {
  // Check maximum signed distance of AABB corners to plane
  const nx = plane.normal.x;
  const ny = plane.normal.y;
  const nz = plane.normal.z;
  const px = nx >= 0 ? bounds.max.x : bounds.min.x;
  const py = ny >= 0 ? bounds.max.y : bounds.min.y;
  const pz = nz >= 0 ? bounds.max.z : bounds.min.z;
  return nx * px + ny * py + nz * pz + plane.constant <= -1e-6;
}

export function fractureGeometry(
  geometry: THREE.BufferGeometry,
  options?: FractureOptions
): FractureResult {
  const shardCount = Math.max(2, options?.shardCount ?? 12);
  const density = options?.density ?? 2400;
  const seed = options?.seed ?? 1337;
  const capGroupIndex = options?.capGroupIndex ?? 1;
  const exteriorGroupIndex = options?.exteriorGroupIndex ?? 0;
  const capUvScale = options?.capUvScale ?? 1;

  geometry.computeBoundingBox();
  const baseBounds = geometry.boundingBox ? geometry.boundingBox.clone() : new THREE.Box3();
  const baseSoup = extractTriangleSoup(geometry, exteriorGroupIndex);

  if (baseSoup.length === 0 || baseBounds.isEmpty()) {
    return { shards: [], anchorIds: [] };
  }

  const sites = generateVoronoiSites(
    baseBounds,
    shardCount,
    seed,
    options?.impactPoint,
    options?.impactBias ?? 0.65
  );

  interface RawCell {
    siteIndex: number;
    soup: TriangleData[];
    bounds: THREE.Box3;
    centroid: THREE.Vector3;
    volume: number;
    neighborPairs: Set<number>;
  }

  const cells: RawCell[] = [];

  for (let i = 0; i < sites.length; i++) {
    const si = sites[i];
    let cellSoup = baseSoup;
    let cellBounds = baseBounds.clone();
    const neighborPairs = new Set<number>();

    // Sort other sites by distance for faster pruning
    const others: Array<{ idx: number; distSq: number }> = [];
    for (let j = 0; j < sites.length; j++) {
      if (i === j) continue;
      others.push({ idx: j, distSq: si.distanceToSquared(sites[j]) });
    }
    others.sort((a, b) => a.distSq - b.distSq);

    for (let k = 0; k < others.length; k++) {
      const j = others[k].idx;
      const sj = sites[j];
      _diff.subVectors(sj, si);
      const len = _diff.length();
      if (len < 1e-8) continue;
      _normal.copy(_diff).divideScalar(len);
      _mid.addVectors(si, sj).multiplyScalar(0.5);
      _plane.setFromNormalAndCoplanarPoint(_normal, _mid);

      // If cell is already strictly on the negative side of bisector, skip slicing
      if (aabbOutsideHalfSpace(cellBounds, _plane)) continue;

      const sliced = sliceTriangleSoup(cellSoup, _plane, {
        capGroupIndex,
        capUvScale,
      });

      if (sliced.negative.length === 0) {
        cellSoup = [];
        break;
      }

      if (sliced.cutSegmentCount > 0) {
        neighborPairs.add(j);
      }

      cellSoup = sliced.negative;
      const m = computeSoupMetrics(cellSoup);
      cellBounds = m.bounds;
    }

    if (cellSoup.length > 0) {
      const metrics = computeSoupMetrics(cellSoup);
      if (metrics.volume > 1e-7) {
        cells.push({
          siteIndex: i,
          soup: cellSoup,
          bounds: metrics.bounds,
          centroid: metrics.centroid,
          volume: metrics.volume,
          neighborPairs,
        });
      }
    }
  }

  const siteToShardId = new Map<number, number>();
  for (let i = 0; i < cells.length; i++) {
    siteToShardId.set(cells[i].siteIndex, i);
  }

  const shards: FracturedShardData[] = [];
  const anchorIds: number[] = [];

  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    const shardGeom = buildBufferGeometryFromSoup(cell.soup, cell.centroid);
    const localBounds = shardGeom.boundingBox
      ? shardGeom.boundingBox.clone()
      : new THREE.Box3();
    const worldBounds = cell.bounds.clone();

    let anchored = false;
    if (options?.isAnchored) {
      anchored = options.isAnchored(worldBounds, cell.centroid);
    } else if (options?.anchorBox) {
      anchored = options.anchorBox.intersectsBox(worldBounds);
    } else if (options?.anchorPlane) {
      const dMin = options.anchorPlane.distanceToPoint(worldBounds.min);
      const dMax = options.anchorPlane.distanceToPoint(worldBounds.max);
      anchored = dMin <= 1e-3 || dMax <= 1e-3;
    }

    if (anchored) {
      anchorIds.push(i);
    }

    shards.push({
      id: i,
      geometry: shardGeom,
      centroid: cell.centroid,
      bounds: localBounds,
      volume: cell.volume,
      mass: Math.max(0.01, cell.volume * density),
      anchored,
      neighbors: [],
    });
  }

  // Symmetrize adjacency using Voronoi neighbor pairs + AABB proximity check
  const adjSets: Set<number>[] = shards.map(() => new Set<number>());
  for (let i = 0; i < cells.length; i++) {
    const cellA = cells[i];
    const expandedA = cellA.bounds.clone().expandByScalar(0.01);
    for (const siteB of cellA.neighborPairs) {
      const j = siteToShardId.get(siteB);
      if (j === undefined || j === i) continue;
      if (expandedA.intersectsBox(cells[j].bounds)) {
        adjSets[i].add(j);
        adjSets[j].add(i);
      }
    }
  }

  for (let i = 0; i < shards.length; i++) {
    shards[i].neighbors = Array.from(adjSets[i]);
  }

  if (options?.colliderAdapter && options.sourceColliderId) {
    options.colliderAdapter.removeCollider(options.sourceColliderId);
  }

  return { shards, anchorIds };
}

export class FractureSystem implements Disposable {
  private readonly shards = new Map<number, ShardRuntimeState>();
  private readonly parentGroup: THREE.Object3D;
  private readonly options: Required<
    Omit<FracturePoolOptions, 'colliderAdapter'>
  > & { colliderAdapter?: ColliderSyncAdapter };
  private readonly queue: number[] = [];
  private readonly visited = new Set<number>();

  constructor(parentGroup: THREE.Object3D, options?: FracturePoolOptions) {
    this.parentGroup = parentGroup;
    this.options = {
      maxActiveShards: options?.maxActiveShards ?? 64,
      maxTotalShards: options?.maxTotalShards ?? 128,
      gravity: options?.gravity ?? -9.81,
      restitution: options?.restitution ?? 0.25,
      friction: options?.friction ?? 0.72,
      sleepLinearThreshold: options?.sleepLinearThreshold ?? 0.08,
      sleepAngularThreshold: options?.sleepAngularThreshold ?? 0.12,
      sleepDelay: options?.sleepDelay ?? 0.8,
      fadeDuration: options?.fadeDuration ?? 0.6,
      colliderAdapter: options?.colliderAdapter,
    };
  }

  addFracturedResult(
    result: FractureResult,
    materials: THREE.Material | THREE.Material[],
    worldOrigin?: THREE.Vector3
  ): ShardRuntimeState[] {
    const added: ShardRuntimeState[] = [];
    const ox = worldOrigin ? worldOrigin.x : 0;
    const oy = worldOrigin ? worldOrigin.y : 0;
    const oz = worldOrigin ? worldOrigin.z : 0;

    for (let i = 0; i < result.shards.length; i++) {
      const s = result.shards[i];
      const mesh = new THREE.Mesh(s.geometry, materials);
      mesh.position.set(s.centroid.x + ox, s.centroid.y + oy, s.centroid.z + oz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.parentGroup.add(mesh);

      s.geometry.computeBoundingSphere();
      const radius = s.geometry.boundingSphere ? s.geometry.boundingSphere.radius : 0.2;

      const state: ShardRuntimeState = {
        id: s.id,
        mesh,
        mass: s.mass,
        volume: s.volume,
        radius,
        anchored: s.anchored,
        broken: false,
        sleeping: true,
        sleepTimer: 0,
        age: 0,
        fading: false,
        fadeTimer: 0,
        velocity: new THREE.Vector3(),
        angularVelocity: new THREE.Vector3(),
        neighbors: s.neighbors.slice(),
      };
      this.shards.set(s.id, state);
      added.push(state);
    }

    this.enforcePoolBudget();
    return added;
  }

  getShard(id: number): ShardRuntimeState | undefined {
    return this.shards.get(id);
  }

  getAllShards(): ShardRuntimeState[] {
    return Array.from(this.shards.values());
  }

  breakShard(
    id: number,
    impulse?: THREE.Vector3,
    angularImpulse?: THREE.Vector3
  ): number[] {
    const shard = this.shards.get(id);
    if (!shard) return [];

    shard.broken = true;
    shard.anchored = false;
    shard.sleeping = false;
    shard.sleepTimer = 0;

    if (impulse) {
      shard.velocity.addScaledVector(impulse, 1 / Math.max(0.01, shard.mass));
    }
    if (angularImpulse) {
      shard.angularVelocity.add(angularImpulse);
    }

    this.options.colliderAdapter?.invalidateCollider(`shard_${id}`);
    return this.recomputeStructuralSupport();
  }

  applyRadialImpulse(
    impactWorldPoint: THREE.Vector3,
    radius: number,
    impulseMagnitude: number,
    breakThreshold = 0.25
  ): number[] {
    const rSq = radius * radius;
    const newlyBroken: number[] = [];

    for (const shard of this.shards.values()) {
      const distSq = shard.mesh.position.distanceToSquared(impactWorldPoint);
      if (distSq > rSq) continue;
      const dist = Math.sqrt(distSq);
      const falloff = 1 - dist / Math.max(1e-4, radius);
      if (falloff <= 0) continue;

      if (falloff >= breakThreshold || !shard.anchored) {
        shard.broken = true;
        shard.anchored = false;
        shard.sleeping = false;
        shard.sleepTimer = 0;

        _tmpVec.subVectors(shard.mesh.position, impactWorldPoint);
        if (_tmpVec.lengthSq() < 1e-6) {
          _tmpVec.set(0, 1, 0);
        } else {
          _tmpVec.normalize();
        }
        const j = (impulseMagnitude * falloff) / Math.max(0.05, shard.mass);
        shard.velocity.addScaledVector(_tmpVec, j);
        shard.angularVelocity.set(
          (_tmpVec.z - _tmpVec.y) * falloff * 4,
          (_tmpVec.x - _tmpVec.z) * falloff * 4,
          (_tmpVec.y - _tmpVec.x) * falloff * 4
        );
        newlyBroken.push(shard.id);
      }
    }

    const detached = this.recomputeStructuralSupport();
    for (let i = 0; i < detached.length; i++) {
      if (!newlyBroken.includes(detached[i])) {
        newlyBroken.push(detached[i]);
      }
    }
    return newlyBroken;
  }

  recomputeStructuralSupport(): number[] {
    this.visited.clear();
    this.queue.length = 0;

    for (const shard of this.shards.values()) {
      if (shard.anchored && !shard.broken) {
        this.visited.add(shard.id);
        this.queue.push(shard.id);
      }
    }

    let head = 0;
    while (head < this.queue.length) {
      const curId = this.queue[head++];
      const cur = this.shards.get(curId);
      if (!cur) continue;
      for (let i = 0; i < cur.neighbors.length; i++) {
        const nbId = cur.neighbors[i];
        if (this.visited.has(nbId)) continue;
        const nb = this.shards.get(nbId);
        if (!nb || nb.broken) continue;
        this.visited.add(nbId);
        this.queue.push(nbId);
      }
    }

    const detachedIds: number[] = [];
    for (const shard of this.shards.values()) {
      if (!shard.broken && !this.visited.has(shard.id)) {
        shard.broken = true;
        shard.sleeping = false;
        shard.sleepTimer = 0;
        detachedIds.push(shard.id);
      }
    }
    return detachedIds;
  }

  update(dt: number, heightQuery?: HeightQueryFn): void {
    const clampedDt = Math.min(dt, 0.05);
    let activeCount = 0;

    for (const shard of this.shards.values()) {
      shard.age += clampedDt;

      if (shard.fading) {
        shard.fadeTimer += clampedDt;
        const t = Math.min(1, shard.fadeTimer / this.options.fadeDuration);
        const s = Math.max(0.001, 1 - t);
        shard.mesh.scale.setScalar(s);
        if (t >= 1) {
          this.removeShard(shard.id);
        }
        continue;
      }

      if (!shard.broken || shard.sleeping) continue;
      activeCount++;

      shard.velocity.y += this.options.gravity * clampedDt;
      shard.mesh.position.addScaledVector(shard.velocity, clampedDt);

      const angSpeed = shard.angularVelocity.length();
      if (angSpeed > 1e-5) {
        _axis.copy(shard.angularVelocity).divideScalar(angSpeed);
        _tmpQuat.setFromAxisAngle(_axis, angSpeed * clampedDt);
        shard.mesh.quaternion.premultiply(_tmpQuat).normalize();
      }

      const groundY = heightQuery
        ? heightQuery(shard.mesh.position.x, shard.mesh.position.z).height
        : 0;
      const minCenterY = groundY + shard.radius * 0.55;

      if (shard.mesh.position.y < minCenterY) {
        shard.mesh.position.y = minCenterY;
        if (shard.velocity.y < 0) {
          shard.velocity.y = -shard.velocity.y * this.options.restitution;
        }
        const damp = Math.max(0, 1 - this.options.friction * clampedDt * 8);
        shard.velocity.x *= damp;
        shard.velocity.z *= damp;
        shard.angularVelocity.multiplyScalar(damp);
      }

      const linSpeed = shard.velocity.length();
      if (
        linSpeed < this.options.sleepLinearThreshold &&
        angSpeed < this.options.sleepAngularThreshold &&
        shard.mesh.position.y <= minCenterY + 0.02
      ) {
        shard.sleepTimer += clampedDt;
        if (shard.sleepTimer >= this.options.sleepDelay) {
          shard.sleeping = true;
          shard.velocity.set(0, 0, 0);
          shard.angularVelocity.set(0, 0, 0);
          this.options.colliderAdapter?.rebuildMeshCollider(
            `shard_${shard.id}`,
            shard.mesh.geometry
          );
        }
      } else {
        shard.sleepTimer = 0;
      }
    }

    if (activeCount > this.options.maxActiveShards || this.shards.size > this.options.maxTotalShards) {
      this.enforcePoolBudget();
    }
  }

  private enforcePoolBudget(): void {
    if (this.shards.size <= this.options.maxTotalShards) return;

    const candidates = Array.from(this.shards.values())
      .filter((s) => s.broken && !s.fading)
      .sort((a, b) => a.volume - b.volume || b.age - a.age);

    let excess = this.shards.size - this.options.maxTotalShards;
    for (let i = 0; i < candidates.length && excess > 0; i++) {
      candidates[i].fading = true;
      candidates[i].fadeTimer = 0;
      excess--;
    }
  }

  removeShard(id: number): void {
    const shard = this.shards.get(id);
    if (!shard) return;
    this.parentGroup.remove(shard.mesh);
    shard.mesh.geometry.dispose();
    this.options.colliderAdapter?.removeCollider(`shard_${id}`);
    this.shards.delete(id);
  }

  dispose(): void {
    for (const id of Array.from(this.shards.keys())) {
      this.removeShard(id);
    }
  }
}
