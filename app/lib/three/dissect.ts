import * as THREE from "three";
import type { LoadedOrgan } from "./loaders";

/** How far, in pivot units, a piece travels at full dissection. */
const SPREAD = 0.8;

type Piece = {
  /** Hotspot this piece was grown around, so its dot can travel with it. */
  id: string | null;
  holder: THREE.Group;
  direction: THREE.Vector3;
  geometries: THREE.BufferGeometry[];
};

export type Dissection = {
  group: THREE.Group;
  /** Moves every piece out by `amount` (0–1) and returns where each dot went. */
  apply(amount: number): Map<string, THREE.Vector3>;
  dispose(): void;
};

/**
 * Every organ ships as one fused mesh, so there are no authored parts to pull
 * apart. Instead the surface is partitioned around the hotspots: each triangle
 * joins the piece of the named structure it lies nearest to. The pieces share
 * the source vertex buffers and material — only a new index is built — so a
 * dissection costs a few typed arrays, not a second copy of the model.
 */
export function buildDissection(
  organ: LoadedOrgan,
  anchors: { id: string; point: THREE.Vector3 }[],
): Dissection {
  // With no named structures, fall back to the eight octants of the specimen.
  const seeds = anchors.length >= 2
    ? anchors
    : [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => ({ id: "", point: new THREE.Vector3(x, y, z) }))));

  organ.pivot.updateWorldMatrix(true, true);
  const toPivot = organ.pivot.matrixWorld.clone().invert();

  const buckets = seeds.map(() => ({ indices: [] as number[][], center: new THREE.Vector3(), count: 0 }));
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const centroid = new THREE.Vector3();

  const sources = organ.meshes.map((mesh, meshIndex) => {
    const geometry = mesh.geometry as THREE.BufferGeometry;
    const position = geometry.getAttribute("position");
    const local = toPivot.clone().multiply(mesh.matrixWorld);
    const index = geometry.getIndex();
    const triangles = (index ? index.count : position.count) / 3;
    buckets.forEach((bucket) => (bucket.indices[meshIndex] = []));

    for (let tri = 0; tri < triangles; tri += 1) {
      const i0 = index ? index.getX(tri * 3) : tri * 3;
      const i1 = index ? index.getX(tri * 3 + 1) : tri * 3 + 1;
      const i2 = index ? index.getX(tri * 3 + 2) : tri * 3 + 2;
      a.fromBufferAttribute(position, i0).applyMatrix4(local);
      b.fromBufferAttribute(position, i1).applyMatrix4(local);
      c.fromBufferAttribute(position, i2).applyMatrix4(local);
      centroid.copy(a).add(b).add(c).multiplyScalar(1 / 3);

      let best = 0;
      let bestDistance = Infinity;
      for (let s = 0; s < seeds.length; s += 1) {
        const distance = centroid.distanceToSquared(seeds[s].point);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = s;
        }
      }
      const bucket = buckets[best];
      bucket.indices[meshIndex].push(i0, i1, i2);
      bucket.center.add(centroid);
      bucket.count += 1;
    }
    return { mesh, geometry, local };
  });

  const group = new THREE.Group();
  group.name = "dissection";
  const pieces: Piece[] = [];

  buckets.forEach((bucket, s) => {
    if (!bucket.count) return;
    const holder = new THREE.Group();
    const geometries: THREE.BufferGeometry[] = [];
    sources.forEach(({ mesh, geometry, local }, meshIndex) => {
      const list = bucket.indices[meshIndex];
      if (!list.length) return;
      const part = new THREE.BufferGeometry();
      for (const [name, attribute] of Object.entries(geometry.attributes)) part.setAttribute(name, attribute);
      part.setIndex(new THREE.BufferAttribute(new Uint32Array(list), 1));
      const piece = new THREE.Mesh(part, mesh.material);
      piece.matrixAutoUpdate = false;
      piece.matrix.copy(local);
      piece.frustumCulled = false;
      holder.add(piece);
      geometries.push(part);
    });
    const center = bucket.center.divideScalar(bucket.count);
    const direction = center.lengthSq() > 1e-4 ? center.clone().normalize() : new THREE.Vector3(0, 1, 0);
    group.add(holder);
    pieces.push({ id: seeds[s].id || null, holder, direction, geometries });
  });

  return {
    group,
    apply(amount) {
      const offsets = new Map<string, THREE.Vector3>();
      pieces.forEach((piece) => {
        piece.holder.position.copy(piece.direction).multiplyScalar(amount * SPREAD);
        if (piece.id) offsets.set(piece.id, piece.holder.position.clone());
      });
      return offsets;
    },
    dispose() {
      group.removeFromParent();
      // Only the index buffers are ours; the shared vertex attributes simply
      // re-upload for the intact mesh on its next draw.
      pieces.forEach((piece) => piece.geometries.forEach((geometry) => geometry.dispose()));
    },
  };
}
