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

  const rootManifest = path.join(root, 'manifest.json');
  if (fs.existsSync(rootManifest)) {
    fs.copyFileSync(rootManifest, path.join(distDir, 'manifest.json'));
  }

  console.log(`Built ${MODULES.length} ESM modules + .d.ts declarations into dist/`);
}

runBuild().catch((err) => {
  console.error(err);
  process.exit(1);
});
