// src/hud-and-replay/index.ts
import * as THREE from "three";
var _projVec = new THREE.Vector3();
var _camForward = new THREE.Vector3();
var _toTarget = new THREE.Vector3();
var _camWorldPos = new THREE.Vector3();
function projectWorldToViewport(worldPos, camera, viewportWidth, viewportHeight, clampMargin = 24, out = {
  x: 0,
  y: 0,
  clampedX: 0,
  clampedY: 0,
  ndcX: 0,
  ndcY: 0,
  ndcZ: 0,
  isBehindCamera: false,
  isOffScreen: false,
  edgeAngleRad: 0,
  distanceToCamera: 0
}) {
  camera.updateMatrixWorld();
  camera.getWorldPosition(_camWorldPos);
  camera.getWorldDirection(_camForward);
  _toTarget.subVectors(worldPos, _camWorldPos);
  out.distanceToCamera = _toTarget.length();
  const isBehind = _toTarget.dot(_camForward) < 0;
  _projVec.copy(worldPos).project(camera);
  let ndcX = _projVec.x;
  let ndcY = _projVec.y;
  if (isBehind || _projVec.z > 1) {
    ndcX = -ndcX;
    ndcY = -ndcY;
  }
  const halfW = viewportWidth * 0.5;
  const halfH = viewportHeight * 0.5;
  const sx = (ndcX * 0.5 + 0.5) * viewportWidth;
  const sy = (-ndcY * 0.5 + 0.5) * viewportHeight;
  const minX = clampMargin;
  const maxX = Math.max(clampMargin, viewportWidth - clampMargin);
  const minY = clampMargin;
  const maxY = Math.max(clampMargin, viewportHeight - clampMargin);
  const isOffScreen = isBehind || sx < minX || sx > maxX || sy < minY || sy > maxY;
  let clampedX = sx;
  let clampedY = sy;
  const dx = sx - halfW;
  const dy = sy - halfH;
  const angle = Math.atan2(dy, dx);
  if (isOffScreen) {
    const boundX = Math.max(1, halfW - clampMargin);
    const boundY = Math.max(1, halfH - clampMargin);
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const tx = Math.abs(cosA) > 1e-6 ? boundX / Math.abs(cosA) : Infinity;
    const ty = Math.abs(sinA) > 1e-6 ? boundY / Math.abs(sinA) : Infinity;
    const scale = Math.min(tx, ty);
    clampedX = halfW + cosA * scale;
    clampedY = halfH + sinA * scale;
  }
  out.x = sx;
  out.y = sy;
  out.clampedX = clampedX;
  out.clampedY = clampedY;
  out.ndcX = ndcX;
  out.ndcY = ndcY;
  out.ndcZ = _projVec.z;
  out.isBehindCamera = isBehind;
  out.isOffScreen = isOffScreen;
  out.edgeAngleRad = angle;
  return out;
}
var ScreenMarkerSpring = class {
  constructor(initialX = 0, initialY = 0, frequency = 14, dampingRatio = 1) {
    this.x = 0;
    this.y = 0;
    this.vx = 0;
    this.vy = 0;
    this.x = initialX;
    this.y = initialY;
    this.frequency = Math.max(0.5, frequency);
    this.dampingRatio = Math.max(0.1, dampingRatio);
  }
  snap(x, y) {
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
  }
  step(targetX, targetY, dt) {
    if (dt <= 0) return;
    const h = Math.min(0.05, dt);
    const omega = this.frequency;
    const zeta = this.dampingRatio;
    const ax = omega * omega * (targetX - this.x) - 2 * zeta * omega * this.vx;
    const ay = omega * omega * (targetY - this.y) - 2 * zeta * omega * this.vy;
    this.vx += ax * h;
    this.vy += ay * h;
    this.x += this.vx * h;
    this.y += this.vy * h;
  }
};
var StateReplayBuffer = class {
  constructor(capacity = 600) {
    this.head = 0;
    // index of oldest element
    this.count = 0;
    this.capacity = Math.max(2, Math.floor(capacity));
    this.ring = new Array(this.capacity);
  }
  get length() {
    return this.count;
  }
  get earliestTime() {
    if (this.count === 0) return 0;
    return this.ring[this.head].time;
  }
  get latestTime() {
    if (this.count === 0) return 0;
    const tail = (this.head + this.count - 1) % this.capacity;
    return this.ring[tail].time;
  }
  record(time, state, cloneFn) {
    let writeIdx;
    if (this.count < this.capacity) {
      writeIdx = (this.head + this.count) % this.capacity;
      this.count++;
    } else {
      writeIdx = this.head;
      this.head = (this.head + 1) % this.capacity;
    }
    const existing = this.ring[writeIdx];
    if (existing) {
      existing.time = time;
      existing.state = cloneFn ? cloneFn(state, existing.state) : state;
    } else {
      this.ring[writeIdx] = {
        time,
        state: cloneFn ? cloneFn(state) : state
      };
    }
  }
  sampleAtTime(time, out, interpolator) {
    if (this.count === 0) return null;
    const first = this.at(0);
    if (this.count === 1 || time <= first.time) {
      return interpolator ? interpolator(first.state, first.state, 0, out) : first.state;
    }
    const last = this.at(this.count - 1);
    if (time >= last.time) {
      return interpolator ? interpolator(last.state, last.state, 1, out) : last.state;
    }
    let lo = 0;
    let hi = this.count - 1;
    while (hi - lo > 1) {
      const mid = lo + hi >>> 1;
      if (this.at(mid).time <= time) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    const a = this.at(lo);
    const b = this.at(lo + 1);
    const span = b.time - a.time;
    const alpha = span > 1e-8 ? THREE.MathUtils.clamp((time - a.time) / span, 0, 1) : 0;
    if (interpolator) {
      return interpolator(a.state, b.state, alpha, out);
    }
    return alpha < 0.5 ? a.state : b.state;
  }
  clear() {
    this.ring.fill(void 0);
    this.head = 0;
    this.count = 0;
  }
  dispose() {
    this.clear();
  }
  at(logicalIndex) {
    const physical = (this.head + logicalIndex) % this.capacity;
    return this.ring[physical];
  }
};
export {
  ScreenMarkerSpring,
  StateReplayBuffer,
  projectWorldToViewport
};
//# sourceMappingURL=index.js.map
