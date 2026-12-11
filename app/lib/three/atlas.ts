import * as THREE from "three";
import type { Dissection } from "./dissect";
import type { LoadedOrgan } from "./loaders";

/**
 * Atlas models are built from real segmented anatomy (BodyParts3D, CC BY 4.0,
 * see scripts/build_brain_atlas.py): one node per structure and side, named
 * `<part>_<L|R|C>`. Unlike the single-shell models, their inside is real
 * geometry, so fading the cortex shows the actual ventricles and hippocampus.
 */
export const ATLAS_PARTS = [
  "frontal", "parietal", "temporal", "occipital", "insula", "limbic",
  "hippocampus", "whiteMatter", "internalCapsule", "ventricles", "diencephalon",
  "midbrain", "pons", "medulla", "cerebellum",
] as const;
export type AtlasPart = (typeof ATLAS_PARTS)[number];

/** Display order and grouping in the layers panel, outside in. */
export const ATLAS_LAYERS: { id: "cortex" | "deep" | "stem"; parts: AtlasPart[] }[] = [
  { id: "cortex", parts: ["frontal", "parietal", "temporal", "occipital", "insula", "limbic"] },
  { id: "deep", parts: ["whiteMatter", "internalCapsule", "hippocampus", "ventricles", "diencephalon"] },
  { id: "stem", parts: ["midbrain", "pons", "medulla", "cerebellum"] },
];

const COLORS: Record<AtlasPart, string> = {
  frontal: "#e59a8f",
  parietal: "#e9b48a",
  temporal: "#9cc5a0",
  occipital: "#93b2dc",
  insula: "#c4a1d8",
  limbic: "#e7cb76",
  hippocampus: "#f09a4d",
  whiteMatter: "#f3ece0",
  internalCapsule: "#dccfb6",
  ventricles: "#4b9de0",
  diencephalon: "#d9738f",
  midbrain: "#b48ab0",
  pons: "#a38bcc",
  medulla: "#8a82c2",
  cerebellum: "#cf8a6b",
};

/** Hotspots that stand for several parts (the brainstem is three). */
const HOTSPOT_PARTS: Record<string, AtlasPart[]> = {
  brainstem: ["midbrain", "pons", "medulla"],
};

const NAME = /^([a-zA-Z]+)_([LRC])$/;

export function atlasPartOf(mesh: THREE.Object3D): AtlasPart | null {
  const match = NAME.exec(mesh.name);
  return match && (ATLAS_PARTS as readonly string[]).includes(match[1]) ? (match[1] as AtlasPart) : null;
}

export function isAtlas(meshes: THREE.Mesh[]) {
  return meshes.length > 1 && meshes.every((mesh) => atlasPartOf(mesh));
}

export function atlasColor(part: AtlasPart) {
  return COLORS[part];
}

/** Gives every structure its own tissue-like material (the GLB ships none). */
export function styleAtlas(meshes: THREE.Mesh[]) {
  const shared = new Map<AtlasPart, THREE.MeshPhysicalMaterial>();
  meshes.forEach((mesh) => {
    const part = atlasPartOf(mesh);
    if (!part) return;
    let material = shared.get(part);
    if (!material) {
      material = new THREE.MeshPhysicalMaterial({
        color: COLORS[part],
        roughness: part === "ventricles" ? 0.3 : 0.55,
        metalness: 0,
        sheen: 0.35,
        sheenRoughness: 0.6,
        sheenColor: new THREE.Color(COLORS[part]).lerp(new THREE.Color(0xffffff), 0.5),
        clearcoat: part === "ventricles" ? 0.5 : 0.08,
        clearcoatRoughness: 0.5,
      });
      material.name = part;
      shared.set(part, material);
    }
    (mesh.material as THREE.Material | undefined)?.dispose();
    mesh.material = material;
    mesh.userData.atlasPart = part;
  });
}

function partsFor(id: string): AtlasPart[] {
  if (HOTSPOT_PARTS[id]) return HOTSPOT_PARTS[id];
  return (ATLAS_PARTS as readonly string[]).includes(id) ? [id as AtlasPart] : [];
}

/** Where a structure's dot belongs: the point of it that sticks out furthest
 *  from the centre of the brain, in pivot space. */
export function atlasAnchor(organ: LoadedOrgan, hotspotId: string): THREE.Vector3 | null {
  const parts = partsFor(hotspotId);
  const meshes = organ.meshes.filter((mesh) => parts.includes(atlasPartOf(mesh)!));
  if (!meshes.length) return null;
  organ.pivot.updateWorldMatrix(true, true);
  const toPivot = organ.pivot.matrixWorld.clone().invert();
  const points: THREE.Vector3[] = [];
  const v = new THREE.Vector3();
  meshes.forEach((mesh) => {
    const local = toPivot.clone().multiply(mesh.matrixWorld);
    const position = mesh.geometry.getAttribute("position");
    const step = Math.max(1, Math.floor(position.count / 4000));
    for (let i = 0; i < position.count; i += step) points.push(v.fromBufferAttribute(position, i).applyMatrix4(local).clone());
  });
  const centroid = points.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(points.length);
  const direction = centroid.lengthSq() > 1e-4 ? centroid.clone().normalize() : new THREE.Vector3(0, 0, 1);
  // Bias towards the viewer so a dot on a side lobe is not hidden at rest.
  direction.add(new THREE.Vector3(0, 0, 0.35)).normalize();
  let best = points[0];
  let bestScore = -Infinity;
  for (const p of points) {
    const score = p.dot(direction);
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return best;
}

/** Exploded view that moves the real structures apart instead of cutting
 *  the surface into regions. */
export function buildAtlasExplosion(organ: LoadedOrgan, hotspotIds: string[]): Dissection {
  organ.pivot.updateWorldMatrix(true, true);
  const toPivot = organ.pivot.matrixWorld.clone().invert();
  const parentToPivot = new Map<THREE.Mesh, THREE.Matrix3>();
  const moves = organ.meshes.map((mesh) => {
    const box = new THREE.Box3().setFromObject(mesh);
    const center = box.getCenter(new THREE.Vector3()).applyMatrix4(toPivot);
    // Deep structures travel less, so the layers peel off in order.
    const part = atlasPartOf(mesh)!;
    const reach = ATLAS_LAYERS[0].parts.includes(part) ? 1 : ATLAS_LAYERS[2].parts.includes(part) ? 0.85 : 0.45;
    const direction = center.lengthSq() > 1e-4 ? center.clone().normalize() : new THREE.Vector3(0, 1, 0);
    // Displacement is authored in pivot space; convert to the mesh parent's space.
    const parentInverse = mesh.parent!.matrixWorld.clone().invert().multiply(organ.pivot.matrixWorld);
    parentToPivot.set(mesh, new THREE.Matrix3().setFromMatrix4(parentInverse));
    return { mesh, part, home: mesh.position.clone(), direction: direction.multiplyScalar(reach) };
  });
  const SPREAD = 0.72;
  const group = new THREE.Group();
  return {
    group,
    apply(amount) {
      const offsets = new Map<string, THREE.Vector3>();
      const sums = new Map<AtlasPart, { total: THREE.Vector3; count: number }>();
      moves.forEach(({ mesh, part, home, direction }) => {
        const pivotOffset = direction.clone().multiplyScalar(amount * SPREAD);
        mesh.position.copy(home).add(pivotOffset.clone().applyMatrix3(parentToPivot.get(mesh)!));
        const sum = sums.get(part) ?? { total: new THREE.Vector3(), count: 0 };
        sum.total.add(pivotOffset);
        sum.count += 1;
        sums.set(part, sum);
      });
      hotspotIds.forEach((id) => {
        const parts = partsFor(id).map((part) => sums.get(part)).filter(Boolean) as { total: THREE.Vector3; count: number }[];
        if (!parts.length) return;
        const total = parts.reduce((acc, item) => acc.add(item.total.clone().divideScalar(item.count)), new THREE.Vector3());
        offsets.set(id, total.divideScalar(parts.length));
      });
      return offsets;
    },
    dispose() {
      moves.forEach(({ mesh, home }) => mesh.position.copy(home));
    },
  };
}
