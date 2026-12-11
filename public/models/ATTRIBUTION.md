# Model attribution

`brain-atlas.glb` is built from **BodyParts3D**, © The Database Center for Life Science (DBCLS),
licensed under [CC Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).

- License: https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html
- Source: `partof_BP3D_4.0_obj_99.zip`, https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html
- Publication: Mitsuhashi et al. (2009), BodyParts3D: 3D structure database for anatomical concepts. https://doi.org/10.1093/nar/gkn613

Adaptations (scripts/build_brain_atlas.py): 59 brain, cerebellum and brainstem meshes grouped into
15 display structures per side; axes converted to Y-up; one loop subdivision and Taubin smoothing;
simplified and meshopt-compressed with glTF-Transform; colours chosen for this viewer.