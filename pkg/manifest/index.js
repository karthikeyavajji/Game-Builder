// manifest.json
var manifest_default = {
  name: "three-realism-kit",
  version: "1.0.0",
  peerDependencies: {
    three: "^0.186.1"
  },
  subpaths: [
    {
      subpath: "./contracts",
      purpose: "Shared adapter interfaces and math types for decoupling from any host runtime.",
      exports: [
        "Disposable",
        "ColliderHandle",
        "ColliderSyncAdapter",
        "PhysicsBodyProxy",
        "GroundedSurfaceSnapshot",
        "HeightQueryResult",
        "HeightQueryFn",
        "WaterHeightFn",
        "RaycastHit",
        "RaycastQueryFn",
        "Vec3Like",
        "QuatLike"
      ],
      peerRequirements: ["three"],
      adapterCallbacks: ["ColliderSyncAdapter", "PhysicsBodyProxy", "HeightQueryFn", "WaterHeightFn", "RaycastQueryFn"]
    },
    {
      subpath: "./manifest",
      purpose: "Machine-readable catalog of all 33 subpaths, exported symbols, peer requirements, and adapter callbacks.",
      exports: ["LIBRARY_MANIFEST", "getSubpathManifest", "listSubpaths", "SubpathManifestEntry", "LibraryManifest"],
      peerRequirements: [],
      adapterCallbacks: []
    },
    {
      subpath: "./fracture",
      purpose: "3D Voronoi and half-space mesh fracture with interior cap UVs, structural support graph BFS, and sleeping shard pool.",
      exports: ["fractureGeometry", "FractureSystem", "FractureOptions", "FracturedShardData", "FractureResult", "FracturePoolOptions", "ShardRuntimeState"],
      peerRequirements: ["three"],
      adapterCallbacks: ["ColliderSyncAdapter", "HeightQueryFn", "isAnchored"]
    },
    {
      subpath: "./mesh-slice",
      purpose: "Exact real-time arbitrary plane mesh slicing with ear-clipped interior caps, planar UVs, and volume/centroid metrics.",
      exports: ["extractTriangleSoup", "computeSoupMetrics", "buildBufferGeometryFromSoup", "sliceTriangleSoup", "sliceGeometry", "TriangleData", "MeshHalfResult", "MeshSliceOptions", "MeshSliceResult"],
      peerRequirements: ["three"],
      adapterCallbacks: ["ColliderSyncAdapter"]
    },
    {
      subpath: "./terrain-sculpt",
      purpose: "Real-time radial crater and polyline trench terrain deformation with localized dirty-box normal recomputation and collider sync.",
      exports: ["applyRadialDeform", "applyPolylineTrench", "RadialDeformOptions", "PolylineTrenchOptions", "TerrainDeformResult"],
      peerRequirements: ["three"],
      adapterCallbacks: ["ColliderSyncAdapter"]
    },
    {
      subpath: "./decal-pool",
      purpose: "Ring-buffered surface decal projector pool sticking to static or moving meshes with polygonOffset anti-z-fighting.",
      exports: ["DecalPool", "DecalPoolOptions", "DecalProjectOptions"],
      peerRequirements: ["three", "three/addons/geometries/DecalGeometry.js"],
      adapterCallbacks: []
    },
    {
      subpath: "./ragdoll",
      purpose: "Dynamic skeletal bone-chain ragdoll and partial hit-reaction XPBD solver with automatic bone hierarchy extraction.",
      exports: ["RagdollSolver", "RagdollNode", "RagdollOptions"],
      peerRequirements: ["three"],
      adapterCallbacks: ["HeightQueryFn"]
    },
    {
      subpath: "./platform-motion",
      purpose: "Moving-platform frame delta, nested parent inheritance, contact surface velocity, and detach momentum conservation.",
      exports: ["PlatformRiderTracker", "PlatformFrameDelta"],
      peerRequirements: ["three"],
      adapterCallbacks: ["GroundedSurfaceSnapshot"]
    },
    {
      subpath: "./hull-buoyancy",
      purpose: "Arbitrary closed-mesh hydrodynamic buoyancy, restoring pitch/roll torque, anisotropic quadratic drag, and splash emission.",
      exports: ["HullBuoyancySolver", "BuoyancyOptions", "BuoyancySamplePoint", "SplashEvent", "BuoyancyStepResult"],
      peerRequirements: ["three"],
      adapterCallbacks: ["PhysicsBodyProxy", "WaterHeightFn"]
    },
    {
      subpath: "./constraint-chains",
      purpose: "Breakable XPBD rope/cable/chain solver and Ackermann/Pacejka multi-wheel vehicle suspension solver.",
      exports: ["ConstraintChain", "VehicleSuspensionSystem", "computeAckermannAngles", "RopeOptions", "RopeAnchor", "WheelSpec", "WheelRuntimeState", "VehicleControlInput"],
      peerRequirements: ["three"],
      adapterCallbacks: ["HeightQueryFn", "RaycastQueryFn", "PhysicsBodyProxy", "onBreak"]
    },
    {
      subpath: "./cloth-tear",
      purpose: "Tearable XPBD cloth and soft membrane solver with dynamic topology vertex splitting, wind, and sphere collisions.",
      exports: ["TearableClothSolver", "ClothGridOptions", "ClothColliderSphere"],
      peerRequirements: ["three"],
      adapterCallbacks: []
    },
    {
      subpath: "./water-ripples",
      purpose: "GPU ping-pong and CPU fallback wave/ripple simulator with PBR interactive water surface shader and caustic helper.",
      exports: ["WaterRippleSimulator", "createInteractiveWaterMaterial", "sampleCausticPattern", "WaterRippleOptions", "WaterSurfaceMaterialOptions", "InteractiveWaterHandle"],
      peerRequirements: ["three"],
      adapterCallbacks: []
    },
    {
      subpath: "./weather-atmosphere",
      purpose: "Exponential height-fog sun scattering shader patch, procedural FBM sky dome, and frustum-locked GPU precipitation.",
      exports: ["patchAtmosphericFog", "createAtmosphericSkyDome", "PrecipitationSystem", "AtmosphericFogOptions", "SkyDomeOptions", "PrecipitationOptions", "AtmosphericFogHandle", "SkyDomeHandle"],
      peerRequirements: ["three"],
      adapterCallbacks: ["HeightQueryFn", "onGroundHit"]
    },
    {
      subpath: "./foliage-wake",
      purpose: "Instanced foliage wind-gust and multi-entity radial push-wake PBR vertex shader patch.",
      exports: ["FoliageWakeController", "MAX_FOLIAGE_WAKE_ENTITIES", "FoliageWakeOptions"],
      peerRequirements: ["three"],
      adapterCallbacks: []
    },
    {
      subpath: "./surface-detail",
      purpose: "Composable PBR shader patches for triplanar micro-detail, slope accumulation, wetness puddles, and impact scorch spheres.",
      exports: ["patchSurfaceDetail", "MAX_SCORCH_SPHERES", "TriplanarDetailOptions", "SlopeAccumulationOptions", "DynamicWetnessOptions", "ImpactScorchOptions", "SurfaceDetailOptions", "SurfaceDetailHandle"],
      peerRequirements: ["three"],
      adapterCallbacks: []
    },
    {
      subpath: "./crowd-avoidance",
      purpose: "Spatial-hashed 2D/3D ORCA/RVO velocity-obstacle crowd solver, static segment avoidance, and Dijkstra grid flow-field.",
      exports: ["CrowdAvoidanceSolver", "GridFlowField", "CrowdAgent", "StaticSegmentObstacle", "CrowdSolverOptions", "FlowFieldOptions"],
      peerRequirements: ["three"],
      adapterCallbacks: []
    },
    {
      subpath: "./spline-transit",
      purpose: "Directed spline track network with arc-length lookup, dynamic switches, banking cant, articulated chains, and headway queries.",
      exports: ["SplineTransitNetwork", "SplineEdgeSpec", "SplinePose", "TransitFollower", "ArticulatedUnitPose"],
      peerRequirements: ["three"],
      adapterCallbacks: []
    },
    {
      subpath: "./spatial-perception",
      purpose: "Vision-cone multi-ray line-of-sight evaluation, stealth/light scoring, and tactical cover-point ranking.",
      exports: ["evaluateSight", "evaluateCoverPoints", "ObserverSpec", "TargetSpec", "SightEvaluationResult", "CoverCandidateEvaluation"],
      peerRequirements: ["three"],
      adapterCallbacks: ["RaycastQueryFn", "lightSampler"]
    },
    {
      subpath: "./render-portals",
      purpose: "Frustum-culled, staggered-budget render-target manager for oblique-clipped mirrors, monitors, and zoom scopes.",
      exports: ["RenderPortalManager", "PortalKind", "RenderPortalConfig"],
      peerRequirements: ["three"],
      adapterCallbacks: []
    },
    {
      subpath: "./lod-impostor",
      purpose: "Multi-angle billboard/impostor diffuse+normal atlas baker, view-angle UV shader switcher, and THREE.LOD / instanced cluster manager.",
      exports: ["bakeImpostorAtlas", "computeImpostorCellIndex", "ImpostorLODManager", "ImpostorBakeOptions", "ImpostorBillboardOptions", "ImpostorAtlasResult", "LODClusterOptions"],
      peerRequirements: ["three"],
      adapterCallbacks: []
    },
    {
      subpath: "./camera-rig",
      purpose: "Collision-aware spring-arm camera rig with mode transitions, trigonometric trauma shake, and speed-linked FOV scaling.",
      exports: ["CinemaCameraRig", "CameraRigMode", "CameraModeProfile", "CameraRigOptions"],
      peerRequirements: ["three"],
      adapterCallbacks: ["RaycastQueryFn"]
    },
    {
      subpath: "./gpu-particles",
      purpose: "Pre-allocated instanced VFX burst particle pool and camera-facing triangle-strip ribbon trails.",
      exports: ["GPUParticlePool", "RibbonTrail", "ParticlePoolOptions", "ParticleBurstOptions", "RibbonTrailOptions"],
      peerRequirements: ["three"],
      adapterCallbacks: []
    },
    {
      subpath: "./foley-audio",
      purpose: "100% procedural Web Audio modal impact, friction scrape, harmonic engine, wind, and Doppler spatial synthesizer.",
      exports: ["FoleyAudioEngine", "computeDopplerPitch", "FoleyAudioOptions", "SpatialSourceOptions"],
      peerRequirements: ["three"],
      adapterCallbacks: []
    },
    {
      subpath: "./grammar-layout",
      purpose: "Domain-agnostic OBB subdivision, 2D polygon inset/Voronoi partitioning, extrusion, planar graphs with corner fillets, and socket attachment.",
      exports: ["splitOBBByRatio", "insetPolygon2D", "partitionPolygonVoronoi", "extrudeProfileWithCap", "generatePlanarGraph", "createIntersectionFillets", "solveSocketAttachment", "OBB3D", "PlanarGraphNode", "PlanarGraphEdge", "PlanarGraphResult", "VoronoiCell2D", "IntersectionFilletMesh", "TransformSocket", "SocketPlacementResult"],
      peerRequirements: ["three"],
      adapterCallbacks: []
    },
    {
      subpath: "./ik-locomotion",
      purpose: "Generic N-limb procedural stepping gait controller with parabolic swing, 2-bone analytical IK, and pelvis/spine lean.",
      exports: ["MultiLimbGaitController", "LimbChainSpec", "GaitControllerOptions"],
      peerRequirements: ["three"],
      adapterCallbacks: ["HeightQueryFn"]
    },
    {
      subpath: "./spatial-grid",
      purpose: "Allocation-free 3D/2D spatial hash grids with O(1) cell queries, Amanatides-Woo DDA ray traversal, fixed-step accumulator, and seeded PRNG.",
      exports: ["SpatialHashGrid3D", "SpatialHashGrid2D", "FixedStepAccumulator", "createSeededRng", "SpatialEntry3D", "SpatialEntry2D", "DDACellVisit3D", "DDACellVisit2D", "SeededRng", "FixedStepOptions"],
      peerRequirements: ["three"],
      adapterCallbacks: []
    },
    {
      subpath: "./projectile-ballistics",
      purpose: "Pre-allocated swept-segment projectile pool with gravity, quadratic air drag, crosswind, ricochet, penetration, and shockwave falloff.",
      exports: ["BallisticSystem", "computeShockwaveFalloff", "SurfaceBallisticMaterial", "ProjectileSpawnOptions", "ProjectileState", "BallisticImpactEvent", "BallisticSystemOptions", "ShockwaveFalloffResult"],
      peerRequirements: ["three"],
      adapterCallbacks: ["RaycastQueryFn", "materialResolver", "onHit", "onRicochet", "onPenetrate", "onExpire"]
    },
    {
      subpath: "./aerodynamics",
      purpose: "Multi-surface airfoil physics solver computing relative airflow, angle of attack, stall lift curves, induced drag, control deflections, thrust, and ground effect.",
      exports: ["AerodynamicBodySolver", "AirfoilSurfaceSpec", "AerodynamicSurfaceForces", "AerodynamicStepResult", "AerodynamicBodyOptions"],
      peerRequirements: ["three"],
      adapterCallbacks: ["PhysicsBodyProxy", "HeightQueryFn"]
    },
    {
      subpath: "./orbital-gravity",
      purpose: "Configurable directional zones, radial attractors, surface-normal gravity fields, and smooth surface-align quaternion helper.",
      exports: ["GravityFieldSolver", "computeSurfaceAlignQuaternion", "DirectionalGravityRegion", "RadialGravityAttractor", "SurfaceNormalAttractor", "GravityFieldOptions"],
      peerRequirements: ["three"],
      adapterCallbacks: ["PhysicsBodyProxy", "sampleSurfaceNormal"]
    },
    {
      subpath: "./voxel-isosurface",
      purpose: "Chunked 3D voxel & SDF density editing with greedy coplanar meshing, vertex AO, smooth isosurface extraction, and dirty collider sync.",
      exports: ["VoxelChunkVolume", "buildGreedyVoxelMesh", "buildMarchingCubesMesh", "VoxelVolumeOptions", "VoxelChunkData", "GreedyMeshOptions"],
      peerRequirements: ["three"],
      adapterCallbacks: ["ColliderSyncAdapter"]
    },
    {
      subpath: "./inverse-kinematics",
      purpose: "Arbitrary N-bone FABRIK with pole-vector hints, constrained CCD hinge/swing IK, and multi-bone proportional aim twist.",
      exports: ["solveFABRIKChain", "solveCCDIKChain", "applyMultiBoneAimTwist", "IKJointConstraint", "IKSolverResult"],
      peerRequirements: ["three"],
      adapterCallbacks: []
    },
    {
      subpath: "./fluid-plume",
      purpose: "Zero-allocation 2D and 3D Eulerian advection/diffusion/projection fluid plume grids with thermal buoyancy and vorticity confinement.",
      exports: ["FluidPlumeGrid2D", "FluidPlumeGrid3D", "FluidGrid2DOptions", "FluidGrid3DOptions"],
      peerRequirements: ["three"],
      adapterCallbacks: []
    },
    {
      subpath: "./hud-and-replay",
      purpose: "3D-to-2D viewport projection with behind-camera detection and edge clamping, critically damped 2D HUD springs, and ring-buffer state replay.",
      exports: ["projectWorldToViewport", "ScreenMarkerSpring", "StateReplayBuffer", "ViewportProjectionResult", "ReplaySnapshot", "SnapshotInterpolator"],
      peerRequirements: ["three"],
      adapterCallbacks: []
    }
  ]
};

// src/manifest/index.ts
var LIBRARY_MANIFEST = manifest_default;
function getSubpathManifest(subpath) {
  return LIBRARY_MANIFEST.subpaths.find((s) => s.subpath === subpath);
}
function listSubpaths() {
  return LIBRARY_MANIFEST.subpaths.map((s) => s.subpath);
}
export {
  LIBRARY_MANIFEST,
  getSubpathManifest,
  listSubpaths
};
//# sourceMappingURL=index.js.map
