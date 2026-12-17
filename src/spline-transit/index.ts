import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';

export interface SplineEdgeSpec {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  controlPoints: THREE.Vector3[];
  bankAngles?: number[];
  speedLimit?: number;
  arcSamples?: number;
}

export interface SplinePose {
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  normal: THREE.Vector3;
  quaternion: THREE.Quaternion;
  bankAngle: number;
  edgeId: string;
  distanceAlongEdge: number;
}

export interface TransitFollower {
  id: string;
  edgeId: string;
  distance: number;
  speed: number;
  length: number;
}

export interface ArticulatedUnitPose {
  unitIndex: number;
  pose: SplinePose;
}

interface CompiledEdge {
  spec: SplineEdgeSpec;
  curve: THREE.CatmullRomCurve3;
  length: number;
  bankAngles: number[];
}

const _up = new THREE.Vector3(0, 1, 0);
const _side = new THREE.Vector3();
const _bankQuat = new THREE.Quaternion();
const _lookMat = new THREE.Matrix4();
const _origin = new THREE.Vector3(0, 0, 0);

export class SplineTransitNetwork implements Disposable {
  private readonly edges = new Map<string, CompiledEdge>();
  private readonly outgoing = new Map<string, string[]>();
  private readonly switches = new Map<string, string>();
  private readonly followers = new Map<string, TransitFollower>();

  addEdge(spec: SplineEdgeSpec): void {
    const curve = new THREE.CatmullRomCurve3(
      spec.controlPoints.map((p) => p.clone()),
      false,
      'centripetal',
      0.5
    );
    curve.arcLengthDivisions = Math.max(40, spec.arcSamples ?? 120);
    const length = Math.max(1e-4, curve.getLength());

    this.edges.set(spec.id, {
      spec,
      curve,
      length,
      bankAngles: spec.bankAngles ? spec.bankAngles.slice() : [0],
    });

    let list = this.outgoing.get(spec.fromNodeId);
    if (!list) {
      list = [];
      this.outgoing.set(spec.fromNodeId, list);
    }
    if (!list.includes(spec.id)) {
      list.push(spec.id);
    }
    if (!this.switches.has(spec.fromNodeId)) {
      this.switches.set(spec.fromNodeId, spec.id);
    }
  }

  setSwitch(nodeId: string, edgeId: string): boolean {
    const list = this.outgoing.get(nodeId);
    if (!list || !list.includes(edgeId)) return false;
    this.switches.set(nodeId, edgeId);
    return true;
  }

  getEdgeLength(edgeId: string): number {
    return this.edges.get(edgeId)?.length ?? 0;
  }

  getNextEdge(currentEdgeId: string): string | null {
    const edge = this.edges.get(currentEdgeId);
    if (!edge) return null;
    const toNode = edge.spec.toNodeId;
    const chosen = this.switches.get(toNode);
    if (chosen && this.edges.has(chosen)) return chosen;
    const list = this.outgoing.get(toNode);
    return list && list.length > 0 ? list[0] : null;
  }

  sampleEdgeAtDistance(
    edgeId: string,
    distance: number,
    outPose?: SplinePose
  ): SplinePose | null {
    const edge = this.edges.get(edgeId);
    if (!edge) return null;

    const clampedDist = THREE.MathUtils.clamp(distance, 0, edge.length);
    const u = clampedDist / edge.length;

    const pose: SplinePose = outPose ?? {
      position: new THREE.Vector3(),
      tangent: new THREE.Vector3(),
      normal: new THREE.Vector3(),
      quaternion: new THREE.Quaternion(),
      bankAngle: 0,
      edgeId,
      distanceAlongEdge: clampedDist,
    };

    edge.curve.getPointAt(u, pose.position);
    edge.curve.getTangentAt(u, pose.tangent).normalize();

    // Interpolate banking/cant angle
    let bank = 0;
    const ba = edge.bankAngles;
    if (ba.length === 1) {
      bank = ba[0];
    } else if (ba.length > 1) {
      const f = u * (ba.length - 1);
      const i0 = Math.floor(f);
      const i1 = Math.min(ba.length - 1, i0 + 1);
      bank = THREE.MathUtils.lerp(ba[i0], ba[i1], f - i0);
    }

    _side.crossVectors(_up, pose.tangent);
    if (_side.lengthSq() < 1e-6) _side.set(1, 0, 0);
    else _side.normalize();

    pose.normal.crossVectors(pose.tangent, _side).normalize();
    _bankQuat.setFromAxisAngle(pose.tangent, bank);
    pose.normal.applyQuaternion(_bankQuat);

    _lookMat.lookAt(pose.tangent, _origin, pose.normal);
    pose.quaternion.setFromRotationMatrix(_lookMat);
    pose.bankAngle = bank;
    pose.edgeId = edgeId;
    pose.distanceAlongEdge = clampedDist;
    return pose;
  }

  registerFollower(follower: TransitFollower): void {
    this.followers.set(follower.id, follower);
  }

  advanceFollower(id: string, dt: number): SplinePose | null {
    const f = this.followers.get(id);
    if (!f) return null;

    let dist = f.distance + f.speed * dt;
    let edgeId = f.edgeId;

    let guard = 8;
    while (guard-- > 0) {
      const edge = this.edges.get(edgeId);
      if (!edge) break;

      if (dist <= edge.length && dist >= 0) break;

      if (dist > edge.length) {
        const nextId = this.getNextEdge(edgeId);
        if (!nextId) {
          dist = edge.length;
          f.speed = 0;
          break;
        }
        dist -= edge.length;
        edgeId = nextId;
      } else {
        dist = 0;
        break;
      }
    }

    f.edgeId = edgeId;
    f.distance = dist;
    return this.sampleEdgeAtDistance(edgeId, dist);
  }

  sampleArticulatedChain(
    leadEdgeId: string,
    leadDistance: number,
    unitOffsets: number[],
    edgeHistory?: string[]
  ): ArticulatedUnitPose[] {
    const results: ArticulatedUnitPose[] = [];
    for (let i = 0; i < unitOffsets.length; i++) {
      let remaining = leadDistance - unitOffsets[i];
      let eId = leadEdgeId;

      if (remaining < 0 && edgeHistory && edgeHistory.length > 0) {
        for (let h = edgeHistory.length - 1; h >= 0 && remaining < 0; h--) {
          const prevEdge = edgeHistory[h];
          const prevLen = this.getEdgeLength(prevEdge);
          if (prevLen > 0) {
            remaining += prevLen;
            eId = prevEdge;
          }
        }
      }

      const pose = this.sampleEdgeAtDistance(eId, Math.max(0, remaining));
      if (pose) {
        results.push({ unitIndex: i, pose });
      }
    }
    return results;
  }

  queryAheadFollower(
    followerId: string,
    maxLookahead: number
  ): { follower: TransitFollower; gap: number } | null {
    const self = this.followers.get(followerId);
    if (!self) return null;

    let bestGap = Infinity;
    let bestOther: TransitFollower | null = null;

    // Check current edge and immediate next edge along switch path
    const nextEdgeId = this.getNextEdge(self.edgeId);
    const curEdgeLen = this.getEdgeLength(self.edgeId);

    for (const other of this.followers.values()) {
      if (other.id === followerId) continue;
      let gap = Infinity;
      if (other.edgeId === self.edgeId && other.distance > self.distance) {
        gap = other.distance - self.distance - other.length * 0.5 - self.length * 0.5;
      } else if (nextEdgeId && other.edgeId === nextEdgeId) {
        gap =
          curEdgeLen -
          self.distance +
          other.distance -
          other.length * 0.5 -
          self.length * 0.5;
      }

      if (gap >= 0 && gap <= maxLookahead && gap < bestGap) {
        bestGap = gap;
        bestOther = other;
      }
    }

    return bestOther ? { follower: bestOther, gap: bestGap } : null;
  }

  dispose(): void {
    this.edges.clear();
    this.outgoing.clear();
    this.switches.clear();
    this.followers.clear();
  }
}
