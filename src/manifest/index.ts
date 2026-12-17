import manifestJson from '../../manifest.json' with { type: 'json' };

export interface SubpathManifestEntry {
  subpath: string;
  purpose: string;
  exports: string[];
  peerRequirements: string[];
  adapterCallbacks: string[];
}

export interface LibraryManifest {
  name: string;
  version: string;
  peerDependencies: Record<string, string>;
  subpaths: SubpathManifestEntry[];
}

export const LIBRARY_MANIFEST: LibraryManifest = manifestJson as LibraryManifest;

export function getSubpathManifest(subpath: string): SubpathManifestEntry | undefined {
  return LIBRARY_MANIFEST.subpaths.find((s) => s.subpath === subpath);
}

export function listSubpaths(): string[] {
  return LIBRARY_MANIFEST.subpaths.map((s) => s.subpath);
}
