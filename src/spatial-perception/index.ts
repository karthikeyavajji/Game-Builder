import * as THREE from 'three';
import type { RaycastQueryFn } from '../contracts/index.js';

export interface ObserverSpec {
  position: THREE.Vector3;
  forward: THREE.Vector3;
  fovRad: number;
  maxRange: number;
  eyeHeightOffset?: number;
}

export interface TargetSpec {
  position: THREE.Vector3;
  sampleOffsets?: THREE.Vector3[];
  lightExposure?: number;
  stealthFactor?: number;
}

export interface SightEvaluationResult {
  visible: boolean;
  visibilityRatio: number;
  distance: number;
  inCone: boolean;
  detectionScore: number;
}

export interface CoverCandidateEvaluation {
  position: THREE.Vector3;
  coverScore: number;
  occludedThreatCount: number;
  flankSafety: number;
  lightConcealment: number;
}

const _eye = new THREE.Vector3();
const _targetPt = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _fwd = new THREE.Vector3();

const DEFAULT_OFFSETS = [
  new THREE.Vector3(0, 0, 0),
  new THREE.Vector3(0, 0.45, 0),
  new THREE.Vector3(0, -0.35, 0),
];

export function evaluateSight(
  observer: ObserverSpec,
  target: TargetSpec,
  raycastFn?: RaycastQueryFn
): SightEvaluationResult {
  _eye.copy(observer.position);
  if (observer.eyeHeightOffset) _eye.y += observer.eyeHeightOffset;

  _fwd.copy(observer.forward).normalize();
  _dir.subVectors(target.position, _eye);
  const distance = _dir.length();

  if (distance > observer.maxRange || distance < 1e-5) {
    return {
      visible: distance < 1e-5,
      visibilityRatio: distance < 1e-5 ? 1 : 0,
      distance,
      inCone: distance < 1e-5,
      detectionScore: distance < 1e-5 ? 1 : 0,
    };
  }

  _dir.divideScalar(distance);
  const cosHalfFov = Math.cos(observer.fovRad * 0.5);
  const dot = _fwd.dot(_dir);
  const inCone = dot >= cosHalfFov;

  if (!inCone) {
    return {
      visible: false,
      visibilityRatio: 0,
      distance,
      inCone: false,
      detectionScore: 0,
    };
  }

  const offsets = target.sampleOffsets ?? DEFAULT_OFFSETS;
  let clearRays = 0;

  for (let i = 0; i < offsets.length; i++) {
    _targetPt.copy(target.position).add(offsets[i]);
    _dir.subVectors(_targetPt, _eye);
    const segDist = _dir.length();
    if (segDist < 1e-5) {
      clearRays++;
      continue;
    }
    _dir.divideScalar(segDist);

    const hit = raycastFn ? raycastFn(_eye, _dir, segDist - 0.05) : null;
    if (!hit) {
      clearRays++;
    }
  }

  const visibilityRatio = clearRays / Math.max(1, offsets.length);
  const distFactor = 1 - THREE.MathUtils.clamp(distance / observer.maxRange, 0, 1);
  const light = target.lightExposure ?? 1.0;
  const stealth = target.stealthFactor ?? 0.0;
  const detectionScore = THREE.MathUtils.clamp(
    visibilityRatio * distFactor * light * (1 - stealth * 0.8),
    0,
    1
  );

  return {
    visible: visibilityRatio > 0,
    visibilityRatio,
    distance,
    inCone,
    detectionScore,
  };
}

export function evaluateCoverPoints(
  candidates: THREE.Vector3[],
  threatPositions: THREE.Vector3[],
  raycastFn: RaycastQueryFn,
  options?: {
    crouchHeight?: number;
    lightSampler?: (pos: THREE.Vector3) => number;
    preferredPosition?: THREE.Vector3;
    preferredRange?: number;
  }
): CoverCandidateEvaluation[] {
  const crouchH = options?.crouchHeight ?? 0.85;
  const results: CoverCandidateEvaluation[] = [];

  for (let i = 0; i < candidates.length; i++) {
    const pos = candidates[i];
    _eye.set(pos.x, pos.y + crouchH, pos.z);

    let occluded = 0;
    let flankPenalty = 0;

    for (let t = 0; t < threatPositions.length; t++) {
      const threat = threatPositions[t];
      _targetPt.set(threat.x, threat.y + 1.4, threat.z);
      _dir.subVectors(_targetPt, _eye);
      const dist = _dir.length();
      if (dist < 1e-4) {
        flankPenalty += 1;
        continue;
      }
      _dir.divideScalar(dist);

      const hit = raycastFn(_eye, _dir, dist);
      if (hit && hit.distance < dist - 0.15) {
        // Better cover when blocker is close to candidate point
        const closeness = 1 - THREE.MathUtils.clamp(hit.distance / 3.0, 0, 1);
        occluded += 0.5 + 0.5 * closeness;
      } else {
        flankPenalty += 1;
      }
    }

    const threatCount = Math.max(1, threatPositions.length);
    const occlusionRatio = occluded / threatCount;
    const flankSafety = 1 - flankPenalty / threatCount;
    const light = options?.lightSampler ? options.lightSampler(pos) : 0.5;
    const lightConcealment = 1 - THREE.MathUtils.clamp(light, 0, 1);

    let distBonus = 1;
    if (options?.preferredPosition && options.preferredRange) {
      const d = pos.distanceTo(options.preferredPosition);
      distBonus = 1 - THREE.MathUtils.clamp(d / (options.preferredRange * 2), 0, 0.5);
    }

    const coverScore = THREE.MathUtils.clamp(
      (occlusionRatio * 0.55 + flankSafety * 0.3 + lightConcealment * 0.15) * distBonus,
      0,
      1
    );

    results.push({
      position: pos.clone(),
      coverScore,
      occludedThreatCount: Math.round(occluded),
      flankSafety,
      lightConcealment,
    });
  }

  results.sort((a, b) => b.coverScore - a.coverScore);
  return results;
}
