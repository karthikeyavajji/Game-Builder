import type * as THREE from 'three';
export interface Disposable {
    dispose(): void;
}
export interface ColliderHandle {
    id: string;
    bounds?: THREE.Box3;
    userData?: Record<string, unknown>;
}
export interface ColliderSyncAdapter {
    invalidateCollider(id: string, bounds?: THREE.Box3): void;
    rebuildMeshCollider(id: string, geometry: THREE.BufferGeometry): void;
    removeCollider(id: string): void;
}
export interface PhysicsBodyProxy {
    readonly position: THREE.Vector3;
    readonly quaternion: THREE.Quaternion;
    readonly linearVelocity: THREE.Vector3;
    readonly angularVelocity: THREE.Vector3;
    readonly mass: number;
    applyImpulse(impulse: THREE.Vector3, worldPoint?: THREE.Vector3): void;
    applyForceAtPoint(force: THREE.Vector3, worldPoint: THREE.Vector3): void;
    setSleeping(sleeping: boolean): void;
}
export interface GroundedSurfaceSnapshot {
    surfaceId: string;
    worldMatrix: THREE.Matrix4;
    previousWorldMatrix: THREE.Matrix4;
}
export interface HeightQueryResult {
    height: number;
    normal?: THREE.Vector3;
}
export type HeightQueryFn = (x: number, z: number) => HeightQueryResult;
export type WaterHeightFn = (x: number, z: number, time: number) => number;
export interface RaycastHit {
    point: THREE.Vector3;
    normal: THREE.Vector3;
    distance: number;
    objectId?: string;
}
export type RaycastQueryFn = (origin: THREE.Vector3, direction: THREE.Vector3, maxDistance: number) => RaycastHit | null;
export interface Vec3Like {
    x: number;
    y: number;
    z: number;
}
export interface QuatLike {
    x: number;
    y: number;
    z: number;
    w: number;
}
//# sourceMappingURL=index.d.ts.map