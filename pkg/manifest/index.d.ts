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
export declare const LIBRARY_MANIFEST: LibraryManifest;
export declare function getSubpathManifest(subpath: string): SubpathManifestEntry | undefined;
export declare function listSubpaths(): string[];
//# sourceMappingURL=index.d.ts.map