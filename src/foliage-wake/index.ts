import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';

export const MAX_FOLIAGE_WAKE_ENTITIES = 32;

export interface FoliageWakeOptions {
  maxHeight?: number;
  windStrength?: number;
  windFrequency?: number;
  windDirection?: THREE.Vector2;
  bendStrength?: number;
  springRecovery?: number;
}

export class FoliageWakeController implements Disposable {
  private readonly entityPositions: THREE.Vector4[] = [];
  private readonly entityVelocities: THREE.Vector4[] = [];
  private readonly uniforms: {
    uFoliageTime: { value: number };
    uFoliageMaxHeight: { value: number };
    uWindStrength: { value: number };
    uWindFrequency: { value: number };
    uWindDirection: { value: THREE.Vector2 };
    uWakeBendStrength: { value: number };
    uWakeEntities: { value: THREE.Vector4[] };
    uWakeVelocities: { value: THREE.Vector4[] };
  };
  private readonly activeFlags = new Uint8Array(MAX_FOLIAGE_WAKE_ENTITIES);
  private readonly springOffsets: Float32Array;
  private readonly springRecovery: number;

  constructor(options?: FoliageWakeOptions) {
    for (let i = 0; i < MAX_FOLIAGE_WAKE_ENTITIES; i++) {
      this.entityPositions.push(new THREE.Vector4(0, -9999, 0, 0));
      this.entityVelocities.push(new THREE.Vector4(0, 0, 0, 0));
    }
    this.springOffsets = new Float32Array(MAX_FOLIAGE_WAKE_ENTITIES);
    this.springRecovery = options?.springRecovery ?? 4.5;

    this.uniforms = {
      uFoliageTime: { value: 0 },
      uFoliageMaxHeight: { value: options?.maxHeight ?? 1.2 },
      uWindStrength: { value: options?.windStrength ?? 0.22 },
      uWindFrequency: { value: options?.windFrequency ?? 1.8 },
      uWindDirection: {
        value: options?.windDirection?.clone().normalize() ?? new THREE.Vector2(0.85, 0.52),
      },
      uWakeBendStrength: { value: options?.bendStrength ?? 1.15 },
      uWakeEntities: { value: this.entityPositions },
      uWakeVelocities: { value: this.entityVelocities },
    };
  }

  patchMaterial(material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial): void {
    const prevCompile = material.onBeforeCompile;
    const uniforms = this.uniforms;

    material.onBeforeCompile = (shader, renderer) => {
      if (prevCompile) prevCompile(shader, renderer);
      Object.assign(shader.uniforms, uniforms);

      shader.vertexShader =
        `
        uniform float uFoliageTime;
        uniform float uFoliageMaxHeight;
        uniform float uWindStrength;
        uniform float uWindFrequency;
        uniform vec2 uWindDirection;
        uniform float uWakeBendStrength;
        uniform vec4 uWakeEntities[${MAX_FOLIAGE_WAKE_ENTITIES}];
        uniform vec4 uWakeVelocities[${MAX_FOLIAGE_WAKE_ENTITIES}];
        ` + shader.vertexShader;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        float hNorm = clamp(transformed.y / max(0.001, uFoliageMaxHeight), 0.0, 1.0);
        float hWeight = hNorm * hNorm;

        #ifdef USE_INSTANCING
          vec4 instWorldPos = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        #else
          vec4 instWorldPos = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        #endif

        float gustPhase = dot(instWorldPos.xz, uWindDirection) * 0.65 - uFoliageTime * uWindFrequency;
        float gust = sin(gustPhase) * 0.65 + sin(gustPhase * 2.13 + instWorldPos.x * 0.4) * 0.35;
        vec2 windDisp = uWindDirection * gust * uWindStrength * hWeight;
        transformed.x += windDisp.x;
        transformed.z += windDisp.y;

        vec2 wakeDisp = vec2(0.0);
        for (int i = 0; i < ${MAX_FOLIAGE_WAKE_ENTITIES}; i++) {
          vec4 ent = uWakeEntities[i];
          if (ent.w <= 0.001) continue;
          vec2 deltaXZ = instWorldPos.xz - ent.xz;
          float d = length(deltaXZ);
          if (d < ent.w) {
            float pushFactor = (1.0 - d / ent.w);
            pushFactor = pushFactor * pushFactor;
            vec2 pushDir = d > 0.001 ? deltaXZ / d : vec2(1.0, 0.0);
            float osc = 1.0 + 0.18 * sin(uFoliageTime * 11.0 - d * 3.0) * uWakeVelocities[i].w;
            wakeDisp += pushDir * pushFactor * uWakeBendStrength * osc;
          }
        }
        transformed.x += wakeDisp.x * hWeight;
        transformed.z += wakeDisp.y * hWeight;
        transformed.y -= min(0.45 * uFoliageMaxHeight, length(wakeDisp) * 0.35) * hWeight;
        `
      );
    };
    material.needsUpdate = true;
  }

  setEntity(
    index: number,
    worldPosition: THREE.Vector3,
    radius: number,
    velocity?: THREE.Vector3
  ): void {
    if (index < 0 || index >= MAX_FOLIAGE_WAKE_ENTITIES) return;
    this.entityPositions[index].set(worldPosition.x, worldPosition.y, worldPosition.z, Math.max(0, radius));
    const speed = velocity ? velocity.length() : 0;
    this.entityVelocities[index].set(
      velocity ? velocity.x : 0,
      velocity ? velocity.y : 0,
      velocity ? velocity.z : 0,
      THREE.MathUtils.clamp(speed * 0.25, 0, 1.5)
    );
    this.activeFlags[index] = radius > 0 ? 1 : 0;
    if (speed > 0.1) {
      this.springOffsets[index] = 1;
    }
  }

  clearEntity(index: number): void {
    if (index < 0 || index >= MAX_FOLIAGE_WAKE_ENTITIES) return;
    this.entityPositions[index].set(0, -9999, 0, 0);
    this.entityVelocities[index].set(0, 0, 0, 0);
    this.activeFlags[index] = 0;
  }

  update(dt: number, windStrength?: number): void {
    this.uniforms.uFoliageTime.value += dt;
    if (windStrength !== undefined) {
      this.uniforms.uWindStrength.value = windStrength;
    }
    for (let i = 0; i < MAX_FOLIAGE_WAKE_ENTITIES; i++) {
      if (this.springOffsets[i] > 0) {
        this.springOffsets[i] = Math.max(0, this.springOffsets[i] - this.springRecovery * dt);
        this.entityVelocities[i].w = Math.max(this.entityVelocities[i].w * 0.94, this.springOffsets[i]);
      }
    }
  }

  dispose(): void {
    for (let i = 0; i < MAX_FOLIAGE_WAKE_ENTITIES; i++) {
      this.clearEntity(i);
    }
  }
}
