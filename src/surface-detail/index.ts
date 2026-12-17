import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';

export const MAX_SCORCH_SPHERES = 16;

export interface TriplanarDetailOptions {
  scale?: number;
  strength?: number;
  roughnessVariation?: number;
}

export interface SlopeAccumulationOptions {
  color?: THREE.ColorRepresentation;
  minSlopeY?: number;
  maxSlopeY?: number;
  minAltitude?: number;
  blendStrength?: number;
}

export interface DynamicWetnessOptions {
  wetness?: number;
  puddleThreshold?: number;
  rainIntensity?: number;
  darkenFactor?: number;
}

export interface ImpactScorchOptions {
  scorchColor?: THREE.ColorRepresentation;
  roughnessBoost?: number;
}

export interface SurfaceDetailOptions {
  triplanar?: TriplanarDetailOptions;
  slope?: SlopeAccumulationOptions;
  wetness?: DynamicWetnessOptions;
  scorch?: ImpactScorchOptions;
}

export interface SurfaceDetailHandle extends Disposable {
  setWetness(wetness: number, rainIntensity?: number): void;
  addScorchSphere(index: number, worldCenter: THREE.Vector3, radius: number): void;
  clearScorchSpheres(): void;
  update(time: number): void;
}

export function patchSurfaceDetail(
  material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
  options?: SurfaceDetailOptions
): SurfaceDetailHandle {
  const scorchSpheres: THREE.Vector4[] = [];
  for (let i = 0; i < MAX_SCORCH_SPHERES; i++) {
    scorchSpheres.push(new THREE.Vector4(0, -9999, 0, 0));
  }

  const uniforms = {
    uSdTime: { value: 0 },
    uSdTriScale: { value: options?.triplanar?.scale ?? 3.5 },
    uSdTriStrength: { value: options?.triplanar ? (options.triplanar.strength ?? 0.22) : 0.0 },
    uSdTriRoughVar: { value: options?.triplanar?.roughnessVariation ?? 0.14 },

    uSdSlopeColor: { value: new THREE.Color(options?.slope?.color ?? 0x4b6344) },
    uSdSlopeMinY: { value: options?.slope?.minSlopeY ?? 0.65 },
    uSdSlopeMaxY: { value: options?.slope?.maxSlopeY ?? 0.92 },
    uSdSlopeMinAlt: { value: options?.slope?.minAltitude ?? -1000.0 },
    uSdSlopeBlend: { value: options?.slope ? (options.slope.blendStrength ?? 0.75) : 0.0 },

    uSdWetness: { value: options?.wetness?.wetness ?? 0.0 },
    uSdPuddleThresh: { value: options?.wetness?.puddleThreshold ?? 0.78 },
    uSdRainIntensity: { value: options?.wetness?.rainIntensity ?? 0.0 },
    uSdWetDarken: { value: options?.wetness?.darkenFactor ?? 0.45 },

    uSdScorchColor: { value: new THREE.Color(options?.scorch?.scorchColor ?? 0x161311) },
    uSdScorchSpheres: { value: scorchSpheres },
  };

  const prevCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader =
      `
      varying vec3 vSdWorldPos;
      varying vec3 vSdWorldNormal;
      ` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        vSdWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vSdWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
        `
      );

    shader.fragmentShader =
      `
      uniform float uSdTime;
      uniform float uSdTriScale;
      uniform float uSdTriStrength;
      uniform float uSdTriRoughVar;
      uniform vec3 uSdSlopeColor;
      uniform float uSdSlopeMinY;
      uniform float uSdSlopeMaxY;
      uniform float uSdSlopeMinAlt;
      uniform float uSdSlopeBlend;
      uniform float uSdWetness;
      uniform float uSdPuddleThresh;
      uniform float uSdRainIntensity;
      uniform float uSdWetDarken;
      uniform vec3 uSdScorchColor;
      uniform vec4 uSdScorchSpheres[${MAX_SCORCH_SPHERES}];
      varying vec3 vSdWorldPos;
      varying vec3 vSdWorldNormal;

      float sdHash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float sdNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(sdHash(i), sdHash(i + vec2(1.0, 0.0)), u.x),
          mix(sdHash(i + vec2(0.0, 1.0)), sdHash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float sdTriplanar(vec3 pos, vec3 n, float scale) {
        vec3 w = abs(n);
        w = w / (w.x + w.y + w.z + 0.0001);
        float nx = sdNoise(pos.zy * scale);
        float ny = sdNoise(pos.xz * scale);
        float nz = sdNoise(pos.xy * scale);
        return nx * w.x + ny * w.y + nz * w.z;
      }
      ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `
      #include <color_fragment>
      vec3 sdN = normalize(vSdWorldNormal);
      float sdMicro = sdTriplanar(vSdWorldPos, sdN, uSdTriScale);
      float sdMicroFine = sdTriplanar(vSdWorldPos, sdN, uSdTriScale * 2.7);
      float sdDetail = (sdMicro * 0.65 + sdMicroFine * 0.35) - 0.5;

      if (uSdTriStrength > 0.001) {
        diffuseColor.rgb *= (1.0 + sdDetail * uSdTriStrength);
      }

      if (uSdSlopeBlend > 0.001) {
        float slopeMask = smoothstep(uSdSlopeMinY, uSdSlopeMaxY, sdN.y) * step(uSdSlopeMinAlt, vSdWorldPos.y);
        float accumNoise = smoothstep(0.32, 0.72, sdMicro);
        diffuseColor.rgb = mix(diffuseColor.rgb, uSdSlopeColor, slopeMask * accumNoise * uSdSlopeBlend);
      }

      float sdPuddleMask = 0.0;
      if (uSdWetness > 0.001) {
        float flatMask = smoothstep(uSdPuddleThresh, 0.98, sdN.y);
        float cavity = smoothstep(0.35, 0.65, 1.0 - sdMicro);
        sdPuddleMask = clamp(flatMask * cavity * uSdWetness * 1.4, 0.0, 1.0);
        diffuseColor.rgb *= mix(1.0, 1.0 - uSdWetDarken, clamp(uSdWetness * 0.8 + sdPuddleMask * 0.2, 0.0, 1.0));
      }

      float sdScorchMask = 0.0;
      for (int i = 0; i < ${MAX_SCORCH_SPHERES}; i++) {
        vec4 sp = uSdScorchSpheres[i];
        if (sp.w <= 0.001) continue;
        float d = distance(vSdWorldPos, sp.xyz);
        if (d < sp.w) {
          float sFall = smoothstep(sp.w, sp.w * 0.25, d + sdDetail * sp.w * 0.2);
          sdScorchMask = max(sdScorchMask, sFall);
        }
      }
      if (sdScorchMask > 0.001) {
        diffuseColor.rgb = mix(diffuseColor.rgb, uSdScorchColor, sdScorchMask * 0.88);
      }
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      `
      #include <roughnessmap_fragment>
      roughnessFactor = clamp(roughnessFactor + sdDetail * uSdTriRoughVar, 0.04, 1.0);
      if (uSdWetness > 0.001) {
        float rainRing = 0.0;
        if (uSdRainIntensity > 0.01 && sdPuddleMask > 0.1) {
          vec2 rp = vSdWorldPos.xz * 3.5;
          vec2 rCell = floor(rp);
          vec2 rFract = fract(rp) - 0.5;
          float rSeed = sdHash(rCell);
          float rPhase = fract(uSdTime * 1.4 + rSeed);
          float rDist = length(rFract);
          rainRing = smoothstep(0.03, 0.0, abs(rDist - rPhase * 0.45)) * (1.0 - rPhase) * uSdRainIntensity;
        }
        float wetRough = mix(roughnessFactor, 0.06 + rainRing * 0.15, clamp(uSdWetness * 0.55 + sdPuddleMask * 0.85, 0.0, 1.0));
        roughnessFactor = wetRough;
      }
      if (sdScorchMask > 0.001) {
        roughnessFactor = mix(roughnessFactor, 0.96, sdScorchMask);
      }
      `
    );
  };
  material.needsUpdate = true;

  return {
    setWetness(wetness: number, rainIntensity?: number) {
      uniforms.uSdWetness.value = THREE.MathUtils.clamp(wetness, 0, 1);
      if (rainIntensity !== undefined) {
        uniforms.uSdRainIntensity.value = THREE.MathUtils.clamp(rainIntensity, 0, 1);
      }
    },
    addScorchSphere(index: number, worldCenter: THREE.Vector3, radius: number) {
      if (index < 0 || index >= MAX_SCORCH_SPHERES) return;
      scorchSpheres[index].set(worldCenter.x, worldCenter.y, worldCenter.z, Math.max(0, radius));
    },
    clearScorchSpheres() {
      for (let i = 0; i < MAX_SCORCH_SPHERES; i++) {
        scorchSpheres[i].set(0, -9999, 0, 0);
      }
    },
    update(time: number) {
      uniforms.uSdTime.value = time;
    },
    dispose() {
      // Uniform references released with material
    },
  };
}
