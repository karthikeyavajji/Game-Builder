import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';

export type PortalKind = 'mirror' | 'monitor' | 'scope';

export interface RenderPortalConfig {
  id: string;
  kind: PortalKind;
  displayMesh: THREE.Mesh;
  resolution?: number;
  maxDistance?: number;
  updateEveryNFrames?: number;
  frameOffset?: number;
  sourceCamera?: THREE.PerspectiveCamera;
  fov?: number;
  near?: number;
  far?: number;
  clipBias?: number;
}

interface PortalEntry {
  config: RenderPortalConfig;
  renderTarget: THREE.WebGLRenderTarget;
  camera: THREE.PerspectiveCamera;
  clipBias: number;
  maxDistanceSq: number;
  updateEveryNFrames: number;
  frameOffset: number;
}

const _frustum = new THREE.Frustum();
const _projScreenMat = new THREE.Matrix4();
const _mirrorPos = new THREE.Vector3();
const _mirrorNormal = new THREE.Vector3();
const _mirrorQuat = new THREE.Quaternion();
const _camPos = new THREE.Vector3();
const _view = new THREE.Vector3();
const _target = new THREE.Vector3();
const _lookAtPos = new THREE.Vector3();
const _up = new THREE.Vector3();
const _clipPlane = new THREE.Plane();
const _clipVec4 = new THREE.Vector4();
const _q = new THREE.Vector4();
const _normalMat = new THREE.Matrix3();
const _localZ = new THREE.Vector3(0, 0, 1);

export class RenderPortalManager implements Disposable {
  private readonly portals = new Map<string, PortalEntry>();
  private frameCounter = 0;

  register(config: RenderPortalConfig): THREE.Texture {
    this.unregister(config.id);

    const res = Math.max(64, Math.min(2048, config.resolution ?? 512));
    const renderTarget = new THREE.WebGLRenderTarget(res, res, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: true,
    });

    const aspect = 1;
    const camera =
      config.sourceCamera ??
      new THREE.PerspectiveCamera(
        config.fov ?? (config.kind === 'scope' ? 18 : 60),
        aspect,
        config.near ?? 0.1,
        config.far ?? 250
      );

    const entry: PortalEntry = {
      config,
      renderTarget,
      camera,
      clipBias: config.clipBias ?? 0.003,
      maxDistanceSq: (config.maxDistance ?? 80) * (config.maxDistance ?? 80),
      updateEveryNFrames: Math.max(1, config.updateEveryNFrames ?? 1),
      frameOffset: config.frameOffset ?? 0,
    };

    const mat = config.displayMesh.material;
    if (mat && !Array.isArray(mat) && 'map' in mat) {
      (mat as THREE.MeshStandardMaterial).map = renderTarget.texture;
      mat.needsUpdate = true;
    }

    this.portals.set(config.id, entry);
    return renderTarget.texture;
  }

  getTexture(id: string): THREE.Texture | null {
    return this.portals.get(id)?.renderTarget.texture ?? null;
  }

  getPortalCount(): number {
    return this.portals.size;
  }

  private updateMirrorCamera(
    portal: PortalEntry,
    mainCamera: THREE.PerspectiveCamera
  ): void {
    const mesh = portal.config.displayMesh;
    mesh.updateMatrixWorld(true);
    mesh.getWorldPosition(_mirrorPos);
    mesh.getWorldQuaternion(_mirrorQuat);
    _mirrorNormal.copy(_localZ).applyQuaternion(_mirrorQuat).normalize();

    mainCamera.getWorldPosition(_camPos);
    _view.subVectors(_mirrorPos, _camPos);

    // Back-face cull mirror if camera is behind mirror normal
    if (_view.dot(_mirrorNormal) > 0) return;

    _view.reflect(_mirrorNormal).negate().add(_mirrorPos);

    // Reflected lookAt target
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

    // Oblique near-plane clipping (Lengyel)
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
    _q.z = -1.0;
    _q.w = (1.0 + e[10]) / e[14];

    const cScale = 2.0 / _clipVec4.dot(_q);
    e[2] = _clipVec4.x * cScale;
    e[6] = _clipVec4.y * cScale;
    e[10] = _clipVec4.z * cScale + 1.0;
    e[14] = _clipVec4.w * cScale;
  }

  renderPortals(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    mainCamera: THREE.PerspectiveCamera
  ): number {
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

      if (config.kind === 'mirror') {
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

  unregister(id: string): void {
    const entry = this.portals.get(id);
    if (!entry) return;
    entry.renderTarget.dispose();
    this.portals.delete(id);
  }

  dispose(): void {
    for (const id of Array.from(this.portals.keys())) {
      this.unregister(id);
    }
  }
}
