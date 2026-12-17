import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';

export interface ImpostorBakeOptions {
  angles?: number;
  cellSize?: number;
  bakeNormals?: boolean;
  renderer?: THREE.WebGLRenderer;
}

export interface ImpostorBillboardOptions extends Partial<THREE.MeshStandardMaterialParameters> {
  billboardMode?: 'cross-card' | 'camera-facing';
}

export interface ImpostorAtlasResult extends Disposable {
  texture: THREE.Texture;
  normalTexture: THREE.Texture | null;
  angles: number;
  boundsSize: THREE.Vector3;
  boundsCenter: THREE.Vector3;
  createBillboardMesh(options?: ImpostorBillboardOptions): THREE.Mesh;
  updateImpostorView(
    billboardMesh: THREE.Mesh,
    cameraPosition: THREE.Vector3
  ): number;
}

export interface LODClusterOptions {
  mediumDistance?: number;
  impostorDistance?: number;
  cullDistance?: number;
}

const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _center = new THREE.Vector3();
const _meshWorldPos = new THREE.Vector3();
const _meshWorldQuat = new THREE.Quaternion();
const _invQuat = new THREE.Quaternion();
const _localCamDir = new THREE.Vector3();

export function computeImpostorCellIndex(
  impostorWorldPos: THREE.Vector3,
  cameraPosition: THREE.Vector3,
  angles: number,
  impostorWorldQuat?: THREE.Quaternion
): number {
  const count = Math.max(1, angles);
  if (count === 1) return 0;

  _localCamDir.subVectors(cameraPosition, impostorWorldPos);
  _localCamDir.y = 0;
  if (_localCamDir.lengthSq() < 1e-8) return 0;

  if (impostorWorldQuat) {
    _invQuat.copy(impostorWorldQuat).invert();
    _localCamDir.applyQuaternion(_invQuat);
  }

  let azimuth = Math.atan2(_localCamDir.x, _localCamDir.z);
  if (azimuth < 0) azimuth += Math.PI * 2;
  const step = (Math.PI * 2) / count;
  return Math.floor((azimuth + step * 0.5) / step) % count;
}

function createCrossCardGeometry(width: number, height: number): THREE.BufferGeometry {
  const geoA = new THREE.PlaneGeometry(width, height);
  const geoB = new THREE.PlaneGeometry(width, height);
  geoB.rotateY(Math.PI * 0.5);

  const posA = geoA.getAttribute('position');
  const posB = geoB.getAttribute('position');
  const normA = geoA.getAttribute('normal');
  const normB = geoB.getAttribute('normal');
  const uvA = geoA.getAttribute('uv');
  const uvB = geoB.getAttribute('uv');

  const countA = posA.count;
  const countB = posB.count;
  const total = countA + countB;

  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  const uvs = new Float32Array(total * 2);

  positions.set(posA.array as Float32Array, 0);
  positions.set(posB.array as Float32Array, countA * 3);
  normals.set(normA.array as Float32Array, 0);
  normals.set(normB.array as Float32Array, countA * 3);
  uvs.set(uvA.array as Float32Array, 0);
  uvs.set(uvB.array as Float32Array, countA * 2);

  const idxA = geoA.getIndex()!;
  const idxB = geoB.getIndex()!;
  const indices = new Uint16Array(idxA.count + idxB.count);
  for (let i = 0; i < idxA.count; i++) indices[i] = idxA.getX(i);
  for (let i = 0; i < idxB.count; i++) indices[idxA.count + i] = idxB.getX(i) + countA;

  geoA.dispose();
  geoB.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

export function bakeImpostorAtlas(
  sourceObject: THREE.Object3D,
  options?: ImpostorBakeOptions
): ImpostorAtlasResult {
  const angles = Math.max(1, Math.min(16, options?.angles ?? 8));
  const cellSize = Math.max(32, Math.min(512, options?.cellSize ?? 128));
  const bakeNormals = options?.bakeNormals ?? false;

  sourceObject.updateMatrixWorld(true);
  _box.setFromObject(sourceObject);
  if (_box.isEmpty()) {
    _box.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
  }
  _box.getSize(_size);
  _box.getCenter(_center);

  const boundsSize = _size.clone();
  const boundsCenter = _center.clone();
  const maxDim = Math.max(boundsSize.x, boundsSize.y, boundsSize.z, 0.01);

  let texture: THREE.Texture;
  let normalTexture: THREE.Texture | null = null;
  let renderTarget: THREE.WebGLRenderTarget | null = null;
  let normalRenderTarget: THREE.WebGLRenderTarget | null = null;

  if (options?.renderer && typeof WebGL2RenderingContext !== 'undefined') {
    const renderer = options.renderer;
    const width = cellSize * angles;
    const height = cellSize;
    renderTarget = new THREE.WebGLRenderTarget(width, height, {
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    });

    const bakeScene = new THREE.Scene();
    const clone = sourceObject.clone(true);
    clone.position.sub(boundsCenter);
    bakeScene.add(clone);
    bakeScene.add(new THREE.AmbientLight(0xffffff, 1.4));
    const dir = new THREE.DirectionalLight(0xffffff, 1.2);
    dir.position.set(1, 2, 1.5);
    bakeScene.add(dir);

    const half = maxDim * 0.6;
    const ortho = new THREE.OrthographicCamera(-half, half, half, -half, 0.01, maxDim * 6);
    const prevTarget = renderer.getRenderTarget();
    const prevClearAlpha = renderer.getClearAlpha();
    const prevOverride = bakeScene.overrideMaterial;

    renderer.setRenderTarget(renderTarget);
    renderer.setClearAlpha(0);
    renderer.setScissorTest(true);

    for (let i = 0; i < angles; i++) {
      const yaw = (i / angles) * Math.PI * 2;
      const dist = maxDim * 2;
      ortho.position.set(Math.sin(yaw) * dist, 0, Math.cos(yaw) * dist);
      ortho.lookAt(0, 0, 0);
      ortho.updateMatrixWorld();

      renderer.setViewport(i * cellSize, 0, cellSize, cellSize);
      renderer.setScissor(i * cellSize, 0, cellSize, cellSize);
      renderer.clear();
      renderer.render(bakeScene, ortho);
    }
    texture = renderTarget.texture;

    if (bakeNormals) {
      normalRenderTarget = new THREE.WebGLRenderTarget(width, height, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
      });
      const normMat = new THREE.MeshNormalMaterial();
      bakeScene.overrideMaterial = normMat;
      renderer.setRenderTarget(normalRenderTarget);
      for (let i = 0; i < angles; i++) {
        const yaw = (i / angles) * Math.PI * 2;
        const dist = maxDim * 2;
        ortho.position.set(Math.sin(yaw) * dist, 0, Math.cos(yaw) * dist);
        ortho.lookAt(0, 0, 0);
        ortho.updateMatrixWorld();

        renderer.setViewport(i * cellSize, 0, cellSize, cellSize);
        renderer.setScissor(i * cellSize, 0, cellSize, cellSize);
        renderer.clear();
        renderer.render(bakeScene, ortho);
      }
      bakeScene.overrideMaterial = prevOverride;
      normMat.dispose();
      normalTexture = normalRenderTarget.texture;
    }

    renderer.setScissorTest(false);
    renderer.setClearAlpha(prevClearAlpha);
    renderer.setRenderTarget(prevTarget);
  } else {
    // Pure-CPU procedural multi-cell silhouette DataTexture fallback for headless Node
    const w = 16 * angles;
    const h = 16;
    const data = new Uint8Array(w * h * 4);
    for (let a = 0; a < angles; a++) {
      const shade = 140 + Math.floor((a / angles) * 60);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < 16; x++) {
          const idx = (y * w + a * 16 + x) * 4;
          const dx = (x / 15) * 2 - 1;
          const dy = (y / 15) * 2 - 1;
          const inside = dx * dx + dy * dy <= 0.85;
          data[idx] = shade;
          data[idx + 1] = 175;
          data[idx + 2] = 185;
          data[idx + 3] = inside ? 255 : 0;
        }
      }
    }
    const dt = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
    dt.colorSpace = THREE.SRGBColorSpace;
    dt.needsUpdate = true;
    texture = dt;

    if (bakeNormals) {
      const nData = new Uint8Array(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        nData[i * 4] = 128;
        nData[i * 4 + 1] = 128;
        nData[i * 4 + 2] = 255;
        nData[i * 4 + 3] = data[i * 4 + 3];
      }
      const ndt = new THREE.DataTexture(nData, w, h, THREE.RGBAFormat);
      ndt.needsUpdate = true;
      normalTexture = ndt;
    }
  }

  const createdGeometries: THREE.BufferGeometry[] = [];
  const createdMaterials: THREE.Material[] = [];

  const updateImpostorView = (
    billboardMesh: THREE.Mesh,
    cameraPosition: THREE.Vector3
  ): number => {
    billboardMesh.updateMatrixWorld(true);
    billboardMesh.getWorldPosition(_meshWorldPos);
    if (billboardMesh.parent) {
      billboardMesh.parent.getWorldQuaternion(_meshWorldQuat);
    } else {
      _meshWorldQuat.identity();
    }

    const mode = billboardMesh.userData.billboardMode as 'cross-card' | 'camera-facing' | undefined;
    if (mode === 'camera-facing') {
      const dx = cameraPosition.x - _meshWorldPos.x;
      const dz = cameraPosition.z - _meshWorldPos.z;
      if (dx * dx + dz * dz > 1e-6) {
        billboardMesh.rotation.y = Math.atan2(dx, dz);
      }
    }

    const cellIdx = computeImpostorCellIndex(
      _meshWorldPos,
      cameraPosition,
      angles,
      _meshWorldQuat
    );
    const cellUniform = billboardMesh.userData.uImpostorCell as { value: number } | undefined;
    if (cellUniform) {
      cellUniform.value = cellIdx;
    }
    return cellIdx;
  };

  return {
    texture,
    normalTexture,
    angles,
    boundsSize,
    boundsCenter,
    createBillboardMesh(billboardOptions) {
      const { billboardMode = 'cross-card', ...materialOverrides } = billboardOptions ?? {};
      const cardW = Math.max(boundsSize.x, boundsSize.z, 0.1);
      const cardH = Math.max(boundsSize.y, 0.1);
      const geo =
        billboardMode === 'camera-facing'
          ? new THREE.PlaneGeometry(cardW, cardH)
          : createCrossCardGeometry(cardW, cardH);

      const uImpostorCell = { value: 0 };
      const uImpostorAngles = { value: angles };

      const mat = new THREE.MeshStandardMaterial({
        map: texture,
        normalMap: normalTexture,
        alphaTest: 0.4,
        transparent: true,
        side: THREE.DoubleSide,
        roughness: 0.85,
        metalness: 0.05,
        ...materialOverrides,
      });

      const prevCompile = mat.onBeforeCompile;
      mat.onBeforeCompile = (shader, renderer) => {
        if (prevCompile) prevCompile(shader, renderer);
        shader.uniforms.uImpostorCell = uImpostorCell;
        shader.uniforms.uImpostorAngles = uImpostorAngles;

        shader.vertexShader =
          `varying vec2 vImpostorUv;\n` +
          shader.vertexShader.replace(
            '#include <uv_vertex>',
            `#include <uv_vertex>\nvImpostorUv = uv;`
          );

        shader.fragmentShader =
          `
          uniform float uImpostorCell;
          uniform float uImpostorAngles;
          varying vec2 vImpostorUv;
          ` +
          shader.fragmentShader.replace(
            '#include <map_fragment>',
            `
            vec2 impostorAtlasUv = vec2((vImpostorUv.x + uImpostorCell) / max(1.0, uImpostorAngles), vImpostorUv.y);
            #ifdef USE_MAP
              vec4 sampledDiffuseColor = texture2D( map, impostorAtlasUv );
              diffuseColor *= sampledDiffuseColor;
            #endif
            `
          );
      };
      mat.needsUpdate = true;

      createdGeometries.push(geo);
      createdMaterials.push(mat);

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(boundsCenter);
      mesh.userData.uImpostorCell = uImpostorCell;
      mesh.userData.uImpostorAngles = uImpostorAngles;
      mesh.userData.billboardMode = billboardMode;
      return mesh;
    },
    updateImpostorView,
    dispose() {
      renderTarget?.dispose();
      normalRenderTarget?.dispose();
      texture.dispose();
      normalTexture?.dispose();
      for (const g of createdGeometries) g.dispose();
      for (const m of createdMaterials) m.dispose();
    },
  };
}

export class ImpostorLODManager implements Disposable {
  private readonly atlases: ImpostorAtlasResult[] = [];
  private readonly lodGroups: THREE.LOD[] = [];
  private readonly billboardEntries: Array<{
    atlas: ImpostorAtlasResult;
    mesh: THREE.Mesh;
  }> = [];
  private readonly instancedBatches: THREE.InstancedMesh[] = [];
  private readonly camPosTmp = new THREE.Vector3();

  createLOD(
    highDetail: THREE.Object3D,
    options?: LODClusterOptions & ImpostorBakeOptions & { billboardMode?: 'cross-card' | 'camera-facing' }
  ): THREE.LOD {
    const atlas = bakeImpostorAtlas(highDetail, options);
    this.atlases.push(atlas);

    const lod = new THREE.LOD();
    lod.addLevel(highDetail, 0);

    const billboard = atlas.createBillboardMesh({ billboardMode: options?.billboardMode });
    lod.addLevel(billboard, options?.impostorDistance ?? 35);
    this.billboardEntries.push({ atlas, mesh: billboard });

    if (options?.cullDistance && options.cullDistance > (options.impostorDistance ?? 35)) {
      const empty = new THREE.Object3D();
      lod.addLevel(empty, options.cullDistance);
    }

    this.lodGroups.push(lod);
    return lod;
  }

  createInstancedImpostorCluster(
    sourceObject: THREE.Object3D,
    transforms: THREE.Matrix4[],
    options?: ImpostorBakeOptions
  ): THREE.InstancedMesh {
    const atlas = bakeImpostorAtlas(sourceObject, options);
    this.atlases.push(atlas);

    const sampleMesh = atlas.createBillboardMesh();
    const inst = new THREE.InstancedMesh(
      sampleMesh.geometry,
      sampleMesh.material,
      Math.max(1, transforms.length)
    );
    for (let i = 0; i < transforms.length; i++) {
      inst.setMatrixAt(i, transforms[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    this.instancedBatches.push(inst);
    return inst;
  }

  update(camera: THREE.Camera): void {
    camera.getWorldPosition(this.camPosTmp);
    for (let i = 0; i < this.lodGroups.length; i++) {
      this.lodGroups[i].update(camera);
    }
    for (let i = 0; i < this.billboardEntries.length; i++) {
      const entry = this.billboardEntries[i];
      entry.atlas.updateImpostorView(entry.mesh, this.camPosTmp);
    }
  }

  dispose(): void {
    for (let i = 0; i < this.atlases.length; i++) {
      this.atlases[i].dispose();
    }
    this.atlases.length = 0;
    this.lodGroups.length = 0;
    this.billboardEntries.length = 0;
    this.instancedBatches.length = 0;
  }
}
