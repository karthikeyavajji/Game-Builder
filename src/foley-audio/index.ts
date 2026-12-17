import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';

export interface FoleyAudioOptions {
  masterVolume?: number;
  speedOfSound?: number;
  maxVoicePool?: number;
  defaultBaseCutoffHz?: number;
}

export interface SpatialSourceOptions {
  position: THREE.Vector3;
  velocity?: THREE.Vector3;
  occlusion?: number;
  refDistance?: number;
  maxDistance?: number;
}

interface ContinuousVoice {
  id: string;
  panner: PannerNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  oscillators: OscillatorNode[];
  noiseSource: AudioBufferSourceNode | null;
  baseFrequency: number;
  occlusion: number;
}

export function computeDopplerPitch(
  listenerPos: THREE.Vector3,
  listenerVel: THREE.Vector3,
  sourcePos: THREE.Vector3,
  sourceVel: THREE.Vector3,
  speedOfSound = 343
): number {
  const dx = sourcePos.x - listenerPos.x;
  const dy = sourcePos.y - listenerPos.y;
  const dz = sourcePos.z - listenerPos.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-4) return 1.0;

  const nx = dx / dist;
  const ny = dy / dist;
  const nz = dz / dist;

  // Radial velocities along listener -> source axis
  const vL = listenerVel.x * nx + listenerVel.y * ny + listenerVel.z * nz;
  const vS = sourceVel.x * nx + sourceVel.y * ny + sourceVel.z * nz;

  const num = Math.max(10, speedOfSound + vL);
  const den = Math.max(10, speedOfSound + vS);
  return THREE.MathUtils.clamp(num / den, 0.5, 2.0);
}

export class FoleyAudioEngine implements Disposable {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private windSource: AudioBufferSourceNode | null = null;

  private readonly continuousVoices = new Map<string, ContinuousVoice>();
  private readonly speedOfSound: number;
  private readonly defaultBaseCutoffHz: number;
  private readonly listenerPos = new THREE.Vector3();
  private readonly listenerVel = new THREE.Vector3();
  private masterVolume: number;

  constructor(options?: FoleyAudioOptions) {
    this.masterVolume = THREE.MathUtils.clamp(options?.masterVolume ?? 0.65, 0, 1);
    this.speedOfSound = options?.speedOfSound ?? 343;
    this.defaultBaseCutoffHz = options?.defaultBaseCutoffHz ?? 14000;
  }

  get isAudioAvailable(): boolean {
    return this.ctx !== null;
  }

  resume(): boolean {
    if (typeof window === 'undefined') return false;
    const AudioCtor =
      (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return false;

    if (!this.ctx) {
      this.ctx = new AudioCtor();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterVolume;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.createWhiteNoiseBuffer(this.ctx, 2.0);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return true;
  }

  private createWhiteNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 48271;
    for (let i = 0; i < length; i++) {
      seed = (seed * 48271) % 2147483647;
      data[i] = (seed / 2147483647) * 2 - 1;
    }
    return buffer;
  }

  setMasterVolume(volume: number): void {
    this.masterVolume = THREE.MathUtils.clamp(volume, 0, 1);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.03);
    }
  }

  updateListener(
    position: THREE.Vector3,
    forward: THREE.Vector3,
    up: THREE.Vector3,
    velocity?: THREE.Vector3
  ): void {
    this.listenerPos.copy(position);
    if (velocity) this.listenerVel.copy(velocity);
    else this.listenerVel.set(0, 0, 0);

    if (!this.ctx) return;
    const l = this.ctx.listener;
    if (l.positionX) {
      const t = this.ctx.currentTime;
      l.positionX.setValueAtTime(position.x, t);
      l.positionY.setValueAtTime(position.y, t);
      l.positionZ.setValueAtTime(position.z, t);
      l.forwardX.setValueAtTime(forward.x, t);
      l.forwardY.setValueAtTime(forward.y, t);
      l.forwardZ.setValueAtTime(forward.z, t);
      l.upX.setValueAtTime(up.x, t);
      l.upY.setValueAtTime(up.y, t);
      l.upZ.setValueAtTime(up.z, t);
    }
  }

  private configurePanner(panner: PannerNode, opts: SpatialSourceOptions): void {
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = opts.refDistance ?? 2.0;
    panner.maxDistance = opts.maxDistance ?? 120;
    panner.rolloffFactor = 1.1;
    if (panner.positionX && this.ctx) {
      const t = this.ctx.currentTime;
      panner.positionX.setValueAtTime(opts.position.x, t);
      panner.positionY.setValueAtTime(opts.position.y, t);
      panner.positionZ.setValueAtTime(opts.position.z, t);
    }
  }

  playImpact(
    worldPos: THREE.Vector3,
    impactSpeed: number,
    hardness = 0.5,
    occlusion = 0
  ): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;

    const now = this.ctx.currentTime;
    const gainLevel = THREE.MathUtils.clamp(impactSpeed / 18, 0.04, 1.0);
    const hard = THREE.MathUtils.clamp(hardness, 0, 1);

    const panner = this.ctx.createPanner();
    this.configurePanner(panner, { position: worldPos });

    const lowpass = this.ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = THREE.MathUtils.lerp(
      this.defaultBaseCutoffHz,
      450,
      THREE.MathUtils.clamp(occlusion, 0, 1)
    );

    const outGain = this.ctx.createGain();
    outGain.gain.setValueAtTime(gainLevel, now);
    outGain.gain.exponentialRampToValueAtTime(0.001, now + 0.35 + (1 - hard) * 0.25);

    panner.connect(lowpass);
    lowpass.connect(outGain);
    outGain.connect(this.masterGain);

    // Modal resonant partials
    const baseFreq = THREE.MathUtils.lerp(90, 460, hard);
    const partials = [1, 1.58, 2.34];
    for (let i = 0; i < partials.length; i++) {
      const osc = this.ctx.createOscillator();
      const pGain = this.ctx.createGain();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(baseFreq * partials[i], now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * partials[i] * 0.68, now + 0.14);

      pGain.gain.setValueAtTime(0.45 / (i + 1), now);
      pGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12 + hard * 0.18);

      osc.connect(pGain);
      pGain.connect(panner);
      osc.start(now);
      osc.stop(now + 0.35);
    }

    // Filtered noise transient
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = THREE.MathUtils.lerp(400, 3200, hard);
    bp.Q.value = 1.4;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.55, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(panner);
    noise.start(now);
    noise.stop(now + 0.11);
  }

  updateFrictionScrape(
    id: string,
    worldPos: THREE.Vector3,
    slipSpeed: number,
    hardness = 0.6,
    occlusion = 0
  ): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;

    let voice = this.continuousVoices.get(id);
    if (!voice) {
      const panner = this.ctx.createPanner();
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 2.5;
      const gain = this.ctx.createGain();
      gain.gain.value = 0;

      const noiseSource = this.ctx.createBufferSource();
      noiseSource.buffer = this.noiseBuffer;
      noiseSource.loop = true;
      noiseSource.connect(filter);
      filter.connect(panner);
      panner.connect(gain);
      gain.connect(this.masterGain);
      noiseSource.start();

      voice = {
        id,
        panner,
        filter,
        gain,
        oscillators: [],
        noiseSource,
        baseFrequency: 800,
        occlusion,
      };
      this.continuousVoices.set(id, voice);
    }

    this.configurePanner(voice.panner, { position: worldPos });
    const now = this.ctx.currentTime;
    const normSlip = THREE.MathUtils.clamp(slipSpeed / 12, 0, 1);
    const freq = THREE.MathUtils.lerp(280, 2600, hardness * 0.6 + normSlip * 0.4);
    const occCutoff = THREE.MathUtils.lerp(freq, 220, THREE.MathUtils.clamp(occlusion, 0, 1));
    voice.filter.frequency.setTargetAtTime(occCutoff, now, 0.04);
    voice.gain.gain.setTargetAtTime(normSlip * 0.45, now, 0.04);
  }

  updateEngineHarmonics(
    id: string,
    worldPos: THREE.Vector3,
    velocity: THREE.Vector3,
    rpmNorm: number,
    throttleLoad: number,
    baseHz = 45,
    occlusion = 0
  ): void {
    if (!this.ctx || !this.masterGain) return;

    let voice = this.continuousVoices.get(id);
    if (!voice) {
      const panner = this.ctx.createPanner();
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      const gain = this.ctx.createGain();
      gain.gain.value = 0.01;

      const ratios = [1, 2, 3, 4];
      const types: OscillatorType[] = ['sawtooth', 'triangle', 'sine', 'sine'];
      const oscillators: OscillatorNode[] = [];
      for (let i = 0; i < ratios.length; i++) {
        const osc = this.ctx.createOscillator();
        osc.type = types[i];
        const oGain = this.ctx.createGain();
        oGain.gain.value = 0.3 / (i + 1);
        osc.connect(oGain);
        oGain.connect(filter);
        osc.start();
        oscillators.push(osc);
      }

      filter.connect(panner);
      panner.connect(gain);
      gain.connect(this.masterGain);

      voice = {
        id,
        panner,
        filter,
        gain,
        oscillators,
        noiseSource: null,
        baseFrequency: baseHz,
        occlusion,
      };
      this.continuousVoices.set(id, voice);
    }

    this.configurePanner(voice.panner, { position: worldPos });
    const doppler = computeDopplerPitch(
      this.listenerPos,
      this.listenerVel,
      worldPos,
      velocity,
      this.speedOfSound
    );

    const now = this.ctx.currentTime;
    const fundamental = baseHz * THREE.MathUtils.lerp(0.85, 3.2, THREE.MathUtils.clamp(rpmNorm, 0, 1)) * doppler;
    for (let i = 0; i < voice.oscillators.length; i++) {
      voice.oscillators[i].frequency.setTargetAtTime(fundamental * (i + 1), now, 0.03);
    }

    const loadCutoff = THREE.MathUtils.lerp(320, 2600, THREE.MathUtils.clamp(throttleLoad, 0, 1));
    const finalCutoff = THREE.MathUtils.lerp(loadCutoff, 180, THREE.MathUtils.clamp(occlusion, 0, 1));
    voice.filter.frequency.setTargetAtTime(finalCutoff, now, 0.04);
    voice.gain.gain.setTargetAtTime(0.14 + throttleLoad * 0.22, now, 0.04);
  }

  updateWind(speed: number, altitude = 0): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    if (!this.windSource) {
      this.windSource = this.ctx.createBufferSource();
      this.windSource.buffer = this.noiseBuffer;
      this.windSource.loop = true;

      this.windFilter = this.ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.Q.value = 0.85;

      this.windGain = this.ctx.createGain();
      this.windGain.gain.value = 0;

      this.windSource.connect(this.windFilter);
      this.windFilter.connect(this.windGain);
      this.windGain.connect(this.masterGain);
      this.windSource.start();
    }

    const now = this.ctx.currentTime;
    const altBoost = 1 + THREE.MathUtils.clamp(altitude / 150, 0, 0.5);
    const norm = THREE.MathUtils.clamp((speed * altBoost) / 35, 0, 1);
    this.windFilter!.frequency.setTargetAtTime(THREE.MathUtils.lerp(180, 1400, norm), now, 0.08);
    this.windGain!.gain.setTargetAtTime(norm * norm * 0.28, now, 0.08);
  }

  stopVoice(id: string): void {
    const voice = this.continuousVoices.get(id);
    if (!voice) return;
    for (const osc of voice.oscillators) {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
        // Ignore already stopped
      }
    }
    if (voice.noiseSource) {
      try {
        voice.noiseSource.stop();
        voice.noiseSource.disconnect();
      } catch {
        // Ignore
      }
    }
    voice.gain.disconnect();
    this.continuousVoices.delete(id);
  }

  dispose(): void {
    for (const id of Array.from(this.continuousVoices.keys())) {
      this.stopVoice(id);
    }
    if (this.windSource) {
      try {
        this.windSource.stop();
        this.windSource.disconnect();
      } catch {
        // Ignore
      }
      this.windSource = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
