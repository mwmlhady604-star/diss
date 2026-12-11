"""Build public/models/brain-atlas.glb from BodyParts3D 4.0 (CC BY 4.0).

    pip install trimesh numpy
    python scripts/build_brain_atlas.py <bodyparts3d dir>
    npx @gltf-transform/cli meshopt public/models/brain-atlas.raw.glb public/models/brain-atlas.glb

<bodyparts3d dir> holds partof_BP3D_4.0_obj_99.zip and the partof_*.txt
tables from https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html

Every display structure becomes one named node per side (e.g. "frontal_L"),
so the page can hide, fade or explode each one. Units: mm, Z-up in the
source; the GLB is Y-up with anterior facing +Z.
"""
import csv, collections, io, json, pathlib, sys, zipfile

import numpy as np
import trimesh

SRC = pathlib.Path(sys.argv[1])
OUT = pathlib.Path(__file__).resolve().parent.parent / "public" / "models" / "brain-atlas.raw.glb"

# display structure -> BodyParts3D concept names it is made of
STRUCTURES = {
    "frontal": ["superior frontal gyrus", "middle frontal gyrus", "inferior frontal gyrus", "precentral gyrus"],
    "parietal": ["postcentral gyrus", "supramarginal gyrus", "angular gyrus", "superior parietal lobule"],
    "temporal": ["middle temporal gyrus", "inferior temporal gyrus", "fusiform gyrus"],
    "occipital": ["occipital lobe"],
    "insula": ["insula"],
    "limbic": ["cingulate gyrus", "parahippocampal gyrus"],
    "hippocampus": ["archicortex", "hippocampus", "hippocampal formation"],
    "whiteMatter": ["subcortex of", "white matter of"],
    "internalCapsule": ["internal capsule"],
    "ventricles": ["lateral ventricle", "third ventricle", "fourth ventricle", "cerebral aqueduct"],
    "diencephalon": ["hypothalamus", "tuber cinereum", "habenula", "pineal body"],
    "midbrain": ["midbrain", "colliculus"],
    "pons": ["pons"],
    "medulla": ["medulla oblongata"],
    "cerebellum": ["cerebellum"],
}
ROOTS = ["FMA50801", "FMA67944", "FMA79876"]  # brain, cerebellum, brainstem


def table(name):
    with open(SRC / name, encoding="utf-8") as f:
        rows = csv.reader(f, delimiter="\t")
        next(rows)
        return list(rows)


def element_files():
    names = {r[0]: r[2] for r in table("partof_parts_list_e.txt")}
    by_concept, by_file = collections.defaultdict(set), collections.defaultdict(set)
    for cid, _, fj in table("partof_element_parts.txt"):
        by_concept[cid].add(fj)
        by_file[fj].add(cid)
    files = set().union(*(by_concept[r] for r in ROOTS))
    for fj in sorted(files):
        concept = min(by_file[fj], key=lambda c: len(by_concept[c]))
        yield fj, names[concept]


def structure_of(name):
    for key, parts in STRUCTURES.items():
        if any(part in name for part in parts):
            return key
    raise SystemExit(f"unmapped structure: {name}")


def read_obj(raw):
    verts, faces = [], []
    for line in io.TextIOWrapper(io.BytesIO(raw), encoding="utf-8", errors="ignore"):
        if line.startswith("v "):
            verts.append([float(x) for x in line.split()[1:4]])
        elif line.startswith("f "):
            faces.append([int(p.split("/")[0]) - 1 for p in line.split()[1:4]])
    return np.asarray(verts, np.float64), np.asarray(faces, np.int64)


def smooth(mesh):
    """The 99%-reduced source is visibly faceted: one loop subdivision rounds
    the gyri, Taubin smoothing then removes the remaining kinks without
    shrinking the structure. gltf-transform simplify trims the count after."""
    mesh.merge_vertices()
    vertices, faces = trimesh.remesh.subdivide_loop(mesh.vertices, mesh.faces, iterations=1)
    mesh = trimesh.Trimesh(vertices, faces, process=True)
    before = mesh.vertices.copy()
    trimesh.smoothing.filter_taubin(mesh, lamb=0.5, nu=-0.53, iterations=8)
    # Taubin diverges on a few non-manifold pieces: keep the subdivided
    # vertices wherever smoothing moved them unreasonably far.
    moved = np.linalg.norm(mesh.vertices - before, axis=1)
    wild = moved > 1.5  # mm
    if wild.any():
        vertices = mesh.vertices.copy()
        vertices[wild] = before[wild]
        mesh.vertices = vertices
    return mesh


def main():
    archive = zipfile.ZipFile(SRC / "partof_BP3D_4.0_obj_99.zip")
    by_name = {pathlib.Path(n).stem: n for n in archive.namelist() if n.endswith(".obj")}
    groups = collections.defaultdict(list)
    for fj, name in element_files():
        v, f = read_obj(archive.read(by_name[fj]))
        # mm, Z-up, anterior = -Y  ->  Y-up, anterior = -X: the viewer's camera
        # sits on +Z, so the brain shows its lateral face, front to the left,
        # the classic textbook view. (A rotation: the axes are only permuted.)
        v = np.column_stack([v[:, 1], v[:, 2], v[:, 0]])
        side = "L" if name.startswith("left ") else "R" if name.startswith("right ") else "C"
        groups[(structure_of(name), side)].append((v, f, name))

    scene = trimesh.Scene()
    report = {}
    for (key, side), parts in sorted(groups.items()):
        mesh = trimesh.util.concatenate([smooth(trimesh.Trimesh(v, f, process=True)) for v, f, _ in parts])
        mesh.fix_normals()
        node = f"{key}_{side}"
        scene.add_geometry(mesh, node_name=node, geom_name=node)
        report[node] = {"faces": len(mesh.faces), "sources": sorted({n for _, _, n in parts})}
    scene.apply_translation(-scene.bounds.mean(axis=0))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    scene.export(OUT)
    print(json.dumps(report, indent=1))
    print("bounds", scene.bounds.round(1).tolist(), "faces", sum(r["faces"] for r in report.values()))


main()
