import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as THREE from 'three';

import type { ColliderSyncAdapter, PhysicsBodyProxy } from '../src/contracts/index.js';
import { LIBRARY_MANIFEST, listSubpaths } from '../src/manifest/index.js';
import { fractureGeometry, FractureSystem } from '../src/fracture/index.js';
import { sliceGeometry, extractTriangleSoup, computeSoupMetrics } from '../src/mesh-slice/index.js';
import { applyRadialDeform, applyPolylineTrench } from '../src/terrain-sculpt/index.js';
import { DecalPool } from '../src/decal-pool/index.js';
import { RagdollSolver } from '../src/ragdoll/index.js';
import { PlatformRiderTracker } from '../src/platform-motion/index.js';
import { HullBuoyancySolver } from '../src/hull-buoyancy/index.js';
import { ConstraintChain, VehicleSuspensionSystem, computeAckermannAngles } from '../src/constraint-chains/index.js';
import { TearableClothSolver } from '../src/cloth-tear/index.js';
import { WaterRippleSimulator, createInteractiveWaterMaterial, sampleCausticPattern } from '../src/water-ripples/index.js';
import { patchAtmosphericFog, createAtmosphericSkyDome, PrecipitationSystem } from '../src/weather-atmosphere/index.js';
import { FoliageWakeController } from '../src/foliage-wake/index.js';
import { patchSurfaceDetail } from '../src/surface-detail/index.js';
import { CrowdAvoidanceSolver, GridFlowField } from '../src/crowd-avoidance/index.js';
import { SplineTransitNetwork } from '../src/spline-transit/index.js';
import { evaluateSight, evaluateCoverPoints } from '../src/spatial-perception/index.js';
import { RenderPortalManager } from '../src/render-portals/index.js';
import { ImpostorLODManager } from '../src/lod-impostor/index.js';
import { CinemaCameraRig } from '../src/camera-rig/index.js';
import { GPUParticlePool, RibbonTrail } from '../src/gpu-particles/index.js';
import { FoleyAudioEngine, computeDopplerPitch } from '../src/foley-audio/index.js';
import { splitOBBByRatio, insetPolygon2D, extrudeProfileWithCap, generatePlanarGraph, solveSocketAttachment } from '../src/grammar-layout/index.js';
import { MultiLimbGaitController } from '../src/ik-locomotion/index.js';

function assertFiniteVec3(v: THREE.Vector3, label: string): void {
  assert.ok(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z), `Non-finite vec3 at ${label}`);
}

function assertFiniteBufferAttr(geo: THREE.BufferGeometry, attrName: string): void {
  const attr = geo.getAttribute(attrName);
  assert.ok(attr, `Missing attribute ${attrName}`);
  const arr = attr.array as ArrayLike<number>;
  for (let i = 0; i < arr.length; i++) {
    assert.ok(Number.isFinite(arr[i]), `NaN/Inf in ${attrName}[${i}]`);
  }
}

async function testSubpathImportsAndDistSafety(): Promise<void> {
  const root = process.cwd();
  const distDir = path.join(root, 'dist');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    exports: Record<string, unknown>;
  };

  const subpaths = listSubpaths();
  assert.equal(subpaths.length, 25, 'Manifest must list all 25 subpaths');

  for (const sp of subpaths) {
    assert.ok(pkg.exports[sp], `package.json missing export for ${sp}`);
    const folder = sp.slice(2);
    const jsPath = path.join(distDir, folder, 'index.js');
    const dtsPath = path.join(distDir, folder, 'index.d.ts');
    assert.ok(fs.existsSync(jsPath), `Missing built JS for ${sp}: ${jsPath}`);
    assert.ok(fs.existsSync(dtsPath), `Missing built .d.ts for ${sp}: ${dtsPath}`);

    const code = fs.readFileSync(jsPath, 'utf8');
    // Verify three is never bundled into dist/
    assert.ok(!code.includes('WebGLRenderer.js'), `Found bundled three internals in ${jsPath}`);
    assert.ok(!code.includes('THREE.REVISION'), `Found bundled THREE.REVISION in ${jsPath}`);

    // Dynamic headless Node import of compiled ESM module
    const mod = (await import(pathToFileURL(jsPath).href)) as Record<string, unknown>;
    if (sp !== './contracts') {
      assert.ok(Object.keys(mod).length > 0, `Empty exports for ${sp}`);
    }
  }
}

function testZeroRegexInSrc(): void {
  const srcDir = path.join(process.cwd(), 'src');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) files.push(full);
    }
  };
  walk(srcDir);

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(!content.includes('new RegExp'), `Forbidden RegExp constructor in ${file}`);
    assert.ok(!content.includes('.match('), `Forbidden .match( in ${file}`);
    // Check for regex literal patterns after = or ( or ,
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;
      assert.ok(!trimmed.includes('replace(/'), `Forbidden regex replace in ${file}:${i + 1}`);
      assert.ok(!trimmed.includes('.test('), `Forbidden regex .test( in ${file}:${i + 1}`);
    }
  }
}

function testFractureAndSupportGraph(): void {
  const box = new THREE.BoxGeometry(2, 4, 2);
  const res = fractureGeometry(box, {
    shardCount: 12,
    impactPoint: new THREE.Vector3(0, 1.5, 0),
    seed: 101,
    anchorPlane: new THREE.Plane(new THREE.Vector3(0, 1, 0), 1.6),
  });
  box.dispose();

  assert.ok(res.shards.length >= 6, `Expected >= 6 shards, got ${res.shards.length}`);
  assert.ok(res.anchorIds.length >= 1, 'Expected at least 1 anchored base shard');

  // Verify exterior (group 0) and interior cap (group 1) material groups + finite attributes
  let hasCapGroup = false;
  for (const s of res.shards) {
    assertFiniteBufferAttr(s.geometry, 'position');
    assertFiniteBufferAttr(s.geometry, 'normal');
    assertFiniteBufferAttr(s.geometry, 'uv');
    if (s.geometry.groups.some((g) => g.materialIndex === 1)) {
      hasCapGroup = true;
    }
  }
  assert.ok(hasCapGroup, 'Expected interior cap material group 1 on fractured shards');

  const group = new THREE.Group();
  const sys = new FractureSystem(group);
  const mat = new THREE.MeshStandardMaterial();
  sys.addFracturedResult(res, [mat, mat]);

  // Break all anchored base shards -> floating upper shards must detach via BFS
  for (const aid of res.anchorIds) {
    sys.breakShard(aid);
  }
  const allBroken = sys.getAllShards().every((s) => s.broken);
  assert.ok(allBroken, 'Expected all floating shards to detach when base anchors break');

  for (let i = 0; i < 10; i++) {
    sys.update(1 / 60, () => ({ height: 0 }));
  }
  for (const s of sys.getAllShards()) {
    assertFiniteVec3(s.mesh.position, `fracture shard ${s.id}`);
  }
  sys.dispose();
  mat.dispose();
}

function testMeshSlice(): void {
  const cyl = new THREE.CylinderGeometry(1, 1, 3, 16);
  const origMetrics = computeSoupMetrics(extractTriangleSoup(cyl));
  const sliced = sliceGeometry(
    cyl,
    new THREE.Plane(new THREE.Vector3(0.4, 0.9, 0.1).normalize(), -0.2)
  );
  cyl.dispose();

  assert.ok(sliced.positive && sliced.negative, 'Expected both positive and negative halves');
  assertFiniteBufferAttr(sliced.positive.geometry, 'position');
  assertFiniteBufferAttr(sliced.negative.geometry, 'position');

  const totalVol = sliced.positive.volume + sliced.negative.volume;
  assert.ok(
    Math.abs(totalVol - origMetrics.volume) < origMetrics.volume * 0.05,
    `Volume conservation failed: ${totalVol} vs ${origMetrics.volume}`
  );

  assert.ok(
    sliced.positive.geometry.groups.some((g) => g.materialIndex === 1),
    'Positive half missing cap group 1'
  );
  assert.ok(
    sliced.negative.geometry.groups.some((g) => g.materialIndex === 1),
    'Negative half missing cap group 1'
  );

  sliced.positive.geometry.dispose();
  sliced.negative.geometry.dispose();
}

function testTerrainSculpt(): void {
  const terrain = new THREE.PlaneGeometry(20, 20, 20, 20);
  terrain.rotateX(-Math.PI * 0.5);

  let rebuiltId = '';
  const adapter: ColliderSyncAdapter = {
    invalidateCollider() {},
    rebuildMeshCollider(id) {
      rebuiltId = id;
    },
    removeCollider() {},
  };

  const res = applyRadialDeform(terrain, {
    centerLocal: new THREE.Vector3(0, 0, 0),
    radius: 3,
    depth: 1.2,
    rimHeight: 0.3,
    scorchColor: new THREE.Color(0x111111),
    createColorAttribute: true,
    colliderAdapter: adapter,
    chunkId: 'chunk_0',
  });

  assert.ok(res.modifiedVertexCount > 0, 'Expected modified vertices');
  assert.ok(!res.dirtyBox.isEmpty(), 'Expected non-empty dirty Box3');
  assert.equal(rebuiltId, 'chunk_0', 'Expected ColliderSyncAdapter rebuild callback');
  assertFiniteBufferAttr(terrain, 'position');
  assertFiniteBufferAttr(terrain, 'normal');

  const trench = applyPolylineTrench(terrain, {
    pointsLocal: [new THREE.Vector3(-4, 0, -4), new THREE.Vector3(4, 0, 4)],
    width: 2,
    depth: 0.6,
  });
  assert.ok(trench.modifiedVertexCount > 0, 'Expected trench modified vertices');
  terrain.dispose();
}

function testPhysicsAndSimulationModules(): void {
  // DecalPool
  const targetGeo = new THREE.BoxGeometry(2, 2, 2);
  const targetMesh = new THREE.Mesh(targetGeo, new THREE.MeshStandardMaterial());
  const decals = new DecalPool({ maxDecals: 4, defaultLifetime: 0.5 });
  for (let i = 0; i < 6; i++) {
    decals.project(
      targetMesh,
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0.4, 0.4, 0.4)
    );
  }
  assert.ok(decals.activeCount <= 4, 'DecalPool exceeded ring buffer capacity');
  decals.update(0.3);
  decals.dispose();
  targetGeo.dispose();
  (targetMesh.material as THREE.Material).dispose();

  // Ragdoll
  const rootBone = new THREE.Bone();
  const childBone = new THREE.Bone();
  childBone.position.set(0, 0.6, 0);
  rootBone.add(childBone);
  const grandBone = new THREE.Bone();
  grandBone.position.set(0, 0.5, 0);
  childBone.add(grandBone);
  const ragdoll = new RagdollSolver(rootBone);
  ragdoll.activateFullRagdoll(new THREE.Vector3(2, 1, 0));
  for (let i = 0; i < 15; i++) ragdoll.update(1 / 60, () => ({ height: 0 }));
  assertFiniteVec3(ragdoll.nodes[0].position, 'ragdoll root');
  ragdoll.dispose();

  // PlatformMotion
  const tracker = new PlatformRiderTracker();
  const platform = new THREE.Group();
  platform.position.set(0, 0, 0);
  platform.updateMatrixWorld(true);
  const riderPos = new THREE.Vector3(1, 1, 0);
  tracker.trackObject(platform, 'plat_1', riderPos, 1 / 60);
  platform.position.set(1, 0, 0);
  platform.rotation.y = 0.1;
  platform.updateMatrixWorld(true);
  const pDelta = tracker.trackObject(platform, 'plat_1', riderPos, 1 / 60);
  assert.ok(pDelta.deltaPosition.x > 0.9, 'Expected inherited platform deltaX');
  assertFiniteVec3(pDelta.surfaceVelocity, 'platform surfaceVelocity');
  tracker.dispose();

  // HullBuoyancy
  const hullGeo = new THREE.BoxGeometry(2, 1, 4);
  const buoyancy = new HullBuoyancySolver(hullGeo, { resolution: 3 });
  const hullVel = new THREE.Vector3(0, -3, 1);
  const hullAng = new THREE.Vector3();
  const hullProxy: PhysicsBodyProxy = {
    position: new THREE.Vector3(0, 0.1, 0),
    quaternion: new THREE.Quaternion(),
    linearVelocity: hullVel,
    angularVelocity: hullAng,
    mass: 500,
    applyImpulse() {},
    applyForceAtPoint() {},
    setSleeping() {},
  };
  const bRes = buoyancy.step(hullProxy, 0.1, 1 / 60, () => 0.5);
  assert.ok(bRes.submergedRatio > 0 && bRes.buoyantForce.y > 0, 'Expected positive buoyant force');
  assertFiniteVec3(bRes.buoyantForce, 'buoyantForce');
  buoyancy.dispose();
  hullGeo.dispose();

  // ConstraintChains & VehicleSuspension
  let broke = false;
  const chain = new ConstraintChain({
    points: [new THREE.Vector3(0, 3, 0), new THREE.Vector3(0, 2, 0), new THREE.Vector3(0, 1, 0)],
    pinStart: true,
    maxTension: 5,
    onBreak: () => {
      broke = true;
    },
  });
  chain.velocities[2].y = -50;
  for (let i = 0; i < 10; i++) chain.update(1 / 60);
  assert.ok(broke, 'Expected chain tension break');
  chain.dispose();

  const ack = computeAckermannAngles(0.3, 2.6, 1.6);
  assert.ok(ack.leftAngle !== ack.rightAngle, 'Ackermann inner/outer angles should differ');
  const susp = new VehicleSuspensionSystem([
    { id: 'fl', localPosition: new THREE.Vector3(-0.8, 0, 1.3), restLength: 0.5, maxTravel: 0.3, wheelRadius: 0.35, stiffness: 25000, damping: 2500, isSteerable: true, isDriven: true },
    { id: 'fr', localPosition: new THREE.Vector3(0.8, 0, 1.3), restLength: 0.5, maxTravel: 0.3, wheelRadius: 0.35, stiffness: 25000, damping: 2500, isSteerable: true, isDriven: true },
  ]);
  const carProxy: PhysicsBodyProxy = {
    position: new THREE.Vector3(0, 0.65, 0),
    quaternion: new THREE.Quaternion(),
    linearVelocity: new THREE.Vector3(0, 0, 4),
    angularVelocity: new THREE.Vector3(),
    mass: 1200,
    applyImpulse() {},
    applyForceAtPoint() {},
    setSleeping() {},
  };
  susp.step(carProxy, { throttle: 0.8, brake: 0, handbrake: 0, steerInput: 0.2 }, 1 / 60, () => ({ height: 0 }));
  assert.ok(susp.states[0].grounded && susp.states[0].suspensionForce > 0, 'Wheel should ground and exert suspension force');
  susp.dispose();

  // ClothTear
  const cloth = new TearableClothSolver({
    width: 2,
    height: 2,
    segmentsX: 6,
    segmentsY: 6,
    tearRatio: 1.2,
    pinTopEdge: true,
  });
  for (let i = 0; i < 20; i++) {
    cloth.update(1 / 60, new THREE.Vector3(0, -15, 35), [{ center: new THREE.Vector3(0, 1, 0), radius: 0.6 }], i * 0.016);
  }
  assertFiniteBufferAttr(cloth.geometry, 'position');
  assert.ok(cloth.activeTearCount >= 0);
  cloth.dispose();
}

function testShadersCrowdSplineCameraAudioGrammarIK(): void {
  // WaterRipples
  const sim = new WaterRippleSimulator({ resolution: 64, worldSize: 20 });
  sim.addImpulse(0, 0, 1.2, 0.8);
  for (let i = 0; i < 10; i++) sim.step(1 / 60);
  const wH = sim.sampleHeight(0, 0);
  assert.ok(Number.isFinite(wH) && Math.abs(wH) > 0, 'Expected non-zero wave height');
  assert.ok(Number.isFinite(sampleCausticPattern(1, 2, 0.5)));
  const waterMat = createInteractiveWaterMaterial({ simulator: sim });
  waterMat.update(0.5);
  waterMat.dispose();
  sim.dispose();

  // Weather, Foliage, SurfaceDetail
  const stdMat = new THREE.MeshStandardMaterial();
  const fogH = patchAtmosphericFog(stdMat);
  fogH.update(new THREE.Vector3(0, 1, 0));
  const sky = createAtmosphericSkyDome();
  sky.update(1.0);
  const precip = new PrecipitationSystem({ count: 64 });
  precip.update(1 / 60, new THREE.Vector3(0, 5, 0), () => ({ height: 0 }));
  const wake = new FoliageWakeController();
  wake.patchMaterial(stdMat);
  wake.setEntity(0, new THREE.Vector3(1, 0, 1), 2, new THREE.Vector3(1, 0, 0));
  wake.update(1 / 60);
  const sd = patchSurfaceDetail(stdMat, { triplanar: {}, slope: {}, wetness: {}, scorch: {} });
  sd.setWetness(0.8, 0.5);
  sd.addScorchSphere(0, new THREE.Vector3(), 1.5);
  sd.update(1.0);
  sd.dispose();
  wake.dispose();
  precip.dispose();
  sky.dispose();
  fogH.dispose();
  stdMat.dispose();

  // CrowdAvoidance
  const flow = new GridFlowField({ minX: -10, minZ: -10, cellSize: 1, cols: 20, rows: 20 });
  flow.setBlockedWorldRect(-1, -1, 1, 1, true);
  flow.buildTowardWorldGoal(8, 8);
  const flowDir = new THREE.Vector3();
  flow.sampleDirection(-5, -5, flowDir);
  assert.ok(flowDir.length() > 0.5, 'Expected valid flow-field vector');

  const crowd = new CrowdAvoidanceSolver();
  for (let i = 0; i < 40; i++) {
    crowd.addAgent(new THREE.Vector3((i % 8) - 4, 0, Math.floor(i / 8) - 2), {
      preferredVelocity: new THREE.Vector3(1, 0, 0),
    });
  }
  crowd.addObstacleSegment(2, -5, 2, 5);
  for (let i = 0; i < 20; i++) crowd.step(1 / 60, flow);
  assertFiniteVec3(crowd.agents[0].position, 'crowd agent');
  crowd.dispose();

  // SplineTransit
  const net = new SplineTransitNetwork();
  net.addEdge({
    id: 'e1',
    fromNodeId: 'a',
    toNodeId: 'b',
    controlPoints: [new THREE.Vector3(0, 0, 0), new THREE.Vector3(5, 0, 0), new THREE.Vector3(10, 0, 0)],
    bankAngles: [0, 0.2, 0],
  });
  net.registerFollower({ id: 't1', edgeId: 'e1', distance: 0, speed: 5, length: 2 });
  const pose = net.advanceFollower('t1', 0.5);
  assert.ok(pose && pose.position.x > 2, 'Expected spline follower advancement');
  const chainPoses = net.sampleArticulatedChain('e1', pose.distanceAlongEdge, [0, 1.5]);
  assert.equal(chainPoses.length, 2);
  net.dispose();

  // SpatialPerception
  const sight = evaluateSight(
    { position: new THREE.Vector3(0, 0, 0), forward: new THREE.Vector3(0, 0, 1), fovRad: 1.5, maxRange: 20 },
    { position: new THREE.Vector3(0, 0, 5) }
  );
  assert.ok(sight.visible && sight.detectionScore > 0);
  const cover = evaluateCoverPoints(
    [new THREE.Vector3(0, 0, 0)],
    [new THREE.Vector3(0, 0, 10)],
    () => ({ point: new THREE.Vector3(0, 1, 2), normal: new THREE.Vector3(0, 0, -1), distance: 2 })
  );
  assert.ok(cover[0].coverScore > 0.5);

  // RenderPortals & LODImpostor
  const portals = new RenderPortalManager();
  const mirrorMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshStandardMaterial());
  portals.register({ id: 'm1', kind: 'mirror', displayMesh: mirrorMesh });
  assert.equal(portals.getPortalCount(), 1);
  portals.dispose();
  mirrorMesh.geometry.dispose();
  (mirrorMesh.material as THREE.Material).dispose();

  const lodMgr = new ImpostorLODManager();
  const dummyObj = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshStandardMaterial());
  const lod = lodMgr.createLOD(dummyObj, { impostorDistance: 20 });
  assert.ok(lod.levels.length >= 2);
  lodMgr.dispose();
  dummyObj.geometry.dispose();
  (dummyObj.material as THREE.Material).dispose();

  // CameraRig, GPUParticles, FoleyAudio
  const cam = new THREE.PerspectiveCamera(60, 1.6, 0.1, 200);
  const rig = new CinemaCameraRig(cam);
  rig.setMode('shoulder-aim');
  rig.addTrauma(0.5);
  rig.update(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 8), 1 / 60);
  assertFiniteVec3(cam.position, 'camera rig');
  rig.dispose();

  const pool = new GPUParticlePool({ maxParticles: 32 });
  pool.emitBurst({ origin: new THREE.Vector3(), count: 12 });
  pool.update(1 / 60);
  assert.equal(pool.activeCount, 12);
  pool.dispose();

  const trail = new RibbonTrail({ maxSegments: 16 });
  trail.pushSample(new THREE.Vector3(0, 0, 0));
  trail.pushSample(new THREE.Vector3(1, 0, 0));
  trail.update(1 / 60, cam.position);
  trail.dispose();

  const audio = new FoleyAudioEngine();
  assert.equal(audio.isAudioAvailable, false);
  const doppler = computeDopplerPitch(
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(10, 0, 0),
    new THREE.Vector3(-20, 0, 0)
  );
  assert.ok(doppler > 1.0, 'Approaching source should pitch up');
  audio.dispose();

  // GrammarLayout
  const [obbA, obbB] = splitOBBByRatio(
    {
      center: new THREE.Vector3(0, 0, 0),
      axes: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)],
      halfExtents: new THREE.Vector3(4, 2, 4),
    },
    0,
    0.4,
    0.2
  );
  assert.ok(obbA.center.x < obbB.center.x);
  const poly = [
    new THREE.Vector2(-2, -2),
    new THREE.Vector2(2, -2),
    new THREE.Vector2(2, 2),
    new THREE.Vector2(-2, 2),
  ];
  const inset = insetPolygon2D(poly, 0.25);
  assert.equal(inset.length, 4);
  const extGeo = extrudeProfileWithCap(inset, 2.0);
  assertFiniteBufferAttr(extGeo, 'position');
  extGeo.dispose();
  const graph = generatePlanarGraph({ minX: -10, minZ: -10, maxX: 10, maxZ: 10 }, { cols: 4, rows: 4 });
  assert.ok(graph.nodes.length === 16 && graph.edges.length >= 15);
  const placement = solveSocketAttachment(
    [{ id: 'h0', position: new THREE.Vector3(0, 1, 0), normal: new THREE.Vector3(0, 1, 0), tagMask: 1 }],
    [{ id: 'p0', position: new THREE.Vector3(0, -0.5, 0), normal: new THREE.Vector3(0, -1, 0), tagMask: 1 }],
    new THREE.Box3(new THREE.Vector3(-0.5, -0.5, -0.5), new THREE.Vector3(0.5, 0.5, 0.5)),
    []
  );
  assert.ok(placement && placement.fitsWithoutOverlap);

  // IKLocomotion
  const rigRoot = new THREE.Group();
  const hip = new THREE.Bone();
  const knee = new THREE.Bone();
  knee.position.set(0, -0.5, 0);
  const foot = new THREE.Bone();
  foot.position.set(0, -0.5, 0);
  rigRoot.add(hip);
  hip.add(knee);
  knee.add(foot);
  const gait = new MultiLimbGaitController(rigRoot, [
    {
      id: 'leg0',
      upperBone: hip,
      lowerBone: knee,
      endBone: foot,
      restFootLocalOffset: new THREE.Vector3(0, -1, 0),
      phaseGroup: 0,
    },
  ]);
  for (let i = 0; i < 12; i++) {
    rigRoot.position.z += 0.1;
    gait.update(1 / 60, new THREE.Vector3(0, 0, 6), () => ({ height: 0 }));
  }
  assertFiniteVec3(gait.limbs[0].currentFootPos, 'ik foot');
  gait.dispose();
}

async function main(): Promise<void> {
  assert.equal(LIBRARY_MANIFEST.subpaths.length, 25);
  testZeroRegexInSrc();
  await testSubpathImportsAndDistSafety();
  testFractureAndSupportGraph();
  testMeshSlice();
  testTerrainSculpt();
  testPhysicsAndSimulationModules();
  testShadersCrowdSplineCameraAudioGrammarIK();
  console.log('ALL 25 SUBPATH TESTS, DIST SAFETY CHECKS, AND ZERO-REGEX GATES PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
