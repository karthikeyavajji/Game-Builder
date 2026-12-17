import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';

export interface WaterRippleOptions {
  resolution?: number;
  worldSize?: number;
  origin?: THREE.Vector2;
  waveSpeed?: number;
  damping?: number;
  useGPU?: boolean;
}

export interface WaterSurfaceMaterialOptions {
  shallowColor?: THREE.ColorRepresentation;
  deepColor?: THREE.ColorRepresentation;
  foamColor?: THREE.ColorRepresentation;
  skyColor?: THREE.ColorRepresentation;
  sunDirection?: THREE.Vector3;
  swellAmplitude?: number;
  swellFrequency?: number;
  rippleStrength?: number;
  foamDepthThreshold?: number;
  simulator?: WaterRippleSimulator;
  sceneDepthTexture?: THREE.Texture | null;
  cameraNear?: number;
  cameraFar?: number;
}

interface QueuedImpulse {
  uvX: number;
  uvY: number;
  radiusUv: number;
  strength: number;
}

export function sampleCausticPattern(x: number, z: number, time: number): number {
  const p1 = Math.sin(x * 1.9 + time * 1.4) * Math.cos(z * 2.1 - time * 1.1);
  const p2 = Math.sin((x + z) * 2.7 - time * 1.8) * Math.cos((x - z) * 2.3 + time * 1.3);
  const v = 0.5 + 0.25 * (p1 + p2);
  return Math.pow(THREE.MathUtils.clamp(v, 0, 1), 3);
}

export class WaterRippleSimulator implements Disposable {
  readonly resolution: number;
  readonly worldSize: number;
  readonly origin: THREE.Vector2;
  private readonly waveSpeed: number;
  private readonly damping: number;

  private currGrid: Float32Array;
  private prevGrid: Float32Array;
  private nextGrid: Float32Array;
  private readonly cpuHeightData: Float32Array;
  readonly heightTexture: THREE.DataTexture;

  private rtA: THREE.WebGLRenderTarget | null = null;
  private rtB: THREE.WebGLRenderTarget | null = null;
  private simScene: THREE.Scene | null = null;
  private simCamera: THREE.OrthographicCamera | null = null;
  private simMaterial: THREE.ShaderMaterial | null = null;
  private simQuad: THREE.Mesh | null = null;
  private pingPongIndex = 0;

  private readonly impulseQueue: QueuedImpulse[] = [];

  constructor(options?: WaterRippleOptions) {
    this.resolution = Math.max(32, Math.min(512, options?.resolution ?? 128));
    this.worldSize = Math.max(1, options?.worldSize ?? 40);
    this.origin = options?.origin?.clone() ?? new THREE.Vector2(0, 0);
    this.waveSpeed = options?.waveSpeed ?? 0.42;
    this.damping = options?.damping ?? 0.985;

    const count = this.resolution * this.resolution;
    this.currGrid = new Float32Array(count);
    this.prevGrid = new Float32Array(count);
    this.nextGrid = new Float32Array(count);
    this.cpuHeightData = new Float32Array(count * 4);

    this.heightTexture = new THREE.DataTexture(
      this.cpuHeightData,
      this.resolution,
      this.resolution,
      THREE.RGBAFormat,
      THREE.FloatType
    );
    this.heightTexture.minFilter = THREE.LinearFilter;
    this.heightTexture.magFilter = THREE.LinearFilter;
    this.heightTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.heightTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.heightTexture.needsUpdate = true;

    if (options?.useGPU && typeof WebGL2RenderingContext !== 'undefined') {
      this.initGPUResources();
    }
  }

  private initGPUResources(): void {
    const rtOpts: THREE.RenderTargetOptions = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.rtA = new THREE.WebGLRenderTarget(this.resolution, this.resolution, rtOpts);
    this.rtB = new THREE.WebGLRenderTarget(this.resolution, this.resolution, rtOpts);

    this.simScene = new THREE.Scene();
    this.simCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.simMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uPrevTex: { value: null },
        uTexelSize: { value: 1 / this.resolution },
        uDamping: { value: this.damping },
        uWaveSpeed: { value: this.waveSpeed },
        uImpulse: { value: new THREE.Vector4(-10, -10, 0.02, 0) },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uPrevTex;
        uniform float uTexelSize;
        uniform float uDamping;
        uniform float uWaveSpeed;
        uniform vec4 uImpulse;
        varying vec2 vUv;

        void main() {
          vec4 state = texture2D(uPrevTex, vUv);
          float h = state.r;
          float prevH = state.g;

          float hL = texture2D(uPrevTex, vUv - vec2(uTexelSize, 0.0)).r;
          float hR = texture2D(uPrevTex, vUv + vec2(uTexelSize, 0.0)).r;
          float hD = texture2D(uPrevTex, vUv - vec2(0.0, uTexelSize)).r;
          float hU = texture2D(uPrevTex, vUv + vec2(0.0, uTexelSize)).r;

          float lap = (hL + hR + hD + hU) * 0.25 - h;
          float nextH = (2.0 * h - prevH + lap * uWaveSpeed) * uDamping;

          float d = distance(vUv, uImpulse.xy);
          if (d < uImpulse.z) {
            float falloff = cos((d / uImpulse.z) * 1.5707963);
            nextH += uImpulse.w * falloff * falloff;
          }

          float dx = (hR - hL) * 0.5;
          float dz = (hU - hD) * 0.5;
          gl_FragColor = vec4(clamp(nextH, -1.0, 1.0), h, dx, dz);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });

    const planeGeo = new THREE.PlaneGeometry(2, 2);
    this.simQuad = new THREE.Mesh(planeGeo, this.simMaterial);
    this.simScene.add(this.simQuad);
  }

  addImpulse(worldX: number, worldZ: number, radius = 0.6, strength = 0.35): void {
    const uvX = (worldX - this.origin.x) / this.worldSize + 0.5;
    const uvY = (worldZ - this.origin.y) / this.worldSize + 0.5;
    if (uvX < 0 || uvX > 1 || uvY < 0 || uvY > 1) return;

    const radiusUv = Math.max(1 / this.resolution, radius / this.worldSize);
    this.impulseQueue.push({ uvX, uvY, radiusUv, strength });

    // Also inject into CPU simulation grid so CPU queries stay synchronized
    const n = this.resolution;
    const cx = uvX * (n - 1);
    const cy = uvY * (n - 1);
    const rCells = Math.max(1, Math.ceil(radiusUv * n));
    const minX = Math.max(1, Math.floor(cx - rCells));
    const maxX = Math.min(n - 2, Math.ceil(cx + rCells));
    const minY = Math.max(1, Math.floor(cy - rCells));
    const maxY = Math.min(n - 2, Math.ceil(cy + rCells));

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dist = Math.hypot(x - cx, y - cy);
        if (dist <= rCells) {
          const w = Math.cos((dist / rCells) * Math.PI * 0.5);
          this.currGrid[y * n + x] += strength * w * w;
        }
      }
    }
  }

  step(dt: number): void {
    const n = this.resolution;
    const c = THREE.MathUtils.clamp(this.waveSpeed * Math.min(dt * 60, 2.0), 0.01, 0.95);
    const damp = this.damping;

    for (let y = 1; y < n - 1; y++) {
      const row = y * n;
      for (let x = 1; x < n - 1; x++) {
        const idx = row + x;
        const h = this.currGrid[idx];
        const avg =
          (this.currGrid[idx - 1] +
            this.currGrid[idx + 1] +
            this.currGrid[idx - n] +
            this.currGrid[idx + n]) *
          0.25;
        const next = (2 * h - this.prevGrid[idx] + (avg - h) * c) * damp;
        this.nextGrid[idx] = THREE.MathUtils.clamp(next, -2, 2);
      }
    }

    const tmp = this.prevGrid;
    this.prevGrid = this.currGrid;
    this.currGrid = this.nextGrid;
    this.nextGrid = tmp;

    for (let y = 1; y < n - 1; y++) {
      const row = y * n;
      for (let x = 1; x < n - 1; x++) {
        const idx = row + x;
        const dx = (this.currGrid[idx + 1] - this.currGrid[idx - 1]) * 0.5;
        const dz = (this.currGrid[idx + n] - this.currGrid[idx - n]) * 0.5;
        const p = idx * 4;
        this.cpuHeightData[p] = this.currGrid[idx];
        this.cpuHeightData[p + 1] = this.prevGrid[idx];
        this.cpuHeightData[p + 2] = dx;
        this.cpuHeightData[p + 3] = dz;
      }
    }
    this.heightTexture.needsUpdate = true;
  }

  renderGPU(renderer: THREE.WebGLRenderer): THREE.Texture {
    if (!this.rtA || !this.rtB || !this.simScene || !this.simCamera || !this.simMaterial) {
      return this.heightTexture;
    }

    const src = this.pingPongIndex === 0 ? this.rtA : this.rtB;
    const dst = this.pingPongIndex === 0 ? this.rtB : this.rtA;

    const imp = this.impulseQueue.length > 0 ? this.impulseQueue.shift()! : null;
    if (imp) {
      this.simMaterial.uniforms.uImpulse.value.set(imp.uvX, imp.uvY, imp.radiusUv, imp.strength);
    } else {
      this.simMaterial.uniforms.uImpulse.value.set(-10, -10, 0.01, 0);
    }
    this.simMaterial.uniforms.uPrevTex.value = src.texture;

    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(dst);
    renderer.render(this.simScene, this.simCamera);
    renderer.setRenderTarget(prevTarget);

    this.pingPongIndex = 1 - this.pingPongIndex;
    return dst.texture;
  }

  getActiveTexture(): THREE.Texture {
    if (this.rtA && this.rtB) {
      return this.pingPongIndex === 0 ? this.rtA.texture : this.rtB.texture;
    }
    return this.heightTexture;
  }

  sampleHeight(worldX: number, worldZ: number): number {
    const uvX = (worldX - this.origin.x) / this.worldSize + 0.5;
    const uvY = (worldZ - this.origin.y) / this.worldSize + 0.5;
    if (uvX < 0 || uvX > 1 || uvY < 0 || uvY > 1) return 0;

    const n = this.resolution;
    const fx = uvX * (n - 1);
    const fy = uvY * (n - 1);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(n - 1, x0 + 1);
    const y1 = Math.min(n - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;

    const h00 = this.currGrid[y0 * n + x0];
    const h10 = this.currGrid[y0 * n + x1];
    const h01 = this.currGrid[y1 * n + x0];
    const h11 = this.currGrid[y1 * n + x1];

    const h0 = h00 + (h10 - h00) * tx;
    const h1 = h01 + (h11 - h01) * tx;
    return h0 + (h1 - h0) * ty;
  }

  dispose(): void {
    this.heightTexture.dispose();
    this.rtA?.dispose();
    this.rtB?.dispose();
    this.simMaterial?.dispose();
    this.simQuad?.geometry.dispose();
    this.impulseQueue.length = 0;
  }
}

export interface InteractiveWaterHandle extends Disposable {
  material: THREE.MeshStandardMaterial;
  update(time: number, rippleTexture?: THREE.Texture): void;
}

export function createInteractiveWaterMaterial(
  options?: WaterSurfaceMaterialOptions
): InteractiveWaterHandle {
  const shallow = new THREE.Color(options?.shallowColor ?? 0x2a9d8f);
  const deep = new THREE.Color(options?.deepColor ?? 0x0a2e47);
  const foam = new THREE.Color(options?.foamColor ?? 0xeef7fa);
  const sky = new THREE.Color(options?.skyColor ?? 0x9ec5e6);
  const sunDir = options?.sunDirection?.clone().normalize() ?? new THREE.Vector3(0.5, 0.8, 0.3).normalize();

  const material = new THREE.MeshStandardMaterial({
    color: shallow,
    roughness: 0.08,
    metalness: 0.12,
    transparent: true,
    opacity: 0.9,
  });

  const uniforms = {
    uTime: { value: 0 },
    uShallowColor: { value: shallow },
    uDeepColor: { value: deep },
    uFoamColor: { value: foam },
    uSkyColor: { value: sky },
    uSunDir: { value: sunDir },
    uSwellAmp: { value: options?.swellAmplitude ?? 0.08 },
    uSwellFreq: { value: options?.swellFrequency ?? 0.65 },
    uRippleStrength: { value: options?.rippleStrength ?? 0.45 },
    uRippleTex: { value: options?.simulator ? options.simulator.getActiveTexture() : null },
    uHasRippleTex: { value: options?.simulator ? 1.0 : 0.0 },
    uWorldOrigin: { value: options?.simulator ? options.simulator.origin : new THREE.Vector2() },
    uWorldSize: { value: options?.simulator ? options.simulator.worldSize : 40.0 },
    uDepthTex: { value: options?.sceneDepthTexture ?? null },
    uHasDepthTex: { value: options?.sceneDepthTexture ? 1.0 : 0.0 },
    uFoamThreshold: { value: options?.foamDepthThreshold ?? 0.6 },
  };

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader =
      `
      uniform float uTime;
      uniform float uSwellAmp;
      uniform float uSwellFreq;
      varying vec3 vWaterWorldPos;
      varying vec2 vWaterRippleUv;
      uniform vec2 uWorldOrigin;
      uniform float uWorldSize;
      ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      vec4 wPosTmp = modelMatrix * vec4(transformed, 1.0);
      float swell1 = sin(wPosTmp.x * uSwellFreq + uTime * 1.6) * cos(wPosTmp.z * uSwellFreq * 0.8 + uTime * 1.2);
      float swell2 = sin((wPosTmp.x + wPosTmp.z) * uSwellFreq * 1.7 - uTime * 2.1);
      transformed.y += (swell1 * 0.65 + swell2 * 0.35) * uSwellAmp;
      vec4 wPosFinal = modelMatrix * vec4(transformed, 1.0);
      vWaterWorldPos = wPosFinal.xyz;
      vWaterRippleUv = (wPosFinal.xz - uWorldOrigin) / max(0.001, uWorldSize) + 0.5;
      `
    );

    shader.fragmentShader =
      `
      uniform float uTime;
      uniform vec3 uShallowColor;
      uniform vec3 uDeepColor;
      uniform vec3 uFoamColor;
      uniform vec3 uSkyColor;
      uniform vec3 uSunDir;
      uniform float uRippleStrength;
      uniform sampler2D uRippleTex;
      uniform float uHasRippleTex;
      uniform float uFoamThreshold;
      varying vec3 vWaterWorldPos;
      varying vec2 vWaterRippleUv;
      ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `
      #include <color_fragment>
      float microA = sin(vWaterWorldPos.x * 5.2 + uTime * 2.3) * cos(vWaterWorldPos.z * 4.8 - uTime * 1.9);
      float microB = sin((vWaterWorldPos.x - vWaterWorldPos.z) * 7.5 + uTime * 3.1);
      vec3 rippleN = normalize(vec3((microA + microB) * 0.08, 1.0, (microA - microB) * 0.08));

      float simHeight = 0.0;
      if (uHasRippleTex > 0.5 && vWaterRippleUv.x >= 0.0 && vWaterRippleUv.x <= 1.0 && vWaterRippleUv.y >= 0.0 && vWaterRippleUv.y <= 1.0) {
        vec4 rSample = texture2D(uRippleTex, vWaterRippleUv);
        simHeight = rSample.r;
        rippleN = normalize(rippleN + vec3(-rSample.b * uRippleStrength * 4.0, 0.0, -rSample.a * uRippleStrength * 4.0));
      }

      vec3 viewDirW = normalize(cameraPosition - vWaterWorldPos);
      float fresnel = pow(1.0 - max(0.0, dot(viewDirW, rippleN)), 4.0);
      float depthFactor = clamp(0.5 + simHeight * 0.5 + microA * 0.15, 0.0, 1.0);
      vec3 baseWater = mix(uDeepColor, uShallowColor, depthFactor);

      vec3 halfVec = normalize(uSunDir + viewDirW);
      float sunSpec = pow(max(0.0, dot(rippleN, halfVec)), 96.0);
      float foamCrest = smoothstep(0.18, 0.45, abs(simHeight) + max(0.0, microA * microB) * 0.22);

      diffuseColor.rgb = mix(baseWater, uSkyColor, clamp(fresnel * 0.72, 0.0, 0.85));
      diffuseColor.rgb = mix(diffuseColor.rgb, uFoamColor, foamCrest * 0.55);
      diffuseColor.rgb += vec3(1.0, 0.96, 0.88) * sunSpec * 0.65;
      `
    );
  };

  return {
    material,
    update(time: number, rippleTexture?: THREE.Texture) {
      uniforms.uTime.value = time;
      if (rippleTexture) {
        uniforms.uRippleTex.value = rippleTexture;
        uniforms.uHasRippleTex.value = 1.0;
      } else if (options?.simulator) {
        uniforms.uRippleTex.value = options.simulator.getActiveTexture();
      }
    },
    dispose() {
      material.dispose();
    },
  };
}
