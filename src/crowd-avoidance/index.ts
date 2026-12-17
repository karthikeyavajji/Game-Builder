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

export class GridFlowField {
  readonly minX: number;
  readonly minZ: number;
  readonly cellSize: number;
  readonly cols: number;
  readonly rows: number;
  private readonly blocked: Uint8Array;
  private readonly cost: Float32Array;
  private readonly dirX: Float32Array;
  private readonly dirZ: Float32Array;
  private readonly queue: Int32Array;

  constructor(options: FlowFieldOptions) {
    this.minX = options.minX;
    this.minZ = options.minZ;
    this.cellSize = Math.max(0.1, options.cellSize);
    this.cols = Math.max(2, options.cols);
    this.rows = Math.max(2, options.rows);

    const n = this.cols * this.rows;
    this.blocked = new Uint8Array(n);
    this.cost = new Float32Array(n);
    this.dirX = new Float32Array(n);
    this.dirZ = new Float32Array(n);
    this.queue = new Int32Array(n);
  }

  setBlockedCell(col: number, row: number, isBlocked: boolean): void {
    if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) return;
    this.blocked[row * this.cols + col] = isBlocked ? 1 : 0;
  }

  setBlockedWorldRect(minX: number, minZ: number, maxX: number, maxZ: number, isBlocked: boolean): void {
    const c0 = Math.max(0, Math.floor((minX - this.minX) / this.cellSize));
    const c1 = Math.min(this.cols - 1, Math.floor((maxX - this.minX) / this.cellSize));
    const r0 = Math.max(0, Math.floor((minZ - this.minZ) / this.cellSize));
    const r1 = Math.min(this.rows - 1, Math.floor((maxZ - this.minZ) / this.cellSize));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        this.blocked[r * this.cols + c] = isBlocked ? 1 : 0;
      }
    }
  }

  buildTowardWorldGoal(goalX: number, goalZ: number): void {
    const n = this.cols * this.rows;
    this.cost.fill(1e9);
    this.dirX.fill(0);
    this.dirZ.fill(0);

    const gc = THREE.MathUtils.clamp(
      Math.floor((goalX - this.minX) / this.cellSize),
      0,
      this.cols - 1
    );
    const gr = THREE.MathUtils.clamp(
      Math.floor((goalZ - this.minZ) / this.cellSize),
      0,
      this.rows - 1
    );
    const startIdx = gr * this.cols + gc;
    this.cost[startIdx] = 0;

    let head = 0;
    let tail = 0;
    this.queue[tail++] = startIdx;

    const dCols = [1, -1, 0, 0, 1, -1, 1, -1];
    const dRows = [0, 0, 1, -1, 1, 1, -1, -1];
    const dStep = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];

    while (head < tail) {
      const cur = this.queue[head++];
      const curCol = cur % this.cols;
      const curRow = Math.floor(cur / this.cols);
      const curCost = this.cost[cur];

      for (let k = 0; k < 8; k++) {
        const nc = curCol + dCols[k];
        const nr = curRow + dRows[k];
        if (nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows) continue;
        const nIdx = nr * this.cols + nc;
        if (this.blocked[nIdx]) continue;
        const newCost = curCost + dStep[k];
        if (newCost + 1e-4 < this.cost[nIdx]) {
          this.cost[nIdx] = newCost;
          this.queue[tail++] = nIdx;
        }
      }
    }

    // Compute gradient flow vectors
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const idx = r * this.cols + c;
        if (this.blocked[idx] || this.cost[idx] > 1e8) continue;

        let bestCost = this.cost[idx];
        let bx = 0;
        let bz = 0;
        for (let k = 0; k < 8; k++) {
          const nc = c + dCols[k];
          const nr = r + dRows[k];
          if (nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows) continue;
          const nCost = this.cost[nr * this.cols + nc];
          if (nCost < bestCost) {
            bestCost = nCost;
            bx = dCols[k];
            bz = dRows[k];
          }
        }
        const len = Math.hypot(bx, bz);
        if (len > 1e-5) {
          this.dirX[idx] = bx / len;
          this.dirZ[idx] = bz / len;
        }
      }
    }
  }

  sampleDirection(worldX: number, worldZ: number, out: THREE.Vector3): THREE.Vector3 {
    const c = THREE.MathUtils.clamp(
      Math.floor((worldX - this.minX) / this.cellSize),
      0,
      this.cols - 1
    );
    const r = THREE.MathUtils.clamp(
      Math.floor((worldZ - this.minZ) / this.cellSize),
      0,
      this.rows - 1
    );
    const idx = r * this.cols + c;
    out.set(this.dirX[idx], 0, this.dirZ[idx]);
    return out;
  }
}

export class CrowdAvoidanceSolver implements Disposable {
  readonly agents: CrowdAgent[] = [];
  readonly obstacles: StaticSegmentObstacle[] = [];

  private readonly cellSize: number;
  private readonly timeHorizon: number;
  private readonly obstacleHorizon: number;
  private readonly separationWeight: number;
  private readonly cohesionWeight: number;
  private readonly alignmentWeight: number;
  private readonly is3D: boolean;

  private readonly hashBuckets = new Map<number, number[]>();
  private readonly neighborScratch: number[] = [];
  private readonly newVelocities: Float32Array;
  private readonly maxAgents: number;

  constructor(options?: CrowdSolverOptions) {
    this.maxAgents = Math.max(16, options?.maxAgents ?? 512);
    this.cellSize = Math.max(0.5, options?.cellSize ?? 2.5);
    this.timeHorizon = options?.timeHorizon ?? 1.6;
    this.obstacleHorizon = options?.obstacleHorizon ?? 1.0;
    this.separationWeight = options?.separationWeight ?? 2.2;
    this.cohesionWeight = options?.cohesionWeight ?? 0.25;
    this.alignmentWeight = options?.alignmentWeight ?? 0.35;
    this.is3D = options?.is3D ?? false;
    this.newVelocities = new Float32Array(this.maxAgents * 3);
  }

  addAgent(
    position: THREE.Vector3,
    options?: Partial<Omit<CrowdAgent, 'id' | 'position'>>
  ): CrowdAgent {
    const id = this.agents.length;
    const agent: CrowdAgent = {
      id,
      position: position.clone(),
      velocity: options?.velocity?.clone() ?? new THREE.Vector3(),
      preferredVelocity: options?.preferredVelocity?.clone() ?? new THREE.Vector3(),
      radius: options?.radius ?? 0.45,
      maxSpeed: options?.maxSpeed ?? 4.5,
      maxAccel: options?.maxAccel ?? 14.0,
      groupId: options?.groupId ?? 0,
      active: options?.active ?? true,
    };
    this.agents.push(agent);
    return agent;
  }

  addObstacleSegment(ax: number, az: number, bx: number, bz: number): void {
    this.obstacles.push({ ax, az, bx, bz });
  }

  private cellHash(cx: number, cz: number): number {
    return ((cx * 73856093) ^ (cz * 19349663)) | 0;
  }

  private rebuildSpatialHash(): void {
    for (const bucket of this.hashBuckets.values()) {
      bucket.length = 0;
    }
    const invCell = 1 / this.cellSize;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.active) continue;
      const cx = Math.floor(a.position.x * invCell);
      const cz = Math.floor(a.position.z * invCell);
      const key = this.cellHash(cx, cz);
      let bucket = this.hashBuckets.get(key);
      if (!bucket) {
        bucket = [];
        this.hashBuckets.set(key, bucket);
      }
      bucket.push(i);
    }
  }

  private gatherNeighbors(agentIdx: number, searchRadius: number): void {
    this.neighborScratch.length = 0;
    const a = this.agents[agentIdx];
    const invCell = 1 / this.cellSize;
    const span = Math.ceil(searchRadius * invCell);
    const cx = Math.floor(a.position.x * invCell);
    const cz = Math.floor(a.position.z * invCell);

    for (let dz = -span; dz <= span; dz++) {
      for (let dx = -span; dx <= span; dx++) {
        const bucket = this.hashBuckets.get(this.cellHash(cx + dx, cz + dz));
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const otherIdx = bucket[k];
          if (otherIdx !== agentIdx) {
            this.neighborScratch.push(otherIdx);
          }
        }
      }
    }
  }

  step(dt: number, flowField?: GridFlowField): void {
    const clampedDt = Math.min(dt, 0.05);
    if (clampedDt <= 0 || this.agents.length === 0) return;

    this.rebuildSpatialHash();
    const invTau = 1 / Math.max(0.1, this.timeHorizon);
    const invObsTau = 1 / Math.max(0.05, this.obstacleHorizon);

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.active) continue;

      let prefX = a.preferredVelocity.x;
      let prefY = this.is3D ? a.preferredVelocity.y : 0;
      let prefZ = a.preferredVelocity.z;

      if (flowField && prefX * prefX + prefZ * prefZ < 1e-4) {
        const c = THREE.MathUtils.clamp(
          Math.floor((a.position.x - flowField.minX) / flowField.cellSize),
          0,
          flowField.cols - 1
        );
        const r = THREE.MathUtils.clamp(
          Math.floor((a.position.z - flowField.minZ) / flowField.cellSize),
          0,
          flowField.rows - 1
        );
        const dummy = { x: 0, z: 0 };
        const dir = new THREE.Vector3();
        flowField.sampleDirection(
          flowField.minX + (c + 0.5) * flowField.cellSize,
          flowField.minZ + (r + 0.5) * flowField.cellSize,
          dir
        );
        void dummy;
        prefX = dir.x * a.maxSpeed;
        prefZ = dir.z * a.maxSpeed;
      }

      let desX = prefX;
      let desY = prefY;
      let desZ = prefZ;

      const queryDist = Math.max(this.cellSize, a.radius * 2 + a.maxSpeed * this.timeHorizon);
      this.gatherNeighbors(i, queryDist);

      let cohX = 0;
      let cohZ = 0;
      let aliX = 0;
      let aliZ = 0;
      let groupCount = 0;

      for (let n = 0; n < this.neighborScratch.length; n++) {
        const b = this.agents[this.neighborScratch[n]];
        const rx = b.position.x - a.position.x;
        const ry = this.is3D ? b.position.y - a.position.y : 0;
        const rz = b.position.z - a.position.z;
        const distSq = rx * rx + ry * ry + rz * rz;
        const combinedR = a.radius + b.radius;

        if (b.groupId === a.groupId && distSq < queryDist * queryDist) {
          cohX += b.position.x;
          cohZ += b.position.z;
          aliX += b.velocity.x;
          aliZ += b.velocity.z;
          groupCount++;
        }

        if (distSq > queryDist * queryDist) continue;
        const dist = Math.sqrt(distSq);

        // Reciprocal Velocity Obstacle (ORCA-style half-plane projection)
        const rvx = a.velocity.x - b.velocity.x;
        const rvy = this.is3D ? a.velocity.y - b.velocity.y : 0;
        const rvz = a.velocity.z - b.velocity.z;

        const wX = rvx - rx * invTau;
        const wY = this.is3D ? rvy - ry * invTau : 0;
        const wZ = rvz - rz * invTau;
        const wLen = Math.hypot(wX, wY, wZ);
        const cutoffRadius = combinedR * invTau;

        if (dist < combinedR) {
          // Immediate overlap separation + tangent yield
          const pen = combinedR - dist;
          const nx = dist > 1e-5 ? -rx / dist : 1;
          const ny = this.is3D && dist > 1e-5 ? -ry / dist : 0;
          const nz = dist > 1e-5 ? -rz / dist : 0;
          desX += nx * pen * this.separationWeight * 6;
          desY += ny * pen * this.separationWeight * 6;
          desZ += nz * pen * this.separationWeight * 6;
        } else if (wLen < cutoffRadius && dist > 1e-5) {
          // Project relative velocity outside truncated velocity obstacle cone
          const nx = wLen > 1e-5 ? wX / wLen : -rx / dist;
          const ny = this.is3D && wLen > 1e-5 ? wY / wLen : 0;
          const nz = wLen > 1e-5 ? wZ / wLen : -rz / dist;
          const uMag = (cutoffRadius - wLen) * 0.5 * this.separationWeight;

          // Right-hand passing bias to break symmetric head-on deadlock
          const sideX = -rz / dist;
          const sideZ = rx / dist;
          desX += nx * uMag + sideX * uMag * 0.25;
          desY += ny * uMag;
          desZ += nz * uMag + sideZ * uMag * 0.25;
        }
      }

      if (groupCount > 0) {
        const invG = 1 / groupCount;
        const cx = cohX * invG - a.position.x;
        const cz = cohZ * invG - a.position.z;
        desX += cx * this.cohesionWeight + (aliX * invG - a.velocity.x) * this.alignmentWeight;
        desZ += cz * this.cohesionWeight + (aliZ * invG - a.velocity.z) * this.alignmentWeight;
      }

      // Static line-segment obstacle avoidance
      for (let o = 0; o < this.obstacles.length; o++) {
        const obs = this.obstacles[o];
        const abx = obs.bx - obs.ax;
        const abz = obs.bz - obs.az;
        const lenSq = abx * abx + abz * abz;
        if (lenSq < 1e-8) continue;
        const apx = a.position.x - obs.ax;
        const apz = a.position.z - obs.az;
        const t = THREE.MathUtils.clamp((apx * abx + apz * abz) / lenSq, 0, 1);
        const cx = obs.ax + abx * t;
        const cz = obs.az + abz * t;
        const dx = a.position.x - cx;
        const dz = a.position.z - cz;
        const d = Math.hypot(dx, dz);
        const safeDist = a.radius + a.maxSpeed * this.obstacleHorizon * 0.35;

        if (d < safeDist && d > 1e-5) {
          const nx = dx / d;
          const nz = dz / d;
          const push = (safeDist - d) * invObsTau * 1.4;
          const vn = desX * nx + desZ * nz;
          if (vn < 0) {
            desX -= nx * vn;
            desZ -= nz * vn;
          }
          desX += nx * push;
          desZ += nz * push;
        }
      }

      // Clamp to maxSpeed and maxAccel
      const desSpeed = Math.hypot(desX, desY, desZ);
      if (desSpeed > a.maxSpeed && desSpeed > 1e-5) {
        const s = a.maxSpeed / desSpeed;
        desX *= s;
        desY *= s;
        desZ *= s;
      }

      const dvx = desX - a.velocity.x;
      const dvy = desY - a.velocity.y;
      const dvz = desZ - a.velocity.z;
      const dvLen = Math.hypot(dvx, dvy, dvz);
      const maxDv = a.maxAccel * clampedDt;
      const scale = dvLen > maxDv && dvLen > 1e-5 ? maxDv / dvLen : 1;

      const base = i * 3;
      this.newVelocities[base] = a.velocity.x + dvx * scale;
      this.newVelocities[base + 1] = a.velocity.y + dvy * scale;
      this.newVelocities[base + 2] = a.velocity.z + dvz * scale;
    }

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.active) continue;
      const base = i * 3;
      a.velocity.set(
        this.newVelocities[base],
        this.newVelocities[base + 1],
        this.newVelocities[base + 2]
      );
      a.position.addScaledVector(a.velocity, clampedDt);
    }
  }

  dispose(): void {
    this.agents.length = 0;
    this.obstacles.length = 0;
    this.hashBuckets.clear();
  }
}
