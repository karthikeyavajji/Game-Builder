import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';

export interface FluidGrid2DOptions {
  cols: number;
  rows: number;
  cellSize?: number;
  originX?: number;
  originY?: number;
  diffusion?: number;
  viscosity?: number;
  buoyancy?: number;
  ambientTemp?: number;
  vorticityStrength?: number;
  dissipation?: number;
  iterations?: number;
}

export class FluidPlumeGrid2D implements Disposable {
  public readonly cols: number;
  public readonly rows: number;
  public readonly cellSize: number;
  public readonly originX: number;
  public readonly originY: number;
  public diffusion: number;
  public viscosity: number;
  public buoyancy: number;
  public ambientTemp: number;
  public vorticityStrength: number;
  public dissipation: number;
  public iterations: number;

  private readonly totalCells: number;
  private u: Float32Array;
  private uPrev: Float32Array;
  private v: Float32Array;
  private vPrev: Float32Array;
  private density: Float32Array;
  private densityPrev: Float32Array;
  private temp: Float32Array;
  private tempPrev: Float32Array;
  private readonly div: Float32Array;
  private readonly pressure: Float32Array;
  private readonly curl: Float32Array;

  constructor(options: FluidGrid2DOptions) {
    this.cols = Math.max(4, Math.floor(options.cols));
    this.rows = Math.max(4, Math.floor(options.rows));
    this.cellSize = Math.max(1e-3, options.cellSize ?? 1.0);
    this.originX = options.originX ?? 0;
    this.originY = options.originY ?? 0;
    this.diffusion = Math.max(0, options.diffusion ?? 0.0002);
    this.viscosity = Math.max(0, options.viscosity ?? 0.0001);
    this.buoyancy = options.buoyancy ?? 1.4;
    this.ambientTemp = options.ambientTemp ?? 0;
    this.vorticityStrength = Math.max(0, options.vorticityStrength ?? 1.2);
    this.dissipation = THREE.MathUtils.clamp(options.dissipation ?? 0.992, 0.5, 1.0);
    this.iterations = Math.max(2, Math.floor(options.iterations ?? 10));

    this.totalCells = this.cols * this.rows;
    this.u = new Float32Array(this.totalCells);
    this.uPrev = new Float32Array(this.totalCells);
    this.v = new Float32Array(this.totalCells);
    this.vPrev = new Float32Array(this.totalCells);
    this.density = new Float32Array(this.totalCells);
    this.densityPrev = new Float32Array(this.totalCells);
    this.temp = new Float32Array(this.totalCells);
    this.tempPrev = new Float32Array(this.totalCells);
    this.div = new Float32Array(this.totalCells);
    this.pressure = new Float32Array(this.totalCells);
    this.curl = new Float32Array(this.totalCells);
  }

  public addSource(
    worldX: number,
    worldY: number,
    radiusWorld: number,
    densityAmount: number,
    tempAmount: number,
    velX = 0,
    velY = 0
  ): void {
    const cx = (worldX - this.originX) / this.cellSize;
    const cy = (worldY - this.originY) / this.cellSize;
    const rCells = Math.max(0.5, radiusWorld / this.cellSize);
    const rSq = rCells * rCells;

    const minX = Math.max(1, Math.floor(cx - rCells));
    const maxX = Math.min(this.cols - 2, Math.ceil(cx + rCells));
    const minY = Math.max(1, Math.floor(cy - rCells));
    const maxY = Math.min(this.rows - 2, Math.ceil(cy + rCells));

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const distSq = dx * dx + dy * dy;
        if (distSq > rSq) continue;
        const w = 1 - Math.sqrt(distSq) / rCells;
        const idx = y * this.cols + x;
        this.density[idx] += densityAmount * w;
        this.temp[idx] += tempAmount * w;
        this.u[idx] += velX * w;
        this.v[idx] += velY * w;
      }
    }
  }

  public step(dt: number): void {
    const h = Math.min(0.05, Math.max(1e-4, dt));
    const N = this.cols;
    const M = this.rows;

    // 1. Buoyancy & Vorticity Confinement
    for (let y = 1; y < M - 1; y++) {
      const row = y * N;
      for (let x = 1; x < N - 1; x++) {
        const idx = row + x;
        const dvdx = (this.v[idx + 1] - this.v[idx - 1]) * 0.5;
        const dudy = (this.u[idx + N] - this.u[idx - N]) * 0.5;
        this.curl[idx] = dvdx - dudy;
      }
    }

    for (let y = 1; y < M - 1; y++) {
      const row = y * N;
      for (let x = 1; x < N - 1; x++) {
        const idx = row + x;
        this.v[idx] += (this.temp[idx] - this.ambientTemp) * this.buoyancy * h;

        if (this.vorticityStrength > 0) {
          const dwDx = (Math.abs(this.curl[idx + 1]) - Math.abs(this.curl[idx - 1])) * 0.5;
          const dwDy = (Math.abs(this.curl[idx + N]) - Math.abs(this.curl[idx - N])) * 0.5;
          const len = Math.hypot(dwDx, dwDy) + 1e-6;
          const nx = dwDx / len;
          const ny = dwDy / len;
          const w = this.curl[idx];
          this.u[idx] += (ny * w) * this.vorticityStrength * h;
          this.v[idx] += (-nx * w) * this.vorticityStrength * h;
        }
      }
    }

    // 2. Velocity diffuse -> project -> advect -> project
    [this.uPrev, this.u] = [this.u, this.uPrev];
    [this.vPrev, this.v] = [this.v, this.vPrev];
    this.diffuse(1, this.u, this.uPrev, this.viscosity, h);
    this.diffuse(2, this.v, this.vPrev, this.viscosity, h);
    this.project(this.u, this.v, this.pressure, this.div);

    [this.uPrev, this.u] = [this.u, this.uPrev];
    [this.vPrev, this.v] = [this.v, this.vPrev];
    this.advect(1, this.u, this.uPrev, this.uPrev, this.vPrev, h);
    this.advect(2, this.v, this.vPrev, this.uPrev, this.vPrev, h);
    this.project(this.u, this.v, this.pressure, this.div);

    // 3. Density & temperature diffuse -> advect -> dissipate
    [this.densityPrev, this.density] = [this.density, this.densityPrev];
    [this.tempPrev, this.temp] = [this.temp, this.tempPrev];
    this.diffuse(0, this.density, this.densityPrev, this.diffusion, h);
    this.diffuse(0, this.temp, this.tempPrev, this.diffusion, h);

    [this.densityPrev, this.density] = [this.density, this.densityPrev];
    [this.tempPrev, this.temp] = [this.temp, this.tempPrev];
    this.advect(0, this.density, this.densityPrev, this.u, this.v, h);
    this.advect(0, this.temp, this.tempPrev, this.u, this.v, h);

    const decay = Math.pow(this.dissipation, h * 60);
    for (let i = 0; i < this.totalCells; i++) {
      this.density[i] *= decay;
      this.temp[i] *= decay;
    }
  }

  public sampleDensity(worldX: number, worldY: number): number {
    return this.sampleScalarBilinear(this.density, worldX, worldY);
  }

  public sampleTemperature(worldX: number, worldY: number): number {
    return this.sampleScalarBilinear(this.temp, worldX, worldY);
  }

  public sampleVelocity(worldX: number, worldY: number, out: THREE.Vector2 = new THREE.Vector2()): THREE.Vector2 {
    out.set(this.sampleScalarBilinear(this.u, worldX, worldY), this.sampleScalarBilinear(this.v, worldX, worldY));
    return out;
  }

  private sampleScalarBilinear(field: Float32Array, worldX: number, worldY: number): number {
    const gx = THREE.MathUtils.clamp((worldX - this.originX) / this.cellSize - 0.5, 0, this.cols - 1.001);
    const gy = THREE.MathUtils.clamp((worldY - this.originY) / this.cellSize - 0.5, 0, this.rows - 1.001);
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const x1 = Math.min(this.cols - 1, x0 + 1);
    const y1 = Math.min(this.rows - 1, y0 + 1);
    const tx = gx - x0;
    const ty = gy - y0;

    const c00 = field[y0 * this.cols + x0];
    const c10 = field[y0 * this.cols + x1];
    const c01 = field[y1 * this.cols + x0];
    const c11 = field[y1 * this.cols + x1];
    return (c00 * (1 - tx) + c10 * tx) * (1 - ty) + (c01 * (1 - tx) + c11 * tx) * ty;
  }

  private setBounds(b: number, x: Float32Array): void {
    const N = this.cols;
    const M = this.rows;
    for (let i = 1; i < N - 1; i++) {
      x[i] = b === 2 ? -x[N + i] : x[N + i];
      x[(M - 1) * N + i] = b === 2 ? -x[(M - 2) * N + i] : x[(M - 2) * N + i];
    }
    for (let j = 1; j < M - 1; j++) {
      x[j * N] = b === 1 ? -x[j * N + 1] : x[j * N + 1];
      x[j * N + N - 1] = b === 1 ? -x[j * N + N - 2] : x[j * N + N - 2];
    }
    x[0] = 0.5 * (x[1] + x[N]);
    x[N - 1] = 0.5 * (x[N - 2] + x[2 * N - 1]);
    x[(M - 1) * N] = 0.5 * (x[(M - 2) * N] + x[(M - 1) * N + 1]);
    x[M * N - 1] = 0.5 * (x[M * N - 2] + x[(M - 1) * N - 1]);
  }

  private diffuse(b: number, x: Float32Array, x0: Float32Array, diff: number, dt: number): void {
    const N = this.cols;
    const M = this.rows;
    const a = dt * diff * (N - 2) * (M - 2);
    if (a <= 1e-8) {
      x.set(x0);
      this.setBounds(b, x);
      return;
    }
    const invC = 1 / (1 + 4 * a);
    for (let k = 0; k < this.iterations; k++) {
      for (let y = 1; y < M - 1; y++) {
        const row = y * N;
        for (let xIdx = 1; xIdx < N - 1; xIdx++) {
          const i = row + xIdx;
          x[i] = (x0[i] + a * (x[i - 1] + x[i + 1] + x[i - N] + x[i + N])) * invC;
        }
      }
      this.setBounds(b, x);
    }
  }

  private advect(b: number, d: Float32Array, d0: Float32Array, uField: Float32Array, vField: Float32Array, dt: number): void {
    const N = this.cols;
    const M = this.rows;
    const dtScale = dt / this.cellSize;
    const maxX = N - 1.5;
    const maxY = M - 1.5;

    for (let y = 1; y < M - 1; y++) {
      const row = y * N;
      for (let x = 1; x < N - 1; x++) {
        const idx = row + x;
        const px = THREE.MathUtils.clamp(x - dtScale * uField[idx], 0.5, maxX);
        const py = THREE.MathUtils.clamp(y - dtScale * vField[idx], 0.5, maxY);
        const i0 = Math.floor(px);
        const j0 = Math.floor(py);
        const s1 = px - i0;
        const s0 = 1 - s1;
        const t1 = py - j0;
        const t0 = 1 - t1;
        d[idx] =
          s0 * (t0 * d0[j0 * N + i0] + t1 * d0[(j0 + 1) * N + i0]) +
          s1 * (t0 * d0[j0 * N + i0 + 1] + t1 * d0[(j0 + 1) * N + i0 + 1]);
      }
    }
    this.setBounds(b, d);
  }

  private project(uField: Float32Array, vField: Float32Array, p: Float32Array, div: Float32Array): void {
    const N = this.cols;
    const M = this.rows;
    for (let y = 1; y < M - 1; y++) {
      const row = y * N;
      for (let x = 1; x < N - 1; x++) {
        const i = row + x;
        div[i] = -0.5 * (uField[i + 1] - uField[i - 1] + vField[i + N] - vField[i - N]);
        p[i] = 0;
      }
    }
    this.setBounds(0, div);
    this.setBounds(0, p);

    for (let k = 0; k < this.iterations; k++) {
      for (let y = 1; y < M - 1; y++) {
        const row = y * N;
        for (let x = 1; x < N - 1; x++) {
          const i = row + x;
          p[i] = (div[i] + p[i - 1] + p[i + 1] + p[i - N] + p[i + N]) * 0.25;
        }
      }
      this.setBounds(0, p);
    }

    for (let y = 1; y < M - 1; y++) {
      const row = y * N;
      for (let x = 1; x < N - 1; x++) {
        const i = row + x;
        uField[i] -= 0.5 * (p[i + 1] - p[i - 1]);
        vField[i] -= 0.5 * (p[i + N] - p[i - N]);
      }
    }
    this.setBounds(1, uField);
    this.setBounds(2, vField);
  }

  public clear(): void {
    this.u.fill(0);
    this.v.fill(0);
    this.density.fill(0);
    this.temp.fill(this.ambientTemp);
  }

  public dispose(): void {
    this.clear();
  }
}

export interface FluidGrid3DOptions {
  nx: number;
  ny: number;
  nz: number;
  cellSize?: number;
  origin?: THREE.Vector3;
  diffusion?: number;
  viscosity?: number;
  buoyancy?: number;
  ambientTemp?: number;
  vorticityStrength?: number;
  dissipation?: number;
  iterations?: number;
}

export class FluidPlumeGrid3D implements Disposable {
  public readonly nx: number;
  public readonly ny: number;
  public readonly nz: number;
  public readonly cellSize: number;
  public readonly origin = new THREE.Vector3();
  public diffusion: number;
  public viscosity: number;
  public buoyancy: number;
  public ambientTemp: number;
  public vorticityStrength: number;
  public dissipation: number;
  public iterations: number;

  private readonly sliceStride: number;
  private readonly totalCells: number;
  private vx: Float32Array;
  private vxPrev: Float32Array;
  private vy: Float32Array;
  private vyPrev: Float32Array;
  private vz: Float32Array;
  private vzPrev: Float32Array;
  private density: Float32Array;
  private densityPrev: Float32Array;
  private temp: Float32Array;
  private tempPrev: Float32Array;
  private readonly div: Float32Array;
  private readonly pressure: Float32Array;
  private readonly curlX: Float32Array;
  private readonly curlY: Float32Array;
  private readonly curlZ: Float32Array;

  constructor(options: FluidGrid3DOptions) {
    this.nx = Math.max(4, Math.floor(options.nx));
    this.ny = Math.max(4, Math.floor(options.ny));
    this.nz = Math.max(4, Math.floor(options.nz));
    this.cellSize = Math.max(1e-3, options.cellSize ?? 1.0);
    if (options.origin) this.origin.copy(options.origin);
    this.diffusion = Math.max(0, options.diffusion ?? 0.0002);
    this.viscosity = Math.max(0, options.viscosity ?? 0.0001);
    this.buoyancy = options.buoyancy ?? 1.5;
    this.ambientTemp = options.ambientTemp ?? 0;
    this.vorticityStrength = Math.max(0, options.vorticityStrength ?? 1.0);
    this.dissipation = THREE.MathUtils.clamp(options.dissipation ?? 0.99, 0.5, 1.0);
    this.iterations = Math.max(2, Math.floor(options.iterations ?? 8));

    this.sliceStride = this.nx * this.ny;
    this.totalCells = this.nx * this.ny * this.nz;

    this.vx = new Float32Array(this.totalCells);
    this.vxPrev = new Float32Array(this.totalCells);
    this.vy = new Float32Array(this.totalCells);
    this.vyPrev = new Float32Array(this.totalCells);
    this.vz = new Float32Array(this.totalCells);
    this.vzPrev = new Float32Array(this.totalCells);
    this.density = new Float32Array(this.totalCells);
    this.densityPrev = new Float32Array(this.totalCells);
    this.temp = new Float32Array(this.totalCells);
    this.tempPrev = new Float32Array(this.totalCells);
    this.div = new Float32Array(this.totalCells);
    this.pressure = new Float32Array(this.totalCells);
    this.curlX = new Float32Array(this.totalCells);
    this.curlY = new Float32Array(this.totalCells);
    this.curlZ = new Float32Array(this.totalCells);
  }

  public addSource(
    worldPos: THREE.Vector3,
    radiusWorld: number,
    densityAmount: number,
    tempAmount: number,
    velocity?: THREE.Vector3
  ): void {
    const cx = (worldPos.x - this.origin.x) / this.cellSize;
    const cy = (worldPos.y - this.origin.y) / this.cellSize;
    const cz = (worldPos.z - this.origin.z) / this.cellSize;
    const rCells = Math.max(0.5, radiusWorld / this.cellSize);
    const rSq = rCells * rCells;

    const minX = Math.max(1, Math.floor(cx - rCells));
    const maxX = Math.min(this.nx - 2, Math.ceil(cx + rCells));
    const minY = Math.max(1, Math.floor(cy - rCells));
    const maxY = Math.min(this.ny - 2, Math.ceil(cy + rCells));
    const minZ = Math.max(1, Math.floor(cz - rCells));
    const maxZ = Math.min(this.nz - 2, Math.ceil(cz + rCells));

    const vAddX = velocity?.x ?? 0;
    const vAddY = velocity?.y ?? 0;
    const vAddZ = velocity?.z ?? 0;

    for (let z = minZ; z <= maxZ; z++) {
      for (let y = minY; y <= maxY; y++) {
        const base = z * this.sliceStride + y * this.nx;
        for (let x = minX; x <= maxX; x++) {
          const dx = x + 0.5 - cx;
          const dy = y + 0.5 - cy;
          const dz = z + 0.5 - cz;
          const distSq = dx * dx + dy * dy + dz * dz;
          if (distSq > rSq) continue;
          const w = 1 - Math.sqrt(distSq) / rCells;
          const idx = base + x;
          this.density[idx] += densityAmount * w;
          this.temp[idx] += tempAmount * w;
          this.vx[idx] += vAddX * w;
          this.vy[idx] += vAddY * w;
          this.vz[idx] += vAddZ * w;
        }
      }
    }
  }

  public step(dt: number): void {
    const h = Math.min(0.05, Math.max(1e-4, dt));
    const nx = this.nx;
    const ny = this.ny;
    const nz = this.nz;
    const S = this.sliceStride;

    // 1. Thermal buoyancy along +Y & 3D curl computation
    for (let z = 1; z < nz - 1; z++) {
      for (let y = 1; y < ny - 1; y++) {
        const base = z * S + y * nx;
        for (let x = 1; x < nx - 1; x++) {
          const i = base + x;
          this.vy[i] += (this.temp[i] - this.ambientTemp) * this.buoyancy * h;

          const dwzDy = (this.vz[i + nx] - this.vz[i - nx]) * 0.5;
          const dwyDz = (this.vy[i + S] - this.vy[i - S]) * 0.5;
          const dwxDz = (this.vx[i + S] - this.vx[i - S]) * 0.5;
          const dwzDx = (this.vz[i + 1] - this.vz[i - 1]) * 0.5;
          const dwyDx = (this.vy[i + 1] - this.vy[i - 1]) * 0.5;
          const dwxDy = (this.vx[i + nx] - this.vx[i - nx]) * 0.5;

          this.curlX[i] = dwzDy - dwyDz;
          this.curlY[i] = dwxDz - dwzDx;
          this.curlZ[i] = dwyDx - dwxDy;
        }
      }
    }

    if (this.vorticityStrength > 0) {
      for (let z = 2; z < nz - 2; z++) {
        for (let y = 2; y < ny - 2; y++) {
          const base = z * S + y * nx;
          for (let x = 2; x < nx - 2; x++) {
            const i = base + x;
            const cMagP_x = Math.hypot(this.curlX[i + 1], this.curlY[i + 1], this.curlZ[i + 1]);
            const cMagM_x = Math.hypot(this.curlX[i - 1], this.curlY[i - 1], this.curlZ[i - 1]);
            const cMagP_y = Math.hypot(this.curlX[i + nx], this.curlY[i + nx], this.curlZ[i + nx]);
            const cMagM_y = Math.hypot(this.curlX[i - nx], this.curlY[i - nx], this.curlZ[i - nx]);
            const cMagP_z = Math.hypot(this.curlX[i + S], this.curlY[i + S], this.curlZ[i + S]);
            const cMagM_z = Math.hypot(this.curlX[i - S], this.curlY[i - S], this.curlZ[i - S]);

            const gx = (cMagP_x - cMagM_x) * 0.5;
            const gy = (cMagP_y - cMagM_y) * 0.5;
            const gz = (cMagP_z - cMagM_z) * 0.5;
            const gLen = Math.hypot(gx, gy, gz) + 1e-6;
            const nxx = gx / gLen;
            const nyy = gy / gLen;
            const nzz = gz / gLen;

            const wx = this.curlX[i];
            const wy = this.curlY[i];
            const wz = this.curlZ[i];
            this.vx[i] += (nyy * wz - nzz * wy) * this.vorticityStrength * h;
            this.vy[i] += (nzz * wx - nxx * wz) * this.vorticityStrength * h;
            this.vz[i] += (nxx * wy - nyy * wx) * this.vorticityStrength * h;
          }
        }
      }
    }

    // 2. Velocity diffuse -> project -> advect -> project
    [this.vxPrev, this.vx] = [this.vx, this.vxPrev];
    [this.vyPrev, this.vy] = [this.vy, this.vyPrev];
    [this.vzPrev, this.vz] = [this.vz, this.vzPrev];
    this.diffuse(1, this.vx, this.vxPrev, this.viscosity, h);
    this.diffuse(2, this.vy, this.vyPrev, this.viscosity, h);
    this.diffuse(3, this.vz, this.vzPrev, this.viscosity, h);
    this.project(this.vx, this.vy, this.vz, this.pressure, this.div);

    [this.vxPrev, this.vx] = [this.vx, this.vxPrev];
    [this.vyPrev, this.vy] = [this.vy, this.vyPrev];
    [this.vzPrev, this.vz] = [this.vz, this.vzPrev];
    this.advect(1, this.vx, this.vxPrev, this.vxPrev, this.vyPrev, this.vzPrev, h);
    this.advect(2, this.vy, this.vyPrev, this.vxPrev, this.vyPrev, this.vzPrev, h);
    this.advect(3, this.vz, this.vzPrev, this.vxPrev, this.vyPrev, this.vzPrev, h);
    this.project(this.vx, this.vy, this.vz, this.pressure, this.div);

    // 3. Density & temperature diffuse -> advect -> dissipate
    [this.densityPrev, this.density] = [this.density, this.densityPrev];
    [this.tempPrev, this.temp] = [this.temp, this.tempPrev];
    this.diffuse(0, this.density, this.densityPrev, this.diffusion, h);
    this.diffuse(0, this.temp, this.tempPrev, this.diffusion, h);

    [this.densityPrev, this.density] = [this.density, this.densityPrev];
    [this.tempPrev, this.temp] = [this.temp, this.tempPrev];
    this.advect(0, this.density, this.densityPrev, this.vx, this.vy, this.vz, h);
    this.advect(0, this.temp, this.tempPrev, this.vx, this.vy, this.vz, h);

    const decay = Math.pow(this.dissipation, h * 60);
    for (let i = 0; i < this.totalCells; i++) {
      this.density[i] *= decay;
      this.temp[i] *= decay;
    }
  }

  public sampleDensity(worldPos: THREE.Vector3): number {
    return this.sampleScalarTrilinear(this.density, worldPos);
  }

  public sampleTemperature(worldPos: THREE.Vector3): number {
    return this.sampleScalarTrilinear(this.temp, worldPos);
  }

  public sampleVelocity(worldPos: THREE.Vector3, out: THREE.Vector3 = new THREE.Vector3()): THREE.Vector3 {
    out.set(
      this.sampleScalarTrilinear(this.vx, worldPos),
      this.sampleScalarTrilinear(this.vy, worldPos),
      this.sampleScalarTrilinear(this.vz, worldPos)
    );
    return out;
  }

  private sampleScalarTrilinear(field: Float32Array, worldPos: THREE.Vector3): number {
    const gx = THREE.MathUtils.clamp((worldPos.x - this.origin.x) / this.cellSize - 0.5, 0, this.nx - 1.001);
    const gy = THREE.MathUtils.clamp((worldPos.y - this.origin.y) / this.cellSize - 0.5, 0, this.ny - 1.001);
    const gz = THREE.MathUtils.clamp((worldPos.z - this.origin.z) / this.cellSize - 0.5, 0, this.nz - 1.001);
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const z0 = Math.floor(gz);
    const x1 = Math.min(this.nx - 1, x0 + 1);
    const y1 = Math.min(this.ny - 1, y0 + 1);
    const z1 = Math.min(this.nz - 1, z0 + 1);
    const tx = gx - x0;
    const ty = gy - y0;
    const tz = gz - z0;
    const S = this.sliceStride;
    const nx = this.nx;

    const c000 = field[z0 * S + y0 * nx + x0];
    const c100 = field[z0 * S + y0 * nx + x1];
    const c010 = field[z0 * S + y1 * nx + x0];
    const c110 = field[z0 * S + y1 * nx + x1];
    const c001 = field[z1 * S + y0 * nx + x0];
    const c101 = field[z1 * S + y0 * nx + x1];
    const c011 = field[z1 * S + y1 * nx + x0];
    const c111 = field[z1 * S + y1 * nx + x1];

    const c00 = c000 * (1 - tx) + c100 * tx;
    const c10 = c010 * (1 - tx) + c110 * tx;
    const c01 = c001 * (1 - tx) + c101 * tx;
    const c11 = c011 * (1 - tx) + c111 * tx;

    const c0 = c00 * (1 - ty) + c10 * ty;
    const c1 = c01 * (1 - ty) + c11 * ty;
    return c0 * (1 - tz) + c1 * tz;
  }

  private setBounds(b: number, f: Float32Array): void {
    const nx = this.nx;
    const ny = this.ny;
    const nz = this.nz;
    const S = this.sliceStride;

    for (let z = 1; z < nz - 1; z++) {
      for (let x = 1; x < nx - 1; x++) {
        f[z * S + x] = b === 2 ? -f[z * S + nx + x] : f[z * S + nx + x];
        f[z * S + (ny - 1) * nx + x] = b === 2 ? -f[z * S + (ny - 2) * nx + x] : f[z * S + (ny - 2) * nx + x];
      }
      for (let y = 1; y < ny - 1; y++) {
        f[z * S + y * nx] = b === 1 ? -f[z * S + y * nx + 1] : f[z * S + y * nx + 1];
        f[z * S + y * nx + nx - 1] = b === 1 ? -f[z * S + y * nx + nx - 2] : f[z * S + y * nx + nx - 2];
      }
    }
    for (let y = 1; y < ny - 1; y++) {
      for (let x = 1; x < nx - 1; x++) {
        f[y * nx + x] = b === 3 ? -f[S + y * nx + x] : f[S + y * nx + x];
        f[(nz - 1) * S + y * nx + x] = b === 3 ? -f[(nz - 2) * S + y * nx + x] : f[(nz - 2) * S + y * nx + x];
      }
    }
  }

  private diffuse(b: number, x: Float32Array, x0: Float32Array, diff: number, dt: number): void {
    const a = dt * diff * (this.nx - 2) * (this.ny - 2);
    if (a <= 1e-8) {
      x.set(x0);
      this.setBounds(b, x);
      return;
    }
    const nx = this.nx;
    const ny = this.ny;
    const nz = this.nz;
    const S = this.sliceStride;
    const invC = 1 / (1 + 6 * a);
    for (let k = 0; k < this.iterations; k++) {
      for (let z = 1; z < nz - 1; z++) {
        for (let y = 1; y < ny - 1; y++) {
          const base = z * S + y * nx;
          for (let ix = 1; ix < nx - 1; ix++) {
            const i = base + ix;
            x[i] = (x0[i] + a * (x[i - 1] + x[i + 1] + x[i - nx] + x[i + nx] + x[i - S] + x[i + S])) * invC;
          }
        }
      }
      this.setBounds(b, x);
    }
  }

  private advect(
    b: number,
    d: Float32Array,
    d0: Float32Array,
    ux: Float32Array,
    uy: Float32Array,
    uz: Float32Array,
    dt: number
  ): void {
    const nx = this.nx;
    const ny = this.ny;
    const nz = this.nz;
    const S = this.sliceStride;
    const dtScale = dt / this.cellSize;
    const maxX = nx - 1.5;
    const maxY = ny - 1.5;
    const maxZ = nz - 1.5;

    for (let z = 1; z < nz - 1; z++) {
      for (let y = 1; y < ny - 1; y++) {
        const base = z * S + y * nx;
        for (let x = 1; x < nx - 1; x++) {
          const i = base + x;
          const px = THREE.MathUtils.clamp(x - dtScale * ux[i], 0.5, maxX);
          const py = THREE.MathUtils.clamp(y - dtScale * uy[i], 0.5, maxY);
          const pz = THREE.MathUtils.clamp(z - dtScale * uz[i], 0.5, maxZ);

          const x0 = Math.floor(px);
          const y0 = Math.floor(py);
          const z0 = Math.floor(pz);
          const sx1 = px - x0;
          const sx0 = 1 - sx1;
          const sy1 = py - y0;
          const sy0 = 1 - sy1;
          const sz1 = pz - z0;
          const sz0 = 1 - sz1;

          const i000 = z0 * S + y0 * nx + x0;
          const i100 = i000 + 1;
          const i010 = i000 + nx;
          const i110 = i010 + 1;
          const i001 = i000 + S;
          const i101 = i001 + 1;
          const i011 = i001 + nx;
          const i111 = i011 + 1;

          d[i] =
            sz0 *
              (sy0 * (sx0 * d0[i000] + sx1 * d0[i100]) +
                sy1 * (sx0 * d0[i010] + sx1 * d0[i110])) +
            sz1 *
              (sy0 * (sx0 * d0[i001] + sx1 * d0[i101]) +
                sy1 * (sx0 * d0[i011] + sx1 * d0[i111]));
        }
      }
    }
    this.setBounds(b, d);
  }

  private project(
    ux: Float32Array,
    uy: Float32Array,
    uz: Float32Array,
    p: Float32Array,
    div: Float32Array
  ): void {
    const nx = this.nx;
    const ny = this.ny;
    const nz = this.nz;
    const S = this.sliceStride;

    for (let z = 1; z < nz - 1; z++) {
      for (let y = 1; y < ny - 1; y++) {
        const base = z * S + y * nx;
        for (let x = 1; x < nx - 1; x++) {
          const i = base + x;
          div[i] = -0.5 * (ux[i + 1] - ux[i - 1] + uy[i + nx] - uy[i - nx] + uz[i + S] - uz[i - S]);
          p[i] = 0;
        }
      }
    }
    this.setBounds(0, div);
    this.setBounds(0, p);

    for (let k = 0; k < this.iterations; k++) {
      for (let z = 1; z < nz - 1; z++) {
        for (let y = 1; y < ny - 1; y++) {
          const base = z * S + y * nx;
          for (let x = 1; x < nx - 1; x++) {
            const i = base + x;
            p[i] = (div[i] + p[i - 1] + p[i + 1] + p[i - nx] + p[i + nx] + p[i - S] + p[i + S]) / 6;
          }
        }
      }
      this.setBounds(0, p);
    }

    for (let z = 1; z < nz - 1; z++) {
      for (let y = 1; y < ny - 1; y++) {
        const base = z * S + y * nx;
        for (let x = 1; x < nx - 1; x++) {
          const i = base + x;
          ux[i] -= 0.5 * (p[i + 1] - p[i - 1]);
          uy[i] -= 0.5 * (p[i + nx] - p[i - nx]);
          uz[i] -= 0.5 * (p[i + S] - p[i - S]);
        }
      }
    }
    this.setBounds(1, ux);
    this.setBounds(2, uy);
    this.setBounds(3, uz);
  }

  public clear(): void {
    this.vx.fill(0);
    this.vy.fill(0);
    this.vz.fill(0);
    this.density.fill(0);
    this.temp.fill(this.ambientTemp);
  }

  public dispose(): void {
    this.clear();
  }
}
