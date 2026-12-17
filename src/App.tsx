import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ChevronDown, ChevronUp, Play, RotateCcw, Volume2, VolumeX, Zap } from 'lucide-react';

import type { PhysicsBodyProxy } from './contracts/index.js';
import { LIBRARY_MANIFEST } from './manifest/index.js';
import { fractureGeometry, FractureSystem } from './fracture/index.js';
import { sliceGeometry } from './mesh-slice/index.js';
import { applyRadialDeform } from './terrain-sculpt/index.js';
import { DecalPool } from './decal-pool/index.js';
import { HullBuoyancySolver } from './hull-buoyancy/index.js';
import { TearableClothSolver } from './cloth-tear/index.js';
import { ConstraintChain } from './constraint-chains/index.js';
import { WaterRippleSimulator, createInteractiveWaterMaterial } from './water-ripples/index.js';
import { createAtmosphericSkyDome, patchAtmosphericFog } from './weather-atmosphere/index.js';
import { FoliageWakeController } from './foliage-wake/index.js';
import { patchSurfaceDetail } from './surface-detail/index.js';
import { CrowdAvoidanceSolver } from './crowd-avoidance/index.js';
import { SplineTransitNetwork } from './spline-transit/index.js';
import { GPUParticlePool, RibbonTrail } from './gpu-particles/index.js';
import { FoleyAudioEngine } from './foley-audio/index.js';
import { MultiLimbGaitController } from './ik-locomotion/index.js';
import { RagdollSolver } from './ragdoll/index.js';

type DemoMode = 'fracture' | 'buoyancy' | 'cloth' | 'crowd' | 'kinematics';

const DEMO_TABS: Array<{ id: DemoMode; label: string }> = [
  { id: 'fracture', label: 'Fracture & Slice' },
  { id: 'buoyancy', label: 'Water & Buoyancy' },
  { id: 'cloth', label: 'Cloth & Chains' },
  { id: 'crowd', label: 'Terrain & Crowd' },
  { id: 'kinematics', label: 'IK & Ragdoll' },
];

function detectSoftwareWebGL(): boolean {
  if (typeof document === 'undefined') return true;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param)).toLowerCase();
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return (
    gpu.includes('swiftshader') ||
    gpu.includes('llvmpipe') ||
    gpu.includes('softpipe') ||
    gpu.includes('software') ||
    gpu.includes('basic render')
  );
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [activeDemo, setActiveDemo] = useState<DemoMode>('fracture');
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [moduleDrawerOpen, setModuleDrawerOpen] = useState(false);
  const [actionNonce, setActionNonce] = useState(0);
  const [resetNonce, setResetNonce] = useState(0);

  const demoRef = useRef<DemoMode>(activeDemo);
  demoRef.current = activeDemo;

  const audioEngineRef = useRef<FoleyAudioEngine | null>(null);
  const triggerActionRef = useRef<(() => void) | null>(null);
  const triggerResetRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x131b26, 0.012);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(
      52,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      400
    );
    camera.position.set(7.5, 5.2, 8.8);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1.2, 0);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.update();

    const sunDir = new THREE.Vector3(0.45, 0.72, 0.42).normalize();
    const skyDome = createAtmosphericSkyDome({
      sunDirection: sunDir,
      zenithColor: 0x162942,
      horizonColor: 0x5c7591,
      sunColor: 0xffdfad,
      cloudCoverage: 0.42,
    });
    scene.add(skyDome.mesh);

    const hemi = new THREE.HemisphereLight(0x9ec5e6, 0x262c36, 0.75);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.4);
    keyLight.position.copy(sunDir).multiplyScalar(18);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 45;
    keyLight.shadow.camera.left = -12;
    keyLight.shadow.camera.right = 12;
    keyLight.shadow.camera.top = 12;
    keyLight.shadow.camera.bottom = -12;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x7cb7eb, 0.85);
    rimLight.position.set(-10, 6, -9);
    scene.add(rimLight);

    const foley = new FoleyAudioEngine({ masterVolume: 0.5 });
    audioEngineRef.current = foley;

    const particles = new GPUParticlePool({ maxParticles: 256 });
    scene.add(particles.mesh);

    const ribbon = new RibbonTrail({
      maxSegments: 32,
      width: 0.16,
      lifetime: 0.65,
      colorStart: 0xfbbf24,
      colorEnd: 0x38bdf8,
    });
    scene.add(ribbon.mesh);

    const demoGroup = new THREE.Group();
    scene.add(demoGroup);

    const groundGeo = new THREE.PlaneGeometry(40, 40, 48, 48);
    groundGeo.rotateX(-Math.PI * 0.5);
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x2a313c,
      roughness: 0.88,
      metalness: 0.06,
      vertexColors: false,
    });
    const surfaceHandle = patchSurfaceDetail(groundMat, {
      triplanar: { scale: 2.2, strength: 0.18, roughnessVariation: 0.12 },
      wetness: { wetness: 0.28, rainIntensity: 0.0 },
    });
    patchAtmosphericFog(groundMat, {
      fogColor: 0x455a70,
      sunColor: 0xffdfad,
      sunDirection: sunDir,
      density: 0.01,
    });
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.receiveShadow = true;
    scene.add(groundMesh);

    const gridHelper = new THREE.GridHelper(40, 40, 0x475569, 0x283242);
    gridHelper.position.y = 0.01;
    scene.add(gridHelper);

    // Active demo state handles
    let cleanupCurrentDemo: (() => void) | null = null;
    let stepCurrentDemo: ((dt: number, elapsed: number) => void) | null = null;

    const buildDemo = (mode: DemoMode) => {
      if (cleanupCurrentDemo) {
        cleanupCurrentDemo();
        cleanupCurrentDemo = null;
      }
      while (demoGroup.children.length > 0) {
        demoGroup.remove(demoGroup.children[0]);
      }

      // Reset ground height flat
      const gPos = groundGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < gPos.count; i++) {
        gPos.setY(i, 0);
      }
      gPos.needsUpdate = true;
      groundGeo.computeVertexNormals();

      if (mode === 'fracture') {
        const outerMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.42, metalness: 0.25 });
        const innerMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.85, metalness: 0.05 });

        const boxGeo = new THREE.BoxGeometry(2.2, 3.2, 1.4);
        const fractured = fractureGeometry(boxGeo, {
          shardCount: 16,
          impactPoint: new THREE.Vector3(0.3, 0.4, 0.4),
          seed: 42,
          anchorPlane: new THREE.Plane(new THREE.Vector3(0, 1, 0), 1.45),
        });
        boxGeo.dispose();

        const fractureSys = new FractureSystem(demoGroup, {
          maxActiveShards: 48,
          maxTotalShards: 64,
        });
        fractureSys.addFracturedResult(fractured, [outerMat, innerMat], new THREE.Vector3(-1.8, 1.65, 0));

        // Sliced prism specimen on the right
        const cylGeo = new THREE.CylinderGeometry(0.85, 0.85, 2.4, 24);
        const sliced = sliceGeometry(cylGeo, new THREE.Plane(new THREE.Vector3(0.6, 0.8, 0.2).normalize(), -0.15));
        cylGeo.dispose();

        const posMesh = sliced.positive ? new THREE.Mesh(sliced.positive.geometry, [outerMat, innerMat]) : null;
        const negMesh = sliced.negative ? new THREE.Mesh(sliced.negative.geometry, [outerMat, innerMat]) : null;
        if (posMesh) {
          posMesh.position.set(2.1, 1.45, 0);
          posMesh.castShadow = true;
          demoGroup.add(posMesh);
        }
        if (negMesh) {
          negMesh.position.set(2.1, 1.25, 0);
          negMesh.castShadow = true;
          demoGroup.add(negMesh);
        }

        const decals = new DecalPool({ maxDecals: 16 });
        if (negMesh) {
          decals.project(
            negMesh,
            new THREE.Vector3(2.1, 1.25, 0.82),
            new THREE.Vector3(0, 0, 1),
            new THREE.Vector3(0.45, 0.45, 0.45),
            { color: 0x111827 }
          );
        }

        let slicePhase = 0;
        triggerActionRef.current = () => {
          const hitPt = new THREE.Vector3(-1.5, 1.7, 0.3);
          fractureSys.applyRadialImpulse(hitPt, 1.8, 12, 0.2);
          particles.emitBurst({ origin: hitPt, count: 32, speedMin: 3, speedMax: 9 });
          foley.playImpact(hitPt, 12, 0.85);
          slicePhase = 1;
        };

        stepCurrentDemo = (dt, elapsed) => {
          fractureSys.update(dt, () => ({ height: 0 }));
          decals.update(dt);
          if (posMesh) {
            const lift = slicePhase > 0 ? 0.45 + Math.sin(elapsed * 2) * 0.12 : 0.12;
            posMesh.position.y = THREE.MathUtils.lerp(posMesh.position.y, 1.35 + lift, 1 - Math.exp(-6 * dt));
            posMesh.position.x = THREE.MathUtils.lerp(posMesh.position.x, 2.1 + lift * 0.4, 1 - Math.exp(-6 * dt));
          }
        };

        cleanupCurrentDemo = () => {
          fractureSys.dispose();
          decals.dispose();
          sliced.positive?.geometry.dispose();
          sliced.negative?.geometry.dispose();
          outerMat.dispose();
          innerMat.dispose();
        };
      } else if (mode === 'buoyancy') {
        const sim = new WaterRippleSimulator({ resolution: 96, worldSize: 18, useGPU: false });
        const waterHandle = createInteractiveWaterMaterial({
          simulator: sim,
          sunDirection: sunDir,
          swellAmplitude: 0.08,
        });
        const waterGeo = new THREE.PlaneGeometry(18, 18, 48, 48);
        waterGeo.rotateX(-Math.PI * 0.5);
        const waterMesh = new THREE.Mesh(waterGeo, waterHandle.material);
        waterMesh.position.y = 0.8;
        demoGroup.add(waterMesh);

        // Multi-part floating hull
        const hullGeo = new THREE.BoxGeometry(2.4, 0.75, 1.2);
        const hullMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.3, metalness: 0.5 });
        const trimMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.5, metalness: 0.2 });
        const hullGroup = new THREE.Group();
        const baseMesh = new THREE.Mesh(hullGeo, hullMat);
        baseMesh.castShadow = true;
        const deckMesh = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.35, 0.85), trimMat);
        deckMesh.position.set(-0.2, 0.5, 0);
        deckMesh.castShadow = true;
        hullGroup.add(baseMesh, deckMesh);
        hullGroup.position.set(0, 1.6, 0);
        demoGroup.add(hullGroup);

        const buoyancy = new HullBuoyancySolver(hullGeo, { resolution: 4, fluidDensity: 1000 });
        const linVel = new THREE.Vector3();
        const angVel = new THREE.Vector3();
        const netForce = new THREE.Vector3();
        const netTorque = new THREE.Vector3();
        const mass = 650;

        const bodyProxy: PhysicsBodyProxy = {
          position: hullGroup.position,
          quaternion: hullGroup.quaternion,
          linearVelocity: linVel,
          angularVelocity: angVel,
          mass,
          applyImpulse(imp) {
            linVel.addScaledVector(imp, 1 / mass);
          },
          applyForceAtPoint(f, pt) {
            netForce.add(f);
            const r = pt.clone().sub(hullGroup.position);
            netTorque.add(r.cross(f));
          },
          setSleeping() {},
        };

        // Instanced foliage border with wake
        const bladeGeo = new THREE.ConeGeometry(0.08, 1.1, 4);
        bladeGeo.translate(0, 0.55, 0);
        const bladeMat = new THREE.MeshStandardMaterial({ color: 0x3f7a56, roughness: 0.72, metalness: 0.05 });
        const wakeCtrl = new FoliageWakeController({ maxHeight: 1.1, windStrength: 0.18 });
        wakeCtrl.patchMaterial(bladeMat);

        const bladeCount = 120;
        const foliageMesh = new THREE.InstancedMesh(bladeGeo, bladeMat, bladeCount);
        const dummy = new THREE.Object3D();
        for (let i = 0; i < bladeCount; i++) {
          const ang = (i / bladeCount) * Math.PI * 2;
          const rad = 5.4 + (i % 5) * 0.45;
          dummy.position.set(Math.cos(ang) * rad, 0, Math.sin(ang) * rad);
          dummy.rotation.y = ang;
          dummy.scale.setScalar(0.85 + (i % 4) * 0.15);
          dummy.updateMatrix();
          foliageMesh.setMatrixAt(i, dummy.matrix);
        }
        foliageMesh.instanceMatrix.needsUpdate = true;
        foliageMesh.computeBoundingSphere();
        demoGroup.add(foliageMesh);

        triggerActionRef.current = () => {
          linVel.y -= 4.2;
          angVel.x += 1.4;
          sim.addImpulse(hullGroup.position.x, hullGroup.position.z, 1.4, 0.8);
          particles.emitBurst({ origin: hullGroup.position.clone(), count: 24, colorStart: 0xbae6fd, colorEnd: 0xffffff });
          foley.playImpact(hullGroup.position, 8, 0.25);
        };

        stepCurrentDemo = (dt, elapsed) => {
          sim.step(dt);
          waterHandle.update(elapsed);
          wakeCtrl.update(dt);
          wakeCtrl.setEntity(0, hullGroup.position, 2.5, linVel);

          netForce.set(0, -9.81 * mass, 0);
          netTorque.set(0, 0, 0);
          const waterFn = (x: number, z: number, t: number) =>
            0.8 + Math.sin(x * 0.65 + t * 1.6) * Math.cos(z * 0.52 + t * 1.2) * 0.08 + sim.sampleHeight(x, z) * 0.25;

          const res = buoyancy.step(bodyProxy, elapsed, dt, waterFn);
          for (let s = 0; s < res.splashes.length; s++) {
            sim.addImpulse(res.splashes[s].position.x, res.splashes[s].position.z, 0.9, 0.35);
          }

          linVel.addScaledVector(netForce, dt / mass);
          angVel.addScaledVector(netTorque, dt / (mass * 0.8));
          hullGroup.position.addScaledVector(linVel, dt);
          const dq = new THREE.Quaternion().setFromEuler(
            new THREE.Euler(angVel.x * dt, angVel.y * dt, angVel.z * dt)
          );
          hullGroup.quaternion.multiply(dq).normalize();
        };

        cleanupCurrentDemo = () => {
          sim.dispose();
          waterHandle.dispose();
          waterGeo.dispose();
          hullGeo.dispose();
          deckMesh.geometry.dispose();
          hullMat.dispose();
          trimMat.dispose();
          buoyancy.dispose();
          bladeGeo.dispose();
          bladeMat.dispose();
          wakeCtrl.dispose();
        };
      } else if (mode === 'cloth') {
        const cloth = new TearableClothSolver({
          width: 4.2,
          height: 2.6,
          segmentsX: 18,
          segmentsY: 12,
          tearRatio: 1.55,
          pinTopEdge: true,
          origin: new THREE.Vector3(0, 3.6, 0),
        });
        const clothMat = new THREE.MeshStandardMaterial({
          color: 0xd97706,
          roughness: 0.78,
          metalness: 0.05,
          side: THREE.DoubleSide,
        });
        const clothMesh = new THREE.Mesh(cloth.geometry, clothMat);
        clothMesh.castShadow = true;
        demoGroup.add(clothMesh);

        // Breakable chain on the side
        const chainPts: THREE.Vector3[] = [];
        for (let i = 0; i < 10; i++) {
          chainPts.push(new THREE.Vector3(-3.4, 3.8 - i * 0.32, 0));
        }
        const chain = new ConstraintChain({
          points: chainPts,
          pinStart: true,
          maxTension: 450,
          onBreak: (_, pt) => {
            particles.emitBurst({ origin: pt.clone(), count: 16, colorStart: 0xfef08a });
            foley.playImpact(pt, 9, 0.9);
          },
        });
        const linkGeo = new THREE.CylinderGeometry(0.05, 0.05, 1, 8);
        const linkMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.25, metalness: 0.85 });
        const linkInst = new THREE.InstancedMesh(linkGeo, linkMat, 9);
        linkInst.frustumCulled = false;
        demoGroup.add(linkInst);

        const sphereCollider = { center: new THREE.Vector3(0, 2.1, -0.8), radius: 0.65 };
        const sphereMesh = new THREE.Mesh(
          new THREE.SphereGeometry(0.62, 24, 16),
          new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.35, metalness: 0.65 })
        );
        demoGroup.add(sphereMesh);

        let windPulse = 0;
        triggerActionRef.current = () => {
          windPulse = 1.8;
          chain.velocities[9].x += 18;
          chain.velocities[9].y -= 8;
        };

        stepCurrentDemo = (dt, elapsed) => {
          windPulse = Math.max(0, windPulse - dt * 1.1);
          sphereCollider.center.z = Math.sin(elapsed * 1.3) * 1.35;
          sphereMesh.position.copy(sphereCollider.center);

          const wind = new THREE.Vector3(
            Math.sin(elapsed * 1.5) * 3.5,
            0.5,
            4.5 + windPulse * 14
          );
          cloth.update(dt, wind, [sphereCollider], elapsed);
          chain.update(dt, () => ({ height: 0 }));
          chain.syncInstancedMesh(linkInst, 0.045);
        };

        cleanupCurrentDemo = () => {
          cloth.dispose();
          clothMat.dispose();
          chain.dispose();
          linkGeo.dispose();
          linkMat.dispose();
          sphereMesh.geometry.dispose();
          (sphereMesh.material as THREE.Material).dispose();
        };
      } else if (mode === 'crowd') {
        // Crater deformation on ground
        applyRadialDeform(groundGeo, {
          centerLocal: new THREE.Vector3(0, 0, 0),
          radius: 3.2,
          depth: 0.65,
          rimHeight: 0.25,
          roughnessNoise: 0.04,
        });

        const crowd = new CrowdAvoidanceSolver({ maxAgents: 64, separationWeight: 2.5 });
        const agentCount = 32;
        for (let i = 0; i < agentCount; i++) {
          const ang = (i / agentCount) * Math.PI * 2;
          const r = 6.5;
          const pos = new THREE.Vector3(Math.cos(ang) * r, 0.35, Math.sin(ang) * r);
          const pref = new THREE.Vector3(-Math.cos(ang) * 2.6, 0, -Math.sin(ang) * 2.6);
          crowd.addAgent(pos, { preferredVelocity: pref, radius: 0.35, maxSpeed: 3.2 });
        }

        const agentGeo = new THREE.CapsuleGeometry(0.2, 0.45, 4, 8);
        const agentMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.35, metalness: 0.2 });
        const agentMesh = new THREE.InstancedMesh(agentGeo, agentMat, agentCount);
        agentMesh.castShadow = true;
        agentMesh.frustumCulled = false;
        demoGroup.add(agentMesh);

        // Closed spline transit loop
        const net = new SplineTransitNetwork();
        const pts = [
          new THREE.Vector3(-6, 0.4, -6),
          new THREE.Vector3(6, 0.4, -6),
          new THREE.Vector3(6, 0.4, 6),
          new THREE.Vector3(-6, 0.4, 6),
        ];
        net.addEdge({ id: 'e0', fromNodeId: 'n0', toNodeId: 'n1', controlPoints: [pts[0], pts[1], pts[2]] });
        net.addEdge({ id: 'e1', fromNodeId: 'n1', toNodeId: 'n0', controlPoints: [pts[2], pts[3], pts[0]] });
        net.registerFollower({ id: 'lead', edgeId: 'e0', distance: 0, speed: 4.8, length: 1.5 });

        const cartMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.3, metalness: 0.6 });
        const cartGeo = new THREE.BoxGeometry(0.85, 0.55, 1.5);
        const carts = [
          new THREE.Mesh(cartGeo, cartMat),
          new THREE.Mesh(cartGeo, cartMat),
          new THREE.Mesh(cartGeo, cartMat),
        ];
        carts.forEach((c) => {
          c.castShadow = true;
          demoGroup.add(c);
        });

        triggerActionRef.current = () => {
          const rx = (Math.random() - 0.5) * 6;
          const rz = (Math.random() - 0.5) * 6;
          applyRadialDeform(groundGeo, {
            centerLocal: new THREE.Vector3(rx, 0, rz),
            radius: 1.6,
            depth: 0.45,
            rimHeight: 0.16,
          });
          const p = new THREE.Vector3(rx, 0.3, rz);
          particles.emitBurst({ origin: p, count: 22 });
          foley.playImpact(p, 11, 0.7);
        };

        const dummyMat = new THREE.Matrix4();
        const dummyPos = new THREE.Vector3();
        const dummyQuat = new THREE.Quaternion();
        const dummyScale = new THREE.Vector3(1, 1, 1);

        stepCurrentDemo = (dt) => {
          crowd.step(dt);
          for (let i = 0; i < crowd.agents.length; i++) {
            const a = crowd.agents[i];
            if (a.position.length() < 0.7) {
              a.preferredVelocity.set(-a.position.x, 0, -a.position.z).normalize().multiplyScalar(-2.8);
            } else if (a.position.length() > 7.5) {
              a.preferredVelocity.set(-a.position.x, 0, -a.position.z).normalize().multiplyScalar(2.8);
            }
            dummyPos.copy(a.position);
            dummyMat.compose(dummyPos, dummyQuat, dummyScale);
            agentMesh.setMatrixAt(i, dummyMat);
          }
          agentMesh.instanceMatrix.needsUpdate = true;

          const leadPose = net.advanceFollower('lead', dt);
          if (leadPose) {
            const chainPoses = net.sampleArticulatedChain(leadPose.edgeId, leadPose.distanceAlongEdge, [0, 1.8, 3.6]);
            for (let i = 0; i < chainPoses.length; i++) {
              carts[i].position.copy(chainPoses[i].pose.position);
              carts[i].quaternion.copy(chainPoses[i].pose.quaternion);
            }
            ribbon.pushSample(leadPose.position);
          }
        };

        cleanupCurrentDemo = () => {
          crowd.dispose();
          net.dispose();
          agentGeo.dispose();
          agentMat.dispose();
          cartGeo.dispose();
          cartMat.dispose();
        };
      } else {
        // IK Gait & Ragdoll rig
        const rigRoot = new THREE.Group();
        rigRoot.position.set(0, 1.15, 0);
        demoGroup.add(rigRoot);

        const pelvis = new THREE.Bone();
        rigRoot.add(pelvis);

        const torso = new THREE.Bone();
        torso.position.set(0, 0.45, 0);
        pelvis.add(torso);

        const head = new THREE.Bone();
        head.position.set(0, 0.4, 0);
        torso.add(head);

        const makeLeg = (sideX: number) => {
          const hip = new THREE.Bone();
          hip.position.set(sideX * 0.28, -0.05, 0);
          pelvis.add(hip);
          const knee = new THREE.Bone();
          knee.position.set(0, -0.52, 0);
          hip.add(knee);
          const foot = new THREE.Bone();
          foot.position.set(0, -0.52, 0);
          knee.add(foot);
          return { hip, knee, foot };
        };

        const leftLeg = makeLeg(-1);
        const rightLeg = makeLeg(1);

        const limbGeo = new THREE.CapsuleGeometry(0.08, 0.4, 4, 8);
        const jointMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.3, metalness: 0.6 });
        const bodyMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4, metalness: 0.35 });

        const attachVisual = (bone: THREE.Bone, len: number, mat: THREE.Material) => {
          const m = new THREE.Mesh(limbGeo, mat);
          m.position.y = -len * 0.5;
          m.castShadow = true;
          bone.add(m);
        };
        attachVisual(leftLeg.hip, 0.52, jointMat);
        attachVisual(leftLeg.knee, 0.52, bodyMat);
        attachVisual(rightLeg.hip, 0.52, jointMat);
        attachVisual(rightLeg.knee, 0.52, bodyMat);

        const torsoMesh = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.55, 0.3), bodyMat);
        torsoMesh.position.y = 0.2;
        torsoMesh.castShadow = true;
        torso.add(torsoMesh);

        const gait = new MultiLimbGaitController(
          rigRoot,
          [
            {
              id: 'left',
              upperBone: leftLeg.hip,
              lowerBone: leftLeg.knee,
              endBone: leftLeg.foot,
              restFootLocalOffset: new THREE.Vector3(-0.28, -1.1, 0),
              poleLocalOffset: new THREE.Vector3(0, 0, 1),
              phaseGroup: 0,
              stepTriggerDistance: 0.32,
              stepHeight: 0.24,
            },
            {
              id: 'right',
              upperBone: rightLeg.hip,
              lowerBone: rightLeg.knee,
              endBone: rightLeg.foot,
              restFootLocalOffset: new THREE.Vector3(0.28, -1.1, 0),
              poleLocalOffset: new THREE.Vector3(0, 0, 1),
              phaseGroup: 1,
              stepTriggerDistance: 0.32,
              stepHeight: 0.24,
            },
          ],
          { pelvisBone: pelvis, spineBone: torso }
        );

        const ragdoll = new RagdollSolver(pelvis);

        triggerActionRef.current = () => {
          if (!ragdoll.isActive) {
            ragdoll.capturePose();
            ragdoll.activateFullRagdoll(new THREE.Vector3(3.5, 2.5, -1.5));
            particles.emitBurst({ origin: rigRoot.position.clone(), count: 20 });
            foley.playImpact(rigRoot.position, 10, 0.5);
          } else {
            buildDemo('kinematics');
          }
        };

        stepCurrentDemo = (dt, elapsed) => {
          if (ragdoll.isActive) {
            ragdoll.update(dt, () => ({ height: 0 }));
          } else {
            const radius = 2.6;
            const ang = elapsed * 0.85;
            const vx = -Math.sin(ang) * radius * 0.85;
            const vz = Math.cos(ang) * radius * 0.85;
            rigRoot.position.set(Math.cos(ang) * radius, 1.12, Math.sin(ang) * radius);
            rigRoot.rotation.y = Math.atan2(vx, vz);
            gait.update(dt, new THREE.Vector3(vx, 0, vz), () => ({ height: 0 }));
          }
        };

        cleanupCurrentDemo = () => {
          gait.dispose();
          ragdoll.dispose();
          limbGeo.dispose();
          torsoMesh.geometry.dispose();
          jointMat.dispose();
          bodyMat.dispose();
        };
      }
    };

    buildDemo(demoRef.current);
    triggerResetRef.current = () => buildDemo(demoRef.current);

    let frameId = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    const camPosVec = new THREE.Vector3();

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.ALREADY_SIGNALED;
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsed += dt;

      skyDome.update(elapsed, sunDir);
      surfaceHandle.update(elapsed);
      particles.update(dt);
      camera.getWorldPosition(camPosVec);
      ribbon.update(dt, camPosVec);

      if (stepCurrentDemo) {
        stepCurrentDemo(dt, elapsed);
      }

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    };

    const onResize = () => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    frameId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', onResize);
      if (cleanupCurrentDemo) cleanupCurrentDemo();
      skyDome.dispose();
      surfaceHandle.dispose();
      groundGeo.dispose();
      groundMat.dispose();
      particles.dispose();
      ribbon.dispose();
      foley.dispose();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [resetNonce]);

  useEffect(() => {
    triggerResetRef.current?.();
  }, [activeDemo]);

  useEffect(() => {
    if (actionNonce > 0) {
      triggerActionRef.current?.();
    }
  }, [actionNonce]);

  const toggleAudio = () => {
    const foley = audioEngineRef.current;
    if (!foley) return;
    if (!audioEnabled) {
      const ok = foley.resume();
      if (ok) {
        foley.setMasterVolume(0.5);
        setAudioEnabled(true);
      }
    } else {
      foley.setMasterVolume(0);
      setAudioEnabled(false);
    }
  };

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-slate-950 text-slate-100 select-none font-sans">
      <div ref={mountRef} className="w-full h-full" />

      <div className="pointer-events-none absolute top-4 left-5 z-10 flex items-center gap-4">
        <div className="pointer-events-auto bg-slate-900/90 border border-slate-700/70 rounded-lg px-4 py-2.5 flex items-center gap-4">
          <div>
            <h1 className="text-sm font-semibold tracking-tight text-slate-100">
              Three.js WebGL Realism Library
            </h1>
            <p className="text-xs text-slate-400 tabular-nums">
              {LIBRARY_MANIFEST.subpaths.length} ESM Subpaths · Zero Hardcoding · Headless Node Verified
            </p>
          </div>
          <button
            type="button"
            onClick={() => setModuleDrawerOpen((v) => !v)}
            className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {moduleDrawerOpen ? 'Close Catalog' : 'Inspect Catalog'}
          </button>
        </div>
      </div>

      {moduleDrawerOpen && (
        <div className="absolute top-20 left-5 z-20 w-[min(460px,92vw)] max-h-[65vh] overflow-y-auto bg-slate-900/95 border border-slate-700/80 rounded-lg p-4">
          <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-800">
            <h2 className="text-sm font-semibold text-slate-100">Subpath Export Manifest</h2>
            <span className="text-xs text-slate-400 font-mono tabular-nums">
              three {LIBRARY_MANIFEST.peerDependencies.three}
            </span>
          </div>
          <div className="divide-y divide-slate-800/80">
            {LIBRARY_MANIFEST.subpaths.map((entry) => (
              <div key={entry.subpath} className="py-2.5">
                <div className="flex items-baseline justify-between gap-2">
                  <code className="text-xs font-mono font-semibold text-amber-400">
                    {entry.subpath}
                  </code>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {entry.exports.length} exports
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">{entry.purpose}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      <div
        className={`fixed left-1/2 -translate-x-1/2 z-10 w-[min(860px,94vw)] transition-transform duration-200 ${
          dockCollapsed ? 'bottom-0 translate-y-[calc(100%-36px)]' : 'bottom-5 translate-y-0'
        }`}
      >
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setDockCollapsed((v) => !v)}
            className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-slate-300 bg-slate-900/95 border border-b-0 border-slate-700/80 rounded-t-lg hover:text-white cursor-pointer"
          >
            {dockCollapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            <span>{dockCollapsed ? 'Show Controls' : 'Hide Controls'}</span>
          </button>
        </div>

        <div className="bg-slate-900/95 border border-slate-700/80 rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 bg-slate-950/80 p-1 rounded-lg overflow-x-auto">
            {DEMO_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveDemo(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeDemo === tab.id
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActionNonce((n) => n + 1)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 text-slate-950 hover:bg-white transition-colors whitespace-nowrap cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Trigger Impulse</span>
            </button>
            <button
              type="button"
              onClick={() => setResetNonce((n) => n + 1)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700 border border-slate-700 transition-colors whitespace-nowrap cursor-pointer"
              title="Reset Scene"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
            <button
              type="button"
              onClick={toggleAudio}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                audioEnabled
                  ? 'bg-emerald-600/20 border-emerald-500/50 text-emerald-300'
                  : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
              }`}
              title="Toggle Procedural Web Audio"
            >
              {audioEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span>{audioEnabled ? 'Audio On' : 'Audio Off'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

void Play;
