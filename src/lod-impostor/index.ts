import * as THREE from 'three';
import type { Disposable } from '../contracts/index.js';

export interface ImpostorBakeOptions {
  angles?: number;
  cellSize?: number;
  renderer?: THREE.WebGLRenderer;
}

export interface ImpostorAtlasResult extends Disposable {
  texture: THREE.Texture;
  angles: number;
  boundsSize: THREE.Vector3;
  boundsCenter: THREE.Vector3;
  createBillboardMesh(materialOverrides?: Partial<THREE.MeshStandardMaterialParameters>): THREE.Mesh;
}

export interface LODClusterOptions {
  mediumDistance?: number;
  impostorDistance?: number;
  cullDistance?: number;
}

const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _center = new THREE.Vector3();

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
  let renderTarget: THREE.WebGLRenderTarget | null = null;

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

    renderer.setScissorTest(false);
    renderer.setClearAlpha(prevClearAlpha);
    renderer.setRenderTarget(prevTarget);
    texture = renderTarget.texture;
  } else {
    // Pure-CPU procedural silhouette DataTexture fallback for headless Node
    const w = 16;
    const h = 16;
    const data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const dx = (x / (w - 1)) * 2 - 1;
        const dy = (y / (h - 1)) * 2 - 1;
        const inside = dx * dx + dy * dy <= 0.85;
        data[idx] = 160;
        data[idx + 1] = 175;
        data[idx + 2] = 185;
        data[idx + 3] = inside ? 255 : 0;
      }
    }
    const dt = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
    dt.colorSpace = THREE.SRGBColorSpace;
    dt.needsUpdate = true;
    texture = dt;
  }

  const createdGeometries: THREE.BufferGeometry[] = [];
  const createdMaterials: THREE.Material[] = [];

  return {
    texture,
    angles,
    boundsSize,
    boundsCenter,
    createBillboardMesh(materialOverrides) {
      const cardW = Math.max(boundsSize.x, boundsSize.z, 0.1);
      const cardH = Math.max(boundsSize.y, 0.1);
      const geo = createCrossCardGeometry(cardW, cardH);
      // Adjust UV x to sample first cell of atlas
      if (angles > 1 && renderTarget) {
        const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
        for (let i = 0; i < uv.count; i++) {
          uv.setX(i, uv.getX(i) / angles);
        }
        uv.needsUpdate = true;
      }

      const mat = new THREE.MeshStandardMaterial({
        map: texture,
        alphaTest: 0.4,
        transparent: true,
        side: THREE.DoubleSide,
        roughness: 0.85,
        metalness: 0.05,
        ...materialOverrides,
      });
      createdGeometries.push(geo);
      createdMaterials.push(mat);

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(boundsCenter);
      return mesh;
    },
    dispose() {
      renderTarget?.dispose();
      texture.dispose();
      for (const g of createdGeometries) g.dispose();
      for (const m of createdMaterials) m.dispose();
    },
  };
}

export class ImpostorLODManager implements Disposable {
  private readonly atlases: ImpostorAtlasResult[] = [];
  private readonly lodGroups: THREE.LOD[] = [];
  private readonly instancedBatches: THREE.InstancedMesh[] = [];

  createLOD(
    highDetail: THREE.Object3D,
    options?: LODClusterOptions & ImpostorBakeOptions
  ): THREE.LOD {
    const atlas = bakeImpostorAtlas(highDetail, options);
    this.atlases.push(atlas);

    const lod = new THREE.LOD();
    lod.addLevel(highDetail, 0);

    const billboard = atlas.createBillboardMesh();
    lod.addLevel(billboard, options?.impostorDistance ?? 35);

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
    for (let i = 0; i < this.lodGroups.length; i++) {
      this.lodGroups[i].update(camera);
    }
  }

  dispose(): void {
    for (let i = 0; i < this.atlases.length; i++) {
      this.atlases[i].dispose();
    }
    this.atlases.length = 0;
    this.lodGroups.length = 0;
    this.instancedBatches.length = 0;
  }
}
