// src/render-portals/index.ts
import * as THREE from "three";
var _frustum = new THREE.Frustum();
var _projScreenMat = new THREE.Matrix4();
var _mirrorPos = new THREE.Vector3();
var _mirrorNormal = new THREE.Vector3();
var _mirrorQuat = new THREE.Quaternion();
var _camPos = new THREE.Vector3();
var _view = new THREE.Vector3();
var _target = new THREE.Vector3();
var _lookAtPos = new THREE.Vector3();
var _up = new THREE.Vector3();
var _clipPlane = new THREE.Plane();
var _clipVec4 = new THREE.Vector4();
var _q = new THREE.Vector4();
var _normalMat = new THREE.Matrix3();
var _localZ = new THREE.Vector3(0, 0, 1);
var RenderPortalManager = class {
  constructor() {
    this.portals = /* @__PURE__ */ new Map();
    this.frameCounter = 0;
  }
  register(config) {
    this.unregister(config.id);
    const res = Math.max(64, Math.min(2048, config.resolution ?? 512));
    const renderTarget = new THREE.WebGLRenderTarget(res, res, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: true
    });
    const aspect = 1;
    const camera = config.sourceCamera ?? new THREE.PerspectiveCamera(
      config.fov ?? (config.kind === "scope" ? 18 : 60),
      aspect,
      config.near ?? 0.1,
      config.far ?? 250
    );
    const entry = {
      config,
      renderTarget,
      camera,
      clipBias: config.clipBias ?? 3e-3,
      maxDistanceSq: (config.maxDistance ?? 80) * (config.maxDistance ?? 80),
      updateEveryNFrames: Math.max(1, config.updateEveryNFrames ?? 1),
      frameOffset: config.frameOffset ?? 0
    };
    const mat = config.displayMesh.material;
    if (mat && !Array.isArray(mat) && "map" in mat) {
      mat.map = renderTarget.texture;
      mat.needsUpdate = true;
    }
    this.portals.set(config.id, entry);
    return renderTarget.texture;
  }
  getTexture(id) {
    return this.portals.get(id)?.renderTarget.texture ?? null;
  }
  getPortalCount() {
    return this.portals.size;
  }
  updateMirrorCamera(portal, mainCamera) {
    const mesh = portal.config.displayMesh;
    mesh.updateMatrixWorld(true);
    mesh.getWorldPosition(_mirrorPos);
    mesh.getWorldQuaternion(_mirrorQuat);
    _mirrorNormal.copy(_localZ).applyQuaternion(_mirrorQuat).normalize();
    mainCamera.getWorldPosition(_camPos);
    _view.subVectors(_mirrorPos, _camPos);
    if (_view.dot(_mirrorNormal) > 0) return;
    _view.reflect(_mirrorNormal).negate().add(_mirrorPos);
    _lookAtPos.set(0, 0, -1).applyQuaternion(mainCamera.quaternion).add(_camPos);
    _target.subVectors(_mirrorPos, _lookAtPos).reflect(_mirrorNormal).negate().add(_mirrorPos);
    _up.set(0, 1, 0).applyQuaternion(mainCamera.quaternion);
    _up.reflect(_mirrorNormal).negate();
    const pCam = portal.camera;
    pCam.fov = mainCamera.fov;
    pCam.aspect = mainCamera.aspect;
    pCam.near = mainCamera.near;
    pCam.far = mainCamera.far;
    pCam.position.copy(_view);
    pCam.up.copy(_up);
    pCam.lookAt(_target);
    pCam.updateMatrixWorld(true);
    pCam.updateProjectionMatrix();
    _clipPlane.setFromNormalAndCoplanarPoint(_mirrorNormal, _mirrorPos);
    _clipPlane.applyMatrix4(pCam.matrixWorldInverse);
    _clipVec4.set(
      _clipPlane.normal.x,
      _clipPlane.normal.y,
      _clipPlane.normal.z,
      _clipPlane.constant + portal.clipBias
    );
    const proj = pCam.projectionMatrix;
    const e = proj.elements;
    _q.x = (Math.sign(_clipVec4.x) + e[8]) / e[0];
    _q.y = (Math.sign(_clipVec4.y) + e[9]) / e[5];
    _q.z = -1;
    _q.w = (1 + e[10]) / e[14];
    const cScale = 2 / _clipVec4.dot(_q);
    e[2] = _clipVec4.x * cScale;
    e[6] = _clipVec4.y * cScale;
    e[10] = _clipVec4.z * cScale + 1;
    e[14] = _clipVec4.w * cScale;
  }
  renderPortals(renderer, scene, mainCamera) {
    this.frameCounter++;
    mainCamera.updateMatrixWorld();
    _projScreenMat.multiplyMatrices(
      mainCamera.projectionMatrix,
      mainCamera.matrixWorldInverse
    );
    _frustum.setFromProjectionMatrix(_projScreenMat);
    mainCamera.getWorldPosition(_camPos);
    let renderedCount = 0;
    const prevTarget = renderer.getRenderTarget();
    for (const entry of this.portals.values()) {
      const { config, renderTarget, camera } = entry;
      if (!config.displayMesh.visible) continue;
      if ((this.frameCounter + entry.frameOffset) % entry.updateEveryNFrames !== 0) {
        continue;
      }
      config.displayMesh.getWorldPosition(_mirrorPos);
      if (_mirrorPos.distanceToSquared(_camPos) > entry.maxDistanceSq) continue;
      if (!_frustum.intersectsObject(config.displayMesh)) continue;
      if (config.kind === "mirror") {
        this.updateMirrorCamera(entry, mainCamera);
      } else {
        camera.updateMatrixWorld(true);
        _normalMat.getNormalMatrix(camera.matrixWorldInverse);
      }
      const prevVis = config.displayMesh.visible;
      config.displayMesh.visible = false;
      renderer.setRenderTarget(renderTarget);
      renderer.clear();
      renderer.render(scene, camera);
      config.displayMesh.visible = prevVis;
      renderedCount++;
    }
    renderer.setRenderTarget(prevTarget);
    return renderedCount;
  }
  unregister(id) {
    const entry = this.portals.get(id);
    if (!entry) return;
    entry.renderTarget.dispose();
    this.portals.delete(id);
  }
  dispose() {
    for (const id of Array.from(this.portals.keys())) {
      this.unregister(id);
    }
  }
};
export {
  RenderPortalManager
};
//# sourceMappingURL=index.js.map
