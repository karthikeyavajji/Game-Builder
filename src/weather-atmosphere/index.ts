import * as THREE from 'three';
import type { Disposable, HeightQueryFn } from '../contracts/index.js';

export interface AtmosphericFogOptions {
  fogColor?: THREE.ColorRepresentation;
  sunColor?: THREE.ColorRepresentation;
  sunDirection?: THREE.Vector3;
  density?: number;
  heightFalloff?: number;
  baseHeight?: number;
  scatterPower?: number;
}

export interface SkyDomeOptions {
  radius?: number;
  sunDirection?: THREE.Vector3;
  zenithColor?: THREE.ColorRepresentation;
  horizonColor?: THREE.ColorRepresentation;
  sunColor?: THREE.ColorRepresentation;
  cloudCoverage?: number;
  cloudDensity?: number;
  stormDarkness?: number;
  lightningFlash?: number;
}

export interface PrecipitationOptions {
  count?: number;
  volumeSize?: THREE.Vector3;
  fallVelocity?: THREE.Vector3;
  particleSize?: THREE.Vector2;
  color?: THREE.ColorRepresentation;
  opacity?: number;
}

export interface AtmosphericFogHandle extends Disposable {
  update(sunDirection: THREE.Vector3, density?: number): void;
}

export function patchAtmosphericFog(
  material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
  options?: AtmosphericFogOptions
): AtmosphericFogHandle {
  const uniforms = {
    uAtmosFogColor: { value: new THREE.Color(options?.fogColor ?? 0xaec4d9) },
    uAtmosSunColor: { value: new THREE.Color(options?.sunColor ?? 0xffe4b5) },
    uAtmosSunDir: {
      value: options?.sunDirection?.clone().normalize() ?? new THREE.Vector3(0.4, 0.7, 0.3).normalize(),
    },
    uAtmosDensity: { value: options?.density ?? 0.012 },
    uAtmosHeightFalloff: { value: options?.heightFalloff ?? 0.06 },
    uAtmosBaseHeight: { value: options?.baseHeight ?? 0.0 },
    uAtmosScatterPower: { value: options?.scatterPower ?? 6.0 },
  };

  const prevCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader =
      `varying vec3 vAtmosWorldPos;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvAtmosWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader =
      `
      uniform vec3 uAtmosFogColor;
      uniform vec3 uAtmosSunColor;
      uniform vec3 uAtmosSunDir;
      uniform float uAtmosDensity;
      uniform float uAtmosHeightFalloff;
      uniform float uAtmosBaseHeight;
      uniform float uAtmosScatterPower;
      varying vec3 vAtmosWorldPos;
      ` +
      shader.fragmentShader.replace(
        '#include <fog_fragment>',
        `
        #include <fog_fragment>
        vec3 toFrag = vAtmosWorldPos - cameraPosition;
        float dist = length(toFrag);
        vec3 viewRay = dist > 0.0001 ? toFrag / dist : vec3(0.0, 0.0, 1.0);
        float heightFactor = exp(-max(0.0, vAtmosWorldPos.y - uAtmosBaseHeight) * uAtmosHeightFalloff);
        float fogAmt = 1.0 - exp(-dist * uAtmosDensity * heightFactor);
        float sunAlign = max(0.0, dot(viewRay, normalize(uAtmosSunDir)));
        vec3 scatterFog = mix(uAtmosFogColor, uAtmosSunColor, pow(sunAlign, uAtmosScatterPower) * 0.65);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, scatterFog, clamp(fogAmt, 0.0, 1.0));
        `
      );
  };
  material.needsUpdate = true;

  return {
    update(sunDirection: THREE.Vector3, density?: number) {
      uniforms.uAtmosSunDir.value.copy(sunDirection).normalize();
      if (density !== undefined) uniforms.uAtmosDensity.value = density;
    },
    dispose() {
      // Uniform references released with material
    },
  };
}

export interface SkyDomeHandle extends Disposable {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  update(time: number, sunDirection?: THREE.Vector3, stormDarkness?: number, lightningFlash?: number): void;
}

export function createAtmosphericSkyDome(options?: SkyDomeOptions): SkyDomeHandle {
  const geometry = new THREE.SphereGeometry(options?.radius ?? 220, 32, 24);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: {
        value: options?.sunDirection?.clone().normalize() ?? new THREE.Vector3(0.4, 0.55, 0.5).normalize(),
      },
      uZenithColor: { value: new THREE.Color(options?.zenithColor ?? 0x26548a) },
      uHorizonColor: { value: new THREE.Color(options?.horizonColor ?? 0xb8cfe3) },
      uSunColor: { value: new THREE.Color(options?.sunColor ?? 0xfff0cc) },
      uCloudCoverage: { value: options?.cloudCoverage ?? 0.45 },
      uCloudDensity: { value: options?.cloudDensity ?? 0.7 },
      uStormDarkness: { value: options?.stormDarkness ?? 0.0 },
      uLightningFlash: { value: options?.lightningFlash ?? 0.0 },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uZenithColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunColor;
      uniform float uCloudCoverage;
      uniform float uCloudDensity;
      uniform float uStormDarkness;
      uniform float uLightningFlash;
      varying vec3 vWorldDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbm(vec2 p) {
        float val = 0.0;
        float amp = 0.5;
        for (int i = 0; i < 4; i++) {
          val += amp * noise2(p);
          p *= 2.03;
          amp *= 0.5;
        }
        return val;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float elev = clamp(dir.y, 0.0, 1.0);
        vec3 sky = mix(uHorizonColor, uZenithColor, pow(elev, 0.55));

        vec3 sDir = normalize(uSunDir);
        float sunCos = max(0.0, dot(dir, sDir));
        float mie = pow(sunCos, 10.0) * 0.45 + pow(sunCos, 180.0) * 1.4;
        sky += uSunColor * mie * (1.0 - uStormDarkness * 0.75);

        if (dir.y > 0.02) {
          vec2 cloudUv = dir.xz / (dir.y + 0.18) * 1.4 + vec2(uTime * 0.015, uTime * 0.008);
          float n = fbm(cloudUv);
          float cloudMask = smoothstep(1.0 - uCloudCoverage, 1.0 - uCloudCoverage + 0.35, n);
          vec3 cloudCol = mix(vec3(0.95, 0.96, 0.98), vec3(0.28, 0.31, 0.37), uStormDarkness);
          cloudCol += uSunColor * pow(sunCos, 6.0) * 0.25 * (1.0 - uStormDarkness);
          sky = mix(sky, cloudCol, cloudMask * uCloudDensity * smoothstep(0.02, 0.25, dir.y));
        }

        sky = mix(sky, sky * 0.38, uStormDarkness);
        sky += vec3(0.75, 0.85, 1.0) * uLightningFlash;
        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;

  return {
    mesh,
    material,
    update(time, sunDirection, stormDarkness, lightningFlash) {
      material.uniforms.uTime.value = time;
      if (sunDirection) material.uniforms.uSunDir.value.copy(sunDirection).normalize();
      if (stormDarkness !== undefined) material.uniforms.uStormDarkness.value = stormDarkness;
      if (lightningFlash !== undefined) material.uniforms.uLightningFlash.value = lightningFlash;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

export class PrecipitationSystem implements Disposable {
  readonly mesh: THREE.InstancedMesh;
  readonly count: number;
  private readonly volumeSize: THREE.Vector3;
  private readonly fallVelocity: THREE.Vector3;
  private readonly offsets: Float32Array;
  private readonly speeds: Float32Array;
  private readonly dummyPos = new THREE.Vector3();
  private readonly dummyQuat = new THREE.Quaternion();
  private readonly dummyScale = new THREE.Vector3(1, 1, 1);
  private readonly dummyMat = new THREE.Matrix4();
  private readonly upVec = new THREE.Vector3(0, 1, 0);
  private readonly velDir = new THREE.Vector3();

  constructor(options?: PrecipitationOptions) {
    this.count = Math.max(16, options?.count ?? 1200);
    this.volumeSize = options?.volumeSize?.clone() ?? new THREE.Vector3(36, 20, 36);
    this.fallVelocity = options?.fallVelocity?.clone() ?? new THREE.Vector3(-1.5, -18, -0.5);

    const pSize = options?.particleSize ?? new THREE.Vector2(0.025, 0.45);
    const geo = new THREE.PlaneGeometry(pSize.x, pSize.y);
    const mat = new THREE.MeshBasicMaterial({
      color: options?.color ?? 0xd8ecff,
      transparent: true,
      opacity: options?.opacity ?? 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.mesh = new THREE.InstancedMesh(geo, mat, this.count);
    this.mesh.frustumCulled = false;

    this.offsets = new Float32Array(this.count * 3);
    this.speeds = new Float32Array(this.count);

    let seed = 918273;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < this.count; i++) {
      this.offsets[i * 3] = (rand() - 0.5) * this.volumeSize.x;
      this.offsets[i * 3 + 1] = (rand() - 0.5) * this.volumeSize.y;
      this.offsets[i * 3 + 2] = (rand() - 0.5) * this.volumeSize.z;
      this.speeds[i] = 0.8 + rand() * 0.4;
    }

    this.velDir.copy(this.fallVelocity).normalize().negate();
    this.dummyQuat.setFromUnitVectors(this.upVec, this.velDir);
  }

  setFallVelocity(velocity: THREE.Vector3): void {
    this.fallVelocity.copy(velocity);
    if (velocity.lengthSq() > 1e-6) {
      this.velDir.copy(velocity).normalize().negate();
      this.dummyQuat.setFromUnitVectors(this.upVec, this.velDir);
    }
  }

  update(
    dt: number,
    cameraPosition: THREE.Vector3,
    heightQuery?: HeightQueryFn,
    onGroundHit?: (worldX: number, worldY: number, worldZ: number) => void
  ): void {
    const clampedDt = Math.min(dt, 0.05);
    const sx = this.volumeSize.x;
    const sy = this.volumeSize.y;
    const sz = this.volumeSize.z;
    const hx = sx * 0.5;
    const hy = sy * 0.5;
    const hz = sz * 0.5;

    const vx = this.fallVelocity.x;
    const vy = this.fallVelocity.y;
    const vz = this.fallVelocity.z;

    for (let i = 0; i < this.count; i++) {
      const b = i * 3;
      const spd = this.speeds[i];

      this.offsets[b] += vx * spd * clampedDt;
      this.offsets[b + 1] += vy * spd * clampedDt;
      this.offsets[b + 2] += vz * spd * clampedDt;

      // Wrap relative to camera volume
      let wx = cameraPosition.x + ((((this.offsets[b] - cameraPosition.x + hx) % sx) + sx) % sx) - hx;
      let wy = cameraPosition.y + ((((this.offsets[b + 1] - cameraPosition.y + hy) % sy) + sy) % sy) - hy;
      let wz = cameraPosition.z + ((((this.offsets[b + 2] - cameraPosition.z + hz) % sz) + sz) % sz) - hz;

      if (heightQuery) {
        const groundY = heightQuery(wx, wz).height;
        if (wy <= groundY) {
          if (onGroundHit) onGroundHit(wx, groundY, wz);
          this.offsets[b + 1] = cameraPosition.y + hy - 0.1;
          wy = this.offsets[b + 1];
        }
      }

      this.dummyPos.set(wx, wy, wz);
      this.dummyMat.compose(this.dummyPos, this.dummyQuat, this.dummyScale);
      this.mesh.setMatrixAt(i, this.dummyMat);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
