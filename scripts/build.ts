import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { build } from 'esbuild';

const MODULES = [
  'contracts',
  'manifest',
  'fracture',
  'mesh-slice',
  'terrain-sculpt',
  'decal-pool',
  'ragdoll',
  'platform-motion',
  'hull-buoyancy',
  'constraint-chains',
  'cloth-tear',
  'water-ripples',
  'weather-atmosphere',
  'foliage-wake',
  'surface-detail',
  'crowd-avoidance',
  'spline-transit',
  'spatial-perception',
  'render-portals',
  'lod-impostor',
  'camera-rig',
  'gpu-particles',
  'foley-audio',
  'grammar-layout',
  'ik-locomotion',
  'spatial-grid',
  'projectile-ballistics',
  'aerodynamics',
  'orbital-gravity',
  'voxel-isosurface',
  'inverse-kinematics',
  'fluid-plume',
  'hud-and-replay',
];

async function runBuild(): Promise<void> {
  const root = process.cwd();
  const distDir = path.join(root, 'dist');
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(distDir, { recursive: true });

  const entryPoints: Record<string, string> = {};
  for (const mod of MODULES) {
    entryPoints[`${mod}/index`] = path.join(root, 'src', mod, 'index.ts');
  }

  await build({
    entryPoints,
    outdir: distDir,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    sourcemap: true,
    splitting: false,
    treeShaking: true,
    external: ['three', 'three/*'],
    logLevel: 'info',
  });

  execSync('npx tsc -p tsconfig.lib.json', {
    cwd: root,
    stdio: 'inherit',
  });

  const rootManifestPath = path.join(root, 'manifest.json');
  if (!fs.existsSync(rootManifestPath)) {
    throw new Error('Missing manifest.json at repository root');
  }

  fs.copyFileSync(rootManifestPath, path.join(distDir, 'manifest.json'));

  const manifest = JSON.parse(fs.readFileSync(rootManifestPath, 'utf8')) as {
    subpaths: Array<{ subpath: string }>;
  };

  for (const entry of manifest.subpaths) {
    const folder = entry.subpath.startsWith('./') ? entry.subpath.slice(2) : entry.subpath;
    const jsFile = path.join(distDir, folder, 'index.js');
    const dtsFile = path.join(distDir, folder, 'index.d.ts');

    if (!fs.existsSync(jsFile)) {
      throw new Error(`Build verification failed: missing ${jsFile} for ${entry.subpath}`);
    }
    if (!fs.existsSync(dtsFile)) {
      throw new Error(`Build verification failed: missing ${dtsFile} for ${entry.subpath}`);
    }

    const jsContent = fs.readFileSync(jsFile, 'utf8');
    if (
      jsContent.includes('WebGLRenderer.js') ||
      jsContent.includes('THREE.REVISION') ||
      jsContent.includes('ShaderChunk.js')
    ) {
      throw new Error(`Build verification failed: three internals bundled inside ${jsFile}`);
    }
  }

  console.log(`Verified & built ${MODULES.length} ESM modules + .d.ts declarations into dist/`);
}

runBuild().catch((err) => {
  console.error(err);
  process.exit(1);
});
