import * as THREE from "three";

/**
 * The organ models are closed surface shells: cut one open and there is
 * nothing inside. This module paints the inside. Wherever a back face shows
 * through an opening, the fragment is re-shaded as the tissue that would lie
 * on the cutting plane — found by casting the view ray onto the plane — so
 * the cut reads as a solid slice: grey and white matter in the brain, four
 * chambers in the heart, alveoli in the lungs, and so on.
 */

export type CapUniforms = {
  uCapNoise: { value: THREE.Data3DTexture };
  uPlaneOn: { value: number };
  uPlane: { value: THREE.Vector4 };
  uCapInv: { value: THREE.Matrix4 };
};

const NOISE_SIZE = 48;
const VALUE_CELLS = 6;
const WORLEY_CELLS = 8;

/**
 * Tileable 3D noise baked once on the CPU: R = smooth value noise, G = Worley
 * F1 (distance to the nearest scattered point). Sampling this is a couple of
 * texture fetches, where computing it in the shader made the D3D compiler
 * stall the page for seconds.
 */
function bakeNoise(): THREE.Data3DTexture {
  const n = NOISE_SIZE;
  const data = new Uint8Array(n * n * n * 4);
  let seed = 1337;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const lattice = new Float32Array(VALUE_CELLS ** 3).map(random);
  const at = (x: number, y: number, z: number) =>
    lattice[((x % VALUE_CELLS) * VALUE_CELLS + (y % VALUE_CELLS)) * VALUE_CELLS + (z % VALUE_CELLS)];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const points = new Float32Array(WORLEY_CELLS ** 3 * 3).map(random);
  for (let z = 0; z < n; z += 1) for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) {
    // Value noise.
    const fx = (x / n) * VALUE_CELLS, fy = (y / n) * VALUE_CELLS, fz = (z / n) * VALUE_CELLS;
    const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
    const tx = smooth(fx - ix), ty = smooth(fy - iy), tz = smooth(fz - iz);
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
    const value = lerp(
      lerp(lerp(at(ix, iy, iz), at(ix + 1, iy, iz), tx), lerp(at(ix, iy + 1, iz), at(ix + 1, iy + 1, iz), tx), ty),
      lerp(lerp(at(ix, iy, iz + 1), at(ix + 1, iy, iz + 1), tx), lerp(at(ix, iy + 1, iz + 1), at(ix + 1, iy + 1, iz + 1), tx), ty),
      tz,
    );
    // Worley F1, wrapping at the tile edge.
    const wx = (x / n) * WORLEY_CELLS, wy = (y / n) * WORLEY_CELLS, wz = (z / n) * WORLEY_CELLS;
    const cx = Math.floor(wx), cy = Math.floor(wy), cz = Math.floor(wz);
    let best = 9;
    for (let dz = -1; dz <= 1; dz += 1) for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const gx = cx + dx, gy = cy + dy, gz = cz + dz;
      const w = WORLEY_CELLS;
      const cell = ((((gx % w) + w) % w) * w + (((gy % w) + w) % w)) * w + (((gz % w) + w) % w);
      const px = gx + points[cell * 3], py = gy + points[cell * 3 + 1], pz = gz + points[cell * 3 + 2];
      best = Math.min(best, Math.hypot(px - wx, py - wy, pz - wz));
    }
    const i = ((z * n + y) * n + x) * 4;
    data[i] = Math.round(value * 255);
    data[i + 1] = Math.round(Math.min(best / 1.5, 1) * 255);
    data[i + 3] = 255;
  }
  const texture = new THREE.Data3DTexture(data, n, n, n);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

export function createCapUniforms(): CapUniforms {
  return {
    uCapNoise: { value: bakeNoise() },
    uPlaneOn: { value: 0 },
    uPlane: { value: new THREE.Vector4(0, 0, -1, 10) },
    uCapInv: { value: new THREE.Matrix4() },
  };
}

/** Cap branch for segmented atlas models (any `*-atlas.glb`). */
export const ATLAS_CAP = 10;

const ORGAN_INDEX: Record<string, number> = {
  heart: 1, brain: 2, lungs: 3, liver: 4, kidneys: 5, eyeball: 6, intestine: 7, pancreas: 8, skin: 9,
};

export function organIndexFromUrl(url: string) {
  const name = url.split("/").pop()?.replace(/\.glb$/, "") ?? "";
  if (name.endsWith("-atlas")) return ATLAS_CAP;
  return ORGAN_INDEX[name] ?? 0;
}

const CAP_GLSL = /* glsl */ `
uniform highp sampler3D uCapNoise;
uniform float uPlaneOn;
uniform vec4 uPlane;
uniform mat4 uCapInv;
varying vec3 vCapWorld;

float capNoise(vec3 x) { return texture(uCapNoise, x / ${VALUE_CELLS.toFixed(1)}).r; }
float capFbm(vec3 p) {
  return 0.5 * capNoise(p) + 0.25 * capNoise(p * 2.03 + 1.7) + 0.125 * capNoise(p * 4.1 + 3.1) + 0.0625 * capNoise(p * 8.3 + 5.3);
}
/** Worley F1: distance to the nearest scattered feature point. */
float capCells(vec3 p) { return texture(uCapNoise, p / ${WORLEY_CELLS.toFixed(1)}).g * 1.5; }
/** Thin branching lines: the zero set of a noise field. */
float capVessels(vec3 p, float width) { return smoothstep(width, 0.0, abs(capFbm(p) - 0.5)); }
vec3 ring(vec3 base, vec3 tint, float d, float a, float b) { return mix(tint, base, smoothstep(a, b, d)); }

/** Smooth inside-test for an axis-aligned ellipsoid: 1 inside, 0 outside. */
float blob(vec3 q, vec3 c, vec3 r, float soft) { return 1.0 - smoothstep(1.0 - soft, 1.0 + soft, length((q - c) / r)); }
/** Distance from p to segment ab. */
float seg(vec3 p, vec3 a, vec3 b) { vec3 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }

// Orientation (pivot space, /1.9): front of the brain is -x, up is +y,
// left-right is z. thick = tissue depth behind the slice, ~0 at its rim.
vec3 capPattern(vec3 q, float thick) {
  float grain = capFbm(q * 9.0);
  float rim = 1.0 - smoothstep(0.0, 0.1, thick);
  vec3 col;
#if CAP_ORGAN == 2
  {
    vec3 white = vec3(0.97, 0.92, 0.86);
    vec3 gray = vec3(0.72, 0.5, 0.52);
    // Cortex: a grey band that follows the outer surface, ragged where sulci dip in.
    float folds = capFbm(q * 6.0 + 2.0);
    float cortex = 1.0 - smoothstep(0.05 + 0.08 * folds, 0.09 + 0.1 * folds, thick);
    col = mix(white * (0.96 + 0.06 * grain), gray * (0.9 + 0.15 * grain), cortex);
    // Sulci: dark crevices running in from the rim.
    float sulci = capVessels(q * 4.5 + 1.3, 0.03) * (1.0 - smoothstep(0.08, 0.2, thick));
    col = mix(col, vec3(0.52, 0.24, 0.28), sulci * 0.85);
    // Corpus callosum: a bright arch above the ventricles.
    float arch = length(vec2((q.x + 0.03) / 0.42, (q.y - 0.0) / 0.22));
    float callosum = (1.0 - smoothstep(0.06, 0.1, abs(arch - 1.0))) * step(-0.02, q.y) * (1.0 - smoothstep(0.25, 0.32, abs(q.z)));
    col = mix(col, vec3(1.0, 0.97, 0.93), callosum * 0.9);
    // Thalamus and basal nuclei: soft grey islands.
    col = mix(col, vec3(0.84, 0.66, 0.66), blob(q, vec3(0.04, -0.12, sign(q.z) * 0.1), vec3(0.15, 0.1, 0.11), 0.15));
    col = mix(col, vec3(0.8, 0.6, 0.62), blob(q, vec3(-0.12, -0.04, sign(q.z) * 0.2), vec3(0.12, 0.09, 0.07), 0.2));
    // Lateral ventricles: fluid-filled, dark.
    float ventricle = blob(q, vec3(-0.02, 0.04, sign(q.z) * 0.06), vec3(0.34, 0.075, 0.07), 0.12);
    col = mix(col, vec3(0.36, 0.1, 0.16), ventricle);
    // Brainstem.
    float stem = 1.0 - smoothstep(0.09, 0.11, seg(q, vec3(0.08, -0.18, 0.0), vec3(0.2, -0.8, 0.0)));
    col = mix(col, vec3(0.9, 0.78, 0.72) * (0.92 + 0.1 * grain), stem);
    // Cerebellum with its white "tree of life".
    vec3 cc = vec3(0.4, -0.46, 0.0);
    float cere = blob(q, cc, vec3(0.27, 0.19, 0.5), 0.08);
    float a = atan(q.y - cc.y, q.x - cc.x);
    float leaves = abs(sin(a * 9.0 + capFbm(q * 8.0) * 3.0));
    float tree = (1.0 - smoothstep(0.12, 0.3, leaves)) * (1.0 - smoothstep(0.05, 0.2, length(q.xy - cc.xy) - 0.08));
    col = mix(col, mix(vec3(0.66, 0.42, 0.45), vec3(0.98, 0.92, 0.86), max(tree, 1.0 - smoothstep(0.05, 0.08, length(q.xy - cc.xy)))), cere);
    col = mix(col, vec3(0.72, 0.13, 0.2), capVessels(q * 3.2, 0.012) * 0.55);
  }
#elif CAP_ORGAN == 1
  {
    // Heart: striated myocardium, four chambers, septum, valve plane, epicardial fat.
    col = vec3(0.64, 0.18, 0.19) * (0.8 + 0.32 * capNoise(vec3(q.x * 26.0 + q.y * 10.0, q.y * 5.0, q.z * 5.0)));
    float lv = length((q.xy - vec2(0.2, -0.3)) * vec2(1.55, 1.0));
    float rv = length((q.xy - vec2(-0.3, -0.22)) * vec2(1.5, 1.1));
    float la = length(q.xy - vec2(0.24, 0.3));
    float ra = length(q.xy - vec2(-0.32, 0.27));
    col = ring(col, vec3(0.9, 0.7, 0.62), lv, 0.27, 0.3);
    col = ring(col, vec3(0.3, 0.02, 0.05) * (0.7 + 0.6 * smoothstep(0.0, 0.25, lv)), lv, 0.22, 0.25);
    col = ring(col, vec3(0.9, 0.7, 0.62), rv, 0.22, 0.25);
    col = ring(col, vec3(0.25, 0.06, 0.22) * (0.7 + 0.6 * smoothstep(0.0, 0.2, rv)), rv, 0.17, 0.2);
    col = ring(col, vec3(0.9, 0.7, 0.62), la, 0.19, 0.22);
    col = ring(col, vec3(0.3, 0.02, 0.05) * (0.7 + 0.6 * smoothstep(0.0, 0.18, la)), la, 0.15, 0.18);
    col = ring(col, vec3(0.9, 0.7, 0.62), ra, 0.2, 0.23);
    col = ring(col, vec3(0.25, 0.06, 0.22) * (0.7 + 0.6 * smoothstep(0.0, 0.19, ra)), ra, 0.16, 0.19);
    float valve = abs(q.y - 0.03 + 0.04 * sin(q.x * 9.0));
    col = mix(col, vec3(0.97, 0.9, 0.78), (1.0 - smoothstep(0.012, 0.026, valve)) * (1.0 - step(0.5, abs(q.x))));
    // Trabeculae: fine muscle ridges lining the ventricles.
    col = mix(col, vec3(0.5, 0.1, 0.12), capVessels(q * 9.0, 0.03) * (1.0 - smoothstep(0.25, 0.32, min(lv, rv))) * 0.6);
    col = mix(col, vec3(0.93, 0.8, 0.52), rim * 0.55 * smoothstep(0.4, 0.7, capFbm(q * 5.0)));
  }
#elif CAP_ORGAN == 3
  {
    // Alveoli: a fine sponge of pale air sacs inside thin pink walls.
    float c = capCells(q * 30.0);
    col = mix(vec3(0.97, 0.82, 0.82), vec3(0.72, 0.3, 0.34), smoothstep(0.32, 0.5, c));
    col = mix(col, vec3(0.96, 0.92, 0.86), capVessels(q * 1.6, 0.03));
    col = mix(col, vec3(0.42, 0.1, 0.2), capVessels(q * 2.8 + 3.1, 0.018));
    col *= 0.9 + 0.15 * grain;
    col = mix(col, vec3(0.86, 0.6, 0.62), rim * 0.5);
  }
#elif CAP_ORGAN == 4
  {
    float c = capCells(q * 8.0);
    col = mix(vec3(0.33, 0.06, 0.08), vec3(0.58, 0.2, 0.15), smoothstep(0.07, 0.11, c));
    col = mix(col, vec3(0.7, 0.32, 0.22), smoothstep(0.45, 0.62, c));
    col = mix(col, vec3(0.3, 0.3, 0.55), capVessels(q * 1.7, 0.03) * 0.8);
    col *= 0.9 + 0.15 * grain;
  }
#elif CAP_ORGAN == 5
  {
    float px = abs(q.x) - 0.46;
    float k = length(vec2(px * 1.6, q.y));
    float a = atan(q.y, px);
    col = vec3(0.64, 0.22, 0.2) * (0.88 + 0.2 * capNoise(q * 30.0));
    float pyramid = step(0.15, sin(a * 7.0)) * step(0.22, k) * step(k, 0.44);
    col = mix(col, vec3(0.46, 0.12, 0.16) * (0.85 + 0.3 * capNoise(vec3(a * 60.0, k * 3.0, 0.0))), pyramid);
    col = ring(col, vec3(0.96, 0.89, 0.74), k, 0.18, 0.21);
    col = mix(col, vec3(0.86, 0.55, 0.5), rim * 0.6);
  }
#elif CAP_ORGAN == 6
  {
    // Eye, read along the optic axis: sclera, choroid and retina as bands under
    // the surface; vitreous inside; the lens behind the cornea.
    vec3 axis = normalize(vec3(-0.53, 0.03, 0.85));
    col = vec3(0.88, 0.92, 0.95) * (0.93 + 0.08 * capFbm(q * 4.0));
    col = mix(col, vec3(0.9, 0.36, 0.27), 1.0 - smoothstep(0.06, 0.075, thick));
    col = mix(col, vec3(0.24, 0.1, 0.08), 1.0 - smoothstep(0.035, 0.05, thick));
    col = mix(col, vec3(0.98, 0.96, 0.92), 1.0 - smoothstep(0.015, 0.028, thick));
    vec3 l = q - axis * 0.66;
    float along = dot(l, axis);
    vec3 side = l - axis * along;
    col = mix(col, vec3(0.97, 0.82, 0.5) * (0.92 + 0.1 * grain), 1.0 - smoothstep(0.9, 1.05, length(vec2(along / 0.1, length(side) / 0.27))));
    float iris = (1.0 - smoothstep(0.02, 0.04, abs(dot(q, axis) - 0.78))) * smoothstep(0.1, 0.12, length(q - axis * dot(q, axis)));
    col = mix(col, vec3(0.32, 0.45, 0.62), iris);
  }
#elif CAP_ORGAN == 7
  {
    float c = capCells(q * 5.0);
    col = vec3(0.72, 0.32, 0.28);
    col = ring(col, vec3(0.92, 0.55, 0.5) * (0.85 + 0.3 * capNoise(q * 60.0)), c, 0.28, 0.31);
    col = ring(col, vec3(0.38, 0.12, 0.12), c, 0.18, 0.21);
    col *= 0.9 + 0.12 * grain;
  }
#elif CAP_ORGAN == 8
  {
    float c = capCells(q * 16.0);
    col = mix(vec3(0.72, 0.5, 0.36), vec3(0.94, 0.79, 0.6), smoothstep(0.12, 0.3, c));
    col = ring(col, vec3(0.99, 0.94, 0.86), capCells(q * 4.0 + 7.0), 0.07, 0.09);
    col = mix(col, vec3(0.97, 0.96, 0.88), capVessels(q * 0.9, 0.035));
  }
#elif CAP_ORGAN == 9
  {
    float y = q.y + 0.05 * capFbm(q * 6.0);
    vec3 epi = vec3(0.94, 0.76, 0.64);
    vec3 dermis = vec3(0.9, 0.6, 0.58) * (0.85 + 0.25 * capNoise(vec3(q.x * 40.0, q.y * 8.0, q.z * 40.0)));
    dermis = mix(dermis, vec3(0.72, 0.12, 0.16), capVessels(q * 4.0, 0.02));
    vec3 fat = mix(vec3(0.85, 0.66, 0.4), vec3(0.99, 0.89, 0.56), smoothstep(0.08, 0.2, capCells(q * 10.0)));
    col = y > 0.42 ? epi : (y > -0.32 ? dermis : fat);
    col = mix(col, vec3(0.55, 0.36, 0.3), 1.0 - smoothstep(0.0, 0.02, abs(y - 0.42)));
  }
#else
  col = vec3(0.66, 0.25, 0.24) * (0.85 + 0.3 * grain);
#endif
  // Moist, slightly uneven cut surface: soft occlusion at the rim and a faint sheen.
  col *= 0.8 + 0.2 * smoothstep(0.0, 0.14, thick);
  col *= 0.95 + 0.1 * capNoise(q * 70.0);
  return clamp(col, 0.0, 1.0);
}
`;

const patched = new WeakSet<THREE.Material>();

/** Adds the slice shading to a mesh material. Idempotent. */
export function patchCapMaterial(material: THREE.Material, uniforms: CapUniforms, organ: number) {
  // Each organ compiles only its own tissue branch; one shader carrying all
  // nine stalls the D3D shader compiler for seconds.
  const withDefines = material as THREE.Material & { defines?: Record<string, unknown> };
  withDefines.defines = { ...(withDefines.defines ?? {}), CAP_ORGAN: organ };
  // A WeakSet, not userData: clones copy userData but not the shader hook.
  if (patched.has(material)) return;
  patched.add(material);
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vCapWorld;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvCapWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${CAP_GLSL}`)
      .replace(
        "#include <dithering_fragment>",
        `#include <dithering_fragment>
        if (!gl_FrontFacing) {
          vec3 capPoint = vCapWorld;
          float capThick = 1.0;
          if (uPlaneOn > 0.5) {
            vec3 dir = normalize(vCapWorld - cameraPosition);
            float denom = dot(uPlane.xyz, dir);
            if (abs(denom) > 1e-4) {
              float t = -(dot(uPlane.xyz, cameraPosition) + uPlane.w) / denom;
              if (t > 0.0) {
                capPoint = cameraPosition + dir * t;
                capThick = length(vCapWorld - capPoint) / 1.9;
              }
            }
          }
          #if CAP_ORGAN == ${ATLAS_CAP}
          // Segmented models: every structure is its own closed mesh, so the
          // cut face simply shows that structure's own colour, as in an atlas.
          vec3 capTint = diffuse * (0.72 + 0.28 * smoothstep(0.0, 0.06, capThick));
          gl_FragColor = vec4(clamp(capTint, 0.0, 1.0), gl_FragColor.a);
          #else
          vec3 capLocal = (uCapInv * vec4(capPoint, 1.0)).xyz / 1.9;
          gl_FragColor = vec4(capPattern(capLocal, capThick), gl_FragColor.a);
          #endif
        }`,
      );
  };
  const previousKey = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => `${previousKey ? previousKey() : ""}|organ-cap-v4-${withDefines.defines?.CAP_ORGAN}`;
  material.needsUpdate = true;
}

// ------------------------------------------------------------------ particles

function dotTexture() {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(0.45, "rgba(255,255,255,.85)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

type Burst = {
  points: THREE.Points;
  origin: Float32Array;
  velocity: Float32Array;
  age: number;
  life: number;
};

/**
 * Specks of tissue that fly off whatever the cut just removed, so the slice
 * feels carved rather than switched.
 */
export class ParticleBursts {
  readonly group = new THREE.Group();
  private bursts: Burst[] = [];
  private texture = dotTexture();
  private sample = new THREE.Vector3();

  get active() {
    return this.bursts.length > 0;
  }

  /** `keep(p)` is true for points that stay; the others become particles. */
  emit(meshes: THREE.Mesh[], away: THREE.Vector3, removed: (point: THREE.Vector3) => boolean, color: THREE.Color, budget = 1400) {
    const positions: number[] = [];
    const velocities: number[] = [];
    const colors: number[] = [];
    const tint = new THREE.Color();
    for (const mesh of meshes) {
      const attribute = mesh.geometry.getAttribute("position");
      if (!attribute) continue;
      const tries = Math.min(attribute.count, budget * 8);
      for (let n = 0; n < tries && positions.length / 3 < budget; n += 1) {
        const index = Math.floor(Math.random() * attribute.count);
        this.sample.fromBufferAttribute(attribute, index).applyMatrix4(mesh.matrixWorld);
        if (!removed(this.sample)) continue;
        positions.push(this.sample.x, this.sample.y, this.sample.z);
        const spread = 0.6 + Math.random() * 1.6;
        velocities.push(
          away.x * spread + (Math.random() - 0.5) * 1.3,
          away.y * spread + (Math.random() - 0.5) * 1.3 + 0.35,
          away.z * spread + (Math.random() - 0.5) * 1.3,
        );
        tint.copy(color).lerp(new THREE.Color(0xffffff), Math.random() * 0.55);
        colors.push(tint.r, tint.g, tint.b);
      }
    }
    if (!positions.length) return;
    const geometry = new THREE.BufferGeometry();
    const origin = new Float32Array(positions);
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(colors), 3));
    const points = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        size: 0.06, map: this.texture, vertexColors: true, transparent: true,
        depthWrite: false, opacity: 1, sizeAttenuation: true, toneMapped: false,
      }),
    );
    points.frustumCulled = false;
    this.group.add(points);
    this.bursts.push({ points, origin, velocity: new Float32Array(velocities), age: 0, life: 1.5 });
  }

  update(delta: number) {
    this.bursts = this.bursts.filter((burst) => {
      burst.age += delta;
      const t = burst.age / burst.life;
      const attribute = burst.points.geometry.getAttribute("position") as THREE.BufferAttribute;
      const eased = 1 - Math.pow(1 - Math.min(t, 1), 3);
      for (let i = 0; i < attribute.count; i += 1) {
        attribute.setXYZ(
          i,
          burst.origin[i * 3] + burst.velocity[i * 3] * eased,
          burst.origin[i * 3 + 1] + burst.velocity[i * 3 + 1] * eased,
          burst.origin[i * 3 + 2] + burst.velocity[i * 3 + 2] * eased,
        );
      }
      attribute.needsUpdate = true;
      const material = burst.points.material as THREE.PointsMaterial;
      material.opacity = 1 - Math.min(t, 1);
      material.size = 0.06 * (1 - t * 0.5);
      if (t < 1) return true;
      burst.points.removeFromParent();
      burst.points.geometry.dispose();
      material.dispose();
      return false;
    });
  }

  clear() {
    this.bursts.forEach((burst) => {
      burst.points.removeFromParent();
      burst.points.geometry.dispose();
      (burst.points.material as THREE.Material).dispose();
    });
    this.bursts = [];
  }

  dispose() {
    this.clear();
    this.texture.dispose();
  }
}

// ------------------------------------------------------------------ activity

type Orbit = { rx: number; rz: number; tilt: THREE.Quaternion; speed: number };

/**
 * "Live activity": thin orbit rings around the specimen with signals riding
 * them, and faint links firing between neighbouring rings — a stylised
 * picture of the organ at work.
 */
export class ActivityNetwork {
  readonly group = new THREE.Group();
  private orbits: Orbit[] = [];
  private nodes: { orbit: number; phase: number }[] = [];
  private points: THREE.Points;
  private links: THREE.LineSegments;
  private rings: THREE.LineLoop[] = [];
  private texture = dotTexture();
  private time = 0;
  private scratch = new THREE.Vector3();

  constructor(orbitCount = 5, perOrbit = 6) {
    for (let o = 0; o < orbitCount; o += 1) {
      const rx = 2.0 + (o % 3) * 0.22;
      const orbit: Orbit = {
        rx,
        rz: rx * (0.42 + (o % 2) * 0.12),
        tilt: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.35 + o * 0.62, o * 1.25, 0.2 * o)),
        speed: (0.22 + o * 0.03) * (o % 2 ? 1 : -1),
      };
      this.orbits.push(orbit);
      const ring: number[] = [];
      for (let i = 0; i < 128; i += 1) {
        const a = (i / 128) * Math.PI * 2;
        this.scratch.set(Math.cos(a) * orbit.rx, 0, Math.sin(a) * orbit.rz).applyQuaternion(orbit.tilt);
        ring.push(this.scratch.x, this.scratch.y, this.scratch.z);
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(ring), 3));
      const loop = new THREE.LineLoop(
        geometry,
        new THREE.LineBasicMaterial({ color: 0x8d6bcc, transparent: true, opacity: 0.32, depthWrite: false, toneMapped: false }),
      );
      loop.frustumCulled = false;
      this.rings.push(loop);
      this.group.add(loop);
      for (let n = 0; n < perOrbit; n += 1) this.nodes.push({ orbit: o, phase: (n / perOrbit) * Math.PI * 2 + o * 0.4 });
    }
    const nodeGeometry = new THREE.BufferGeometry();
    nodeGeometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.nodes.length * 3), 3));
    this.points = new THREE.Points(
      nodeGeometry,
      new THREE.PointsMaterial({ color: 0x7d5cc4, size: 0.12, map: this.texture, transparent: true, depthWrite: false, toneMapped: false }),
    );
    const linkGeometry = new THREE.BufferGeometry();
    linkGeometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.nodes.length * 6), 3));
    this.links = new THREE.LineSegments(
      linkGeometry,
      new THREE.LineBasicMaterial({ color: 0xa48ae0, transparent: true, opacity: 0.22, depthWrite: false, toneMapped: false }),
    );
    this.points.frustumCulled = false;
    this.links.frustumCulled = false;
    this.group.add(this.links, this.points);
    this.group.visible = false;
    this.update(0);
  }

  update(delta: number) {
    this.time += delta;
    const nodes = this.points.geometry.getAttribute("position") as THREE.BufferAttribute;
    this.nodes.forEach((node, i) => {
      const orbit = this.orbits[node.orbit];
      const a = node.phase + this.time * orbit.speed;
      this.scratch.set(Math.cos(a) * orbit.rx, 0, Math.sin(a) * orbit.rz).applyQuaternion(orbit.tilt);
      nodes.setXYZ(i, this.scratch.x, this.scratch.y, this.scratch.z);
    });
    nodes.needsUpdate = true;
    // Each signal links to the nearest signal on the next ring, so the web
    // keeps re-forming as the rings turn.
    const links = this.links.geometry.getAttribute("position") as THREE.BufferAttribute;
    const count = this.nodes.length;
    for (let i = 0; i < count; i += 1) {
      const next = (this.nodes[i].orbit + 1) % this.orbits.length;
      let best = i;
      let bestDistance = Infinity;
      for (let j = 0; j < count; j += 1) {
        if (this.nodes[j].orbit !== next) continue;
        const dx = nodes.getX(i) - nodes.getX(j);
        const dy = nodes.getY(i) - nodes.getY(j);
        const dz = nodes.getZ(i) - nodes.getZ(j);
        const distance = dx * dx + dy * dy + dz * dz;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = j;
        }
      }
      links.setXYZ(i * 2, nodes.getX(i), nodes.getY(i), nodes.getZ(i));
      links.setXYZ(i * 2 + 1, nodes.getX(best), nodes.getY(best), nodes.getZ(best));
    }
    links.needsUpdate = true;
    (this.points.material as THREE.PointsMaterial).size = 0.11 + Math.sin(this.time * 3.2) * 0.02;
  }

  dispose() {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
    this.links.geometry.dispose();
    (this.links.material as THREE.Material).dispose();
    this.rings.forEach((ring) => {
      ring.geometry.dispose();
      (ring.material as THREE.Material).dispose();
    });
    this.texture.dispose();
  }
}
