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
export declare class RenderPortalManager implements Disposable {
    private readonly portals;
    private frameCounter;
    register(config: RenderPortalConfig): THREE.Texture;
    getTexture(id: string): THREE.Texture | null;
    getPortalCount(): number;
    private updateMirrorCamera;
    renderPortals(renderer: THREE.WebGLRenderer, scene: THREE.Scene, mainCamera: THREE.PerspectiveCamera): number;
    unregister(id: string): void;
    dispose(): void;
}
//# sourceMappingURL=index.d.ts.map