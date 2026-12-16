import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import gsap from "gsap";
import type { Hotspot } from "../../i18n/merge";
import { AnatomyAssetManager, type LoadedOrgan } from "./loaders";
import { HotspotLayer } from "./hotspots";
import { buildDissection, type Dissection } from "./dissect";
import { ActivityNetwork, ParticleBursts, createCapUniforms, organIndexFromUrl, patchCapMaterial } from "./cutaway";
import { ATLAS_PARTS, atlasAnchor, atlasPartOf, buildAtlasExplosion, isAtlas, type AtlasPart } from "./atlas";

export type CutAxis = "front" | "top" | "side";
/** Half the fitted organ size: the slice travels from +R (intact) to -R. */
const CUT_RANGE = 1.9;

type ViewerCallbacks = {
  onLoading: (loading: boolean, progress: number) => void;
  onSelect: (hotspot: Hotspot | null) => void;
  /** Quiz mode: every dot press is reported, with no selection toggling. */
  onPick?: (hotspot: Hotspot) => void;
  /** Authoring mode: a point on the mesh surface, in pivot space. */
  onAuthorPoint?: (point: { x: number; y: number; z: number }) => void;
  /** Segmented models: which structures the loaded organ is made of. */
  onParts?: (parts: AtlasPart[]) => void;
  /** Segmented models: a structure was clicked (null when cleared). */
  onPart?: (part: AtlasPart | null) => void;
};

const DOT_PIXELS = 34;
const CAMERA_FOV = 34;
const DEPTH_PREPASS = "depth-prepass";
const PLINTH_Y = -2.5;
const PLINTH_TOP = PLINTH_Y + 0.17;
/** Slightly above eye level, so the plinth reads as a disc the organ sits on
 *  rather than an edge-on band across the background. */
const HOME_CAMERA = { x: 0, y: 1.05, z: 8.2 };
const HOME_TARGET = { x: 0, y: 0.02, z: 0 };

export class AnatomyViewer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 100);
  private controls: OrbitControls;
  private assets: AnatomyAssetManager;
  private hotspots = new HotspotLayer();
  private callbacks: ViewerCallbacks;
  private container: HTMLElement;
  private organ: LoadedOrgan | null = null;
  private plinth!: THREE.Mesh;
  private contactShadow!: THREE.Mesh;

  private frame = 0;
  private clock = new THREE.Clock();
  private resizeObserver: ResizeObserver;
  private intersectionObserver: IntersectionObserver;
  private clipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
  /** Writes depth only — used to resolve a fading organ to one surface. */
  private depthMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true, depthTest: true });
  private cutAxis: CutAxis | null = null;
  private cutDepth = 0.5;
  private cutDirection = new THREE.Vector3(0, 0, 1);
  private cutState = { position: CUT_RANGE };
  private cutTween: gsap.core.Tween | null = null;
  private lastBurst = 0;
  private capUniforms = createCapUniforms();
  private bursts = new ParticleBursts();
  private activity = new ActivityNetwork();
  private accent = new THREE.Color(0xee7c6a);
  private organIndex = 0;
  /** Off-screen twins whose only job is to keep the slice programs compiled. */
  private warmMaterials = new Map<string, THREE.Material[]>();
  private isolated = false;

  private width = 1;
  private height = 1;
  private isVisible = true;
  private isPageVisible = true;

  // Render-on-demand bookkeeping: the loop only draws when something moved.
  private dirty = true;
  private busyUntil = 0;
  private loadRequest = 0;

  private basePixelRatio: number;

  private autoRotateWanted = true;
  private interactionUntil = 0;
  private selectedId: string | null = null;
  private hoveredId: string | null = null;
  private hoverProbe: { x: number; y: number } | null = null;
  private pointerId: number | null = null;
  private pointerStart = { x: 0, y: 0 };
  private dragged = false;
  private calloutEl: HTMLElement | null = null;
  private fadeTween: gsap.core.Tween | null = null;
  private disposed = false;
  private quizMode = false;
  private authoring = false;
  private authorRaycaster = new THREE.Raycaster();
  private dissection: Dissection | null = null;
  private dissectState = { amount: 0 };
  private dissectTween: gsap.core.Tween | null = null;
  private labelsEl: HTMLElement | null = null;
  /** Loaded organ is made of real segmented structures. */
  private atlas = false;
  private partOpacity = new Map<AtlasPart, number>();
  private hiddenParts = new Set<AtlasPart>();
  private selectedPart: AtlasPart | null = null;
  private partRaycaster = new THREE.Raycaster();

  constructor(container: HTMLElement, callbacks: ViewerCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    const lowPower = window.matchMedia("(max-width: 780px)").matches || (navigator.hardwareConcurrency ?? 8) < 6;
    // Fixed, decided once. A dynamic controller used to live here and it was a
    // net negative: frame *intervals* are vsync-quantised, so a brief hitch read
    // as GPU load, dropped the buffer, and — because a vsync-locked 16.7ms never
    // met the step-up threshold — never recovered. The scene renders in ~2ms, so
    // there is nothing to adapt away from.
    this.basePixelRatio = Math.min(window.devicePixelRatio, lowPower ? 1.5 : 2);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !lowPower,
      alpha: true,
      powerPreference: "high-performance",
      stencil: false,
      depth: true,
    });
    this.renderer.setPixelRatio(this.basePixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    // Shadow mapping would render every organ twice per frame; a baked contact
    // shadow gives the same read for free.
    this.renderer.shadowMap.enabled = false;
    this.renderer.localClippingEnabled = true;
    // Localised by the React layer via setCanvasLabel once the dictionary is known.
    this.renderer.domElement.setAttribute("aria-label", "Interactive 3D anatomy model");
    this.renderer.domElement.tabIndex = 0;
    container.appendChild(this.renderer.domElement);

    this.camera.position.set(HOME_CAMERA.x, HOME_CAMERA.y, HOME_CAMERA.z);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.055;
    this.controls.enablePan = false;
    this.controls.minDistance = 4.8;
    this.controls.maxDistance = 12;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.65;
    this.controls.target.set(HOME_TARGET.x, HOME_TARGET.y, HOME_TARGET.z);

    this.assets = new AnatomyAssetManager(this.renderer);
    this.buildEnvironment();
    this.scene.add(this.bursts.group, this.activity.group);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.intersectionObserver = new IntersectionObserver(
      ([entry]) => {
        this.isVisible = entry.isIntersecting;
        if (this.isVisible) this.dirty = true;
      },
      { rootMargin: "120px" },
    );
    this.intersectionObserver.observe(container);

    document.addEventListener("visibilitychange", this.onVisibilityChange);
    this.controls.addEventListener("start", this.onControlStart);
    const canvas = this.renderer.domElement;
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointerleave", this.onPointerLeave);
    canvas.addEventListener("keydown", this.onKeyDown);

    this.resize();
    this.animate();
  }

  // ---------------------------------------------------------------- scene

  private buildEnvironment() {
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.42));
    this.scene.add(new THREE.HemisphereLight(0xfff8ee, 0x33252d, 0.72));

    const key = new THREE.DirectionalLight(0xfff3e7, 3.5);
    key.position.set(4.8, 6.5, 6.8);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xe6ecff, 1.12);
    fill.position.set(-4.5, 1.2, 5.2);
    this.scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffb7a5, 1.6);
    rim.position.set(-4, 3.5, -5.5);
    this.scene.add(rim);
    const warm = new THREE.PointLight(0xff8d70, 0.72, 11, 2);
    warm.position.set(-3, -1.4, 3.5);
    this.scene.add(warm);
    const glow = new THREE.PointLight(0xee7c6a, 0.5, 8, 2);
    glow.name = "organ-glow";
    glow.position.set(2.8, 0.4, 2.8);
    this.scene.add(glow);

    this.scene.environment = this.buildEnvironmentMap();

    this.plinth = new THREE.Mesh(
      new THREE.CylinderGeometry(2.3, 2.48, 0.34, 56),
      new THREE.MeshStandardMaterial({ color: 0xead7c1, roughness: 0.78, metalness: 0 }),
    );
    this.plinth.position.y = PLINTH_Y;
    this.scene.add(this.plinth);

    this.contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(4.2, 4.2),
      new THREE.MeshBasicMaterial({
        map: contactShadowTexture(),
        transparent: true,
        depthWrite: false,
        opacity: 0.62,
        toneMapped: false,
      }),
    );
    this.contactShadow.rotation.x = -Math.PI / 2;
    this.contactShadow.position.y = PLINTH_TOP + 0.005;
    this.contactShadow.renderOrder = 1;
    this.scene.add(this.contactShadow);

    const positions = new Float32Array(48 * 3);
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] = (Math.random() - 0.5) * 9;
      positions[i + 1] = (Math.random() - 0.5) * 6;
      positions[i + 2] = (Math.random() - 0.5) * 5 - 2;
    }
    const particleGeometry = new THREE.BufferGeometry();
    particleGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this.scene.add(
      new THREE.Points(
        particleGeometry,
        new THREE.PointsMaterial({ color: 0xe7a18e, size: 0.013, transparent: true, opacity: 0.16 }),
      ),
    );
  }

  /** A tiny warm-to-cool gradient probe: better material response than a bare
   *  light rig, and it costs one PMREM bake instead of per-frame work. */
  private buildEnvironmentMap() {
    const width = 16;
    const height = 32;
    const data = new Uint8Array(width * height * 4);
    const top = new THREE.Color(0xfff3e4);
    const bottom = new THREE.Color(0x6b4f45);
    const mixed = new THREE.Color();
    for (let y = 0; y < height; y += 1) {
      mixed.copy(bottom).lerp(top, Math.pow(1 - y / (height - 1), 0.7));
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        data[i] = mixed.r * 255;
        data[i + 1] = mixed.g * 255;
        data[i + 2] = mixed.b * 255;
        data[i + 3] = 255;
      }
    }
    const source = new THREE.DataTexture(data, width, height);
    source.mapping = THREE.EquirectangularReflectionMapping;
    source.colorSpace = THREE.SRGBColorSpace;
    source.needsUpdate = true;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const environment = pmrem.fromEquirectangular(source).texture;
    pmrem.dispose();
    source.dispose();
    return environment;
  }

  // ---------------------------------------------------------------- organs

  /** Prepares a model in the background (hidden) so opening it is instant. */
  warm(url: string) {
    if (!this.disposed) this.assets.warm(url);
  }

  prefetch(url: string) {
    this.assets.prefetch(url);
  }

  async setOrgan(modelUrl: string, hotspots: Hotspot[], accent: string) {
    const request = ++this.loadRequest;
    this.select(null);
    this.callbacks.onLoading(true, 0);

    const outgoing = this.organ;
    if (outgoing) {
      // Switching mid-fade would otherwise leave the tween running and the
      // depth proxies attached to a released organ.
      this.fadeTween?.kill();
      this.fadeTween = null;
      this.setDepthPrepass(outgoing, false);
      this.endDissection();
      this.hotspots.clear();
      this.busy(0.8);
      await gsap.to(outgoing.pivot.scale, {
        x: 0.72, y: 0.72, z: 0.72,
        duration: 0.34,
        ease: "power2.in",
        onUpdate: () => (this.dirty = true),
      });
      this.assets.release(outgoing);
      this.organ = null;
      this.dirty = true;
    }

    this.tween(this.camera.position, { z: 9.2, duration: 0.42, ease: "power2.inOut" });

    let organ: LoadedOrgan;
    try {
      organ = await this.assets.load(modelUrl, (progress) => {
        if (request === this.loadRequest) this.callbacks.onLoading(true, progress);
      });
    } catch (error) {
      if (request === this.loadRequest) this.callbacks.onLoading(false, 0);
      throw error;
    }
    if (request !== this.loadRequest || this.disposed) return;

    this.organ = organ;
    organ.pivot.scale.setScalar(1);
    organ.pivot.position.set(0, 0, 0);
    this.scene.add(organ.pivot);
    organ.pivot.updateWorldMatrix(true, true);

    // Segmented models: dots sit on the real structure they name, and every
    // structure starts fully shown.
    this.atlas = isAtlas(organ.meshes);
    this.partOpacity.clear();
    this.hiddenParts.clear();
    this.setSelectedPart(null);
    if (this.atlas) {
      hotspots = hotspots.map((hotspot) => {
        const anchor = atlasAnchor(organ, hotspot.id);
        return anchor ? { ...hotspot, position: [anchor.x, anchor.y, anchor.z] } : hotspot;
      });
    }
    this.callbacks.onParts?.(this.atlas ? this.atlasParts() : []);

    // Anchor the dots while the organ is still invisible, then play the intro.
    this.hotspots.attach(organ.pivot, hotspots, organ.meshes);
    this.hotspots.setPixelSize(DOT_PIXELS, this.height, CAMERA_FOV);
    this.organIndex = organIndexFromUrl(modelUrl);
    // Compile the slice shader in the background once the intro settles, so
    // opening the specimen later does not stall the page.
    window.setTimeout(() => {
      if (this.organ === organ && !this.disposed) this.warmCapShader(organ, modelUrl);
    }, 1400);
    this.capUniforms.uCapInv.value.copy(organ.pivot.matrixWorld).invert();
    this.accent.set(accent);
    if (this.cutAxis) {
      this.cutState.position = this.cutPosition(this.cutDepth);
      this.applyCutPlane();
      this.setClipping([this.clipPlane]);
    }
    this.syncSide();

    const glow = this.scene.getObjectByName("organ-glow") as THREE.PointLight | undefined;
    glow?.color.set(accent);

    organ.pivot.scale.setScalar(0.58);
    organ.pivot.position.z = -1.3;
    this.busy(1.4);
    this.fade(organ, 1, 0.72);
    // The organ is on screen from here on, so the load is over as far as the UI
    // is concerned — the intro animation should play in the open, not behind a
    // loading panel.
    this.callbacks.onLoading(false, 1);
    gsap.timeline({ onUpdate: () => (this.dirty = true) })
      .to(organ.pivot.scale, { x: 1, y: 1, z: 1, duration: 0.9, ease: "back.out(1.25)" }, 0)
      .to(organ.pivot.position, { z: 0, duration: 0.85, ease: "power3.out" }, 0)
      .to(this.camera.position, { z: 8.2, duration: 0.9, ease: "power2.out" }, 0.08);
  }

  private materials(organ: LoadedOrgan) {
    const list: THREE.Material[] = [];
    organ.meshes.forEach((mesh) => {
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      materials.forEach((material) => list.includes(material) || list.push(material));
    });
    return list;
  }

  /**
   * Fades an organ in. Depth writing stays ON throughout: these are solid,
   * closed meshes, and letting them blend in draw order instead of depth order
   * makes the far side and interior show through the front for the length of
   * the tween. A depth prepass keeps the result identical to the opaque pass —
   * only the nearest surface is ever shaded.
   */
  private fade(organ: LoadedOrgan, to: number, duration: number) {
    const materials = this.materials(organ);
    const state = { value: to >= 1 ? 0 : 1 };
    materials.forEach((material) => {
      material.transparent = true;
      material.opacity = state.value;
      material.depthWrite = true;
    });
    this.setDepthPrepass(organ, true);
    this.busy(duration + 0.1);
    this.fadeTween = gsap.to(state, {
      value: to,
      duration,
      ease: "power2.out",
      onUpdate: () => {
        materials.forEach((material) => (material.opacity = state.value));
        this.dirty = true;
      },
      onComplete: () => {
        if (to >= 1) {
          materials.forEach((material) => {
            material.transparent = false;
            material.opacity = 1;
            material.depthWrite = true;
          });
        }
        this.setDepthPrepass(organ, false);
        this.fadeTween = null;
        if (to >= 1) this.applyOpacity();
        this.dirty = true;
      },
    });
  }

  /**
   * Lays down depth for the organ before it is shaded, so a partly transparent
   * mesh still resolves to a single nearest surface per pixel. The proxy is
   * parented to the mesh it mirrors, so it inherits the intro animation for
   * free. Opaque, therefore drawn before anything transparent. Alive only while
   * an organ fades; it costs one depth-only pass over ~120k triangles.
   */
  private setDepthPrepass(organ: LoadedOrgan, enabled: boolean) {
    organ.meshes.forEach((mesh) => {
      const existing = mesh.children.find((child) => child.name === DEPTH_PREPASS);
      if (!enabled) {
        existing?.removeFromParent();
        return;
      }
      if (existing) return;
      const proxy = new THREE.Mesh(mesh.geometry, this.depthMaterial);
      proxy.name = DEPTH_PREPASS;
      proxy.frustumCulled = mesh.frustumCulled;
      mesh.add(proxy);
    });
  }

  // ---------------------------------------------------------------- loop

  private animate = () => {
    this.frame = requestAnimationFrame(this.animate);
    if (!this.isVisible || !this.isPageVisible) return;

    const delta = Math.min(this.clock.getDelta(), 0.05);
    const now = performance.now();

    this.applyAutoRotate(now);
    if (this.controls.update(delta)) this.dirty = true;
    if (this.bursts.active) {
      this.bursts.update(delta);
      this.dirty = true;
    }
    if (this.activity.group.visible) {
      this.activity.update(delta);
      this.dirty = true;
    }
    if (this.assets.hasAnimation) {
      this.assets.update(delta);
      this.dirty = true;
    }
    if (this.hoverProbe) this.resolveHover();
    if (!this.dirty && now >= this.busyUntil) return;

    if (!this.hotspots.update(this.camera, delta, this.selectedId, this.hoveredId)) this.dirty = true;
    else this.dirty = false;
    if (now < this.busyUntil) this.dirty = true;

    this.positionCallout();
    // Keyboard turns and reset rotate the pivot; keep the slice in its space.
    if (this.organ) this.capUniforms.uCapInv.value.copy(this.organ.pivot.matrixWorld).invert();
    this.renderer.render(this.scene, this.camera);
  };

  private busy(seconds: number) {
    this.busyUntil = Math.max(this.busyUntil, performance.now() + seconds * 1000);
    this.dirty = true;
  }

  private tween(target: object, vars: gsap.TweenVars) {
    this.busy((vars.duration as number) ?? 0.5);
    return gsap.to(target, { ...vars, onUpdate: () => (this.dirty = true) });
  }

  private applyAutoRotate(now: number) {
    this.controls.autoRotate = this.autoRotateWanted && !this.selectedId && now >= this.interactionUntil;
  }

  private onVisibilityChange = () => {
    this.isPageVisible = !document.hidden;
    if (this.isPageVisible) {
      this.clock.start();
      this.dirty = true;
    }
  };

  private resize() {
    this.width = Math.max(this.container.clientWidth, 1);
    this.height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.width, this.height, false);
    this.hotspots.setPixelSize(DOT_PIXELS, this.height, CAMERA_FOV);
    this.dirty = true;
  }

  // ---------------------------------------------------------------- input

  private onControlStart = () => {
    this.interactionUntil = performance.now() + 3000;
    this.dirty = true;
  };

  private onPointerDown = (event: PointerEvent) => {
    this.pointerId = event.pointerId;
    this.pointerStart = { x: event.clientX, y: event.clientY };
    this.dragged = false;
  };

  private onPointerMove = (event: PointerEvent) => {
    if (this.pointerId !== null) {
      if (Math.hypot(event.clientX - this.pointerStart.x, event.clientY - this.pointerStart.y) > 5) this.dragged = true;
      return;
    }
    this.hoverProbe = { x: event.offsetX, y: event.offsetY };
    this.dirty = true;
  };

  private onPointerUp = (event: PointerEvent) => {
    const wasDragging = this.dragged;
    this.pointerId = null;
    this.dragged = false;
    if (wasDragging) return;

    // Authoring takes precedence: it wants a point on the mesh, not a marker.
    if (this.authoring) {
      this.captureAuthorPoint(event.offsetX, event.offsetY);
      return;
    }

    const marker = this.hotspots.pick(event.offsetX, event.offsetY, this.camera, this.width, this.height);
    if (this.quizMode) {
      // Every press counts as an answer, so no toggling and no sticky selection.
      if (marker) this.callbacks.onPick?.(marker.hotspot);
      return;
    }
    if (!marker && this.atlas) {
      // No dot hit: name the structure under the pointer. Ghosted layers are
      // clicked through, so a faded cortex never blocks what is inside it.
      const part = this.pickPart(event.offsetX, event.offsetY);
      this.select(null);
      this.setSelectedPart(part && part !== this.selectedPart ? part : null);
      return;
    }
    this.setSelectedPart(null);
    this.select(marker && marker.hotspot.id !== this.selectedId ? marker.hotspot.id : null);
  };

  private pickPart(px: number, py: number): AtlasPart | null {
    if (!this.organ) return null;
    const ndc = new THREE.Vector2((px / this.width) * 2 - 1, -(py / this.height) * 2 + 1);
    this.partRaycaster.setFromCamera(ndc, this.camera);
    const targets = this.organ.meshes.filter((mesh) => {
      const part = atlasPartOf(mesh);
      return mesh.visible && part && this.effectiveOpacity(part) >= 0.35;
    });
    const hits = this.partRaycaster.intersectObjects(targets, false);
    // Respect the slice: skip hits on the side the blade removed.
    const hit = hits.find((item) => !this.cutAxis || this.clipPlane.distanceToPoint(item.point) >= 0);
    return hit ? atlasPartOf(hit.object) : null;
  }

  private setSelectedPart(part: AtlasPart | null) {
    if (this.selectedPart === part) return;
    const previous = this.selectedPart;
    this.selectedPart = part;
    this.organ?.meshes.forEach((mesh) => {
      const meshPart = atlasPartOf(mesh);
      if (meshPart !== previous && meshPart !== part) return;
      const material = mesh.material as THREE.MeshStandardMaterial;
      material.emissive.set(meshPart === part ? 0x5a2a18 : 0x000000);
      material.emissiveIntensity = meshPart === part ? 0.55 : 0;
    });
    this.callbacks.onPart?.(part);
    this.dirty = true;
  }

  clearPart() {
    this.setSelectedPart(null);
  }

  /**
   * Raycasts the actual mesh and reports the hit in pivot space — the same
   * coordinate system `anatomy-data.ts` authors hotspots in. Only ever runs on
   * a deliberate click in authoring mode, so its cost never touches the
   * interactive path.
   */
  private captureAuthorPoint(px: number, py: number) {
    if (!this.organ) return;
    const ndc = new THREE.Vector2((px / this.width) * 2 - 1, -(py / this.height) * 2 + 1);
    this.authorRaycaster.setFromCamera(ndc, this.camera);
    const hit = this.authorRaycaster.intersectObjects(this.organ.meshes, false)[0];
    if (!hit) return;
    const local = this.organ.pivot.worldToLocal(hit.point.clone());
    this.callbacks.onAuthorPoint?.({
      x: +local.x.toFixed(2),
      y: +local.y.toFixed(2),
      z: +local.z.toFixed(2),
    });
  }

  /** Where a dot currently sits, as a 0–1 fraction of the viewport height.
   *  Lets the UI place feedback away from the structure it is pointing at. */
  hotspotScreenY(id: string): number | null {
    const point = this.hotspots.screenPosition(id, this.camera, this.width, this.height);
    return point ? point.y / this.height : null;
  }

  setQuizMode(enabled: boolean) {
    this.quizMode = enabled;
    this.select(null);
    this.hotspots.clearFlash();
    this.dirty = true;
  }

  setAuthoring(enabled: boolean) {
    this.authoring = enabled;
    this.renderer.domElement.style.cursor = enabled ? "crosshair" : "";
    this.dirty = true;
  }

  /** Green/red ring on a dot after a quiz answer. */
  flash(id: string, correct: boolean) {
    this.hotspots.flash(id, correct);
    this.busy(1.1);
  }

  private onPointerLeave = () => {
    this.pointerId = null;
    this.hoverProbe = null;
    if (this.hoveredId) {
      this.hoveredId = null;
      this.dirty = true;
    }
  };

  private resolveHover() {
    const probe = this.hoverProbe;
    this.hoverProbe = null;
    if (!probe) return;
    const marker = this.hotspots.pick(probe.x, probe.y, this.camera, this.width, this.height);
    const id = marker?.hotspot.id ?? null;
    if (id === this.hoveredId) return;
    this.hoveredId = id;
    this.renderer.domElement.style.cursor = id ? "pointer" : "";
    this.dirty = true;
  }

  private select(id: string | null) {
    if (this.selectedId === id) return;
    this.selectedId = id;
    this.busy(0.4);
    const marker = this.hotspots.list.find((item) => item.hotspot.id === id);
    this.callbacks.onSelect(marker?.hotspot ?? null);
  }

  clearSelection() {
    this.select(null);
  }

  /** The callout is positioned imperatively so tracking a spinning model never
   *  triggers a React render. */
  attachCallout(element: HTMLElement | null) {
    this.calloutEl = element;
    this.positionCallout();
    this.dirty = true;
  }

  /** Container of `[data-hotspot]` tags that follow every dot (labels mode). */
  attachLabels(element: HTMLElement | null) {
    this.labelsEl = element;
    this.dirty = true;
  }

  private positionLabels() {
    if (!this.labelsEl) return;
    this.labelsEl.querySelectorAll<HTMLElement>("[data-hotspot]").forEach((tag) => {
      const point = this.hotspots.screenPosition(tag.dataset.hotspot!, this.camera, this.width, this.height);
      if (!point) {
        tag.style.opacity = "0";
        return;
      }
      tag.style.transform = `translate3d(${Math.round(point.x)}px, ${Math.round(point.y)}px, 0)`;
      tag.style.opacity = String(Math.max(0, Math.min(1, point.opacity * 1.2)));
      tag.dataset.side = point.x > this.width * 0.5 ? "right" : "left";
    });
  }

  private positionCallout() {
    this.positionLabels();
    if (!this.calloutEl || !this.selectedId) return;
    const point = this.hotspots.screenPosition(this.selectedId, this.camera, this.width, this.height);
    if (!point) return;
    this.calloutEl.style.transform = `translate3d(${Math.round(point.x)}px, ${Math.round(point.y)}px, 0)`;
    this.calloutEl.dataset.side = point.x > this.width * 0.6 ? "left" : "right";
    this.calloutEl.dataset.behind = point.opacity < 0.3 ? "true" : "false";
  }

  private onKeyDown = (event: KeyboardEvent) => {
    const pivot = this.organ?.pivot;
    if (event.key === "ArrowLeft" && pivot) pivot.rotation.y -= 0.08;
    if (event.key === "ArrowRight" && pivot) pivot.rotation.y += 0.08;
    if (event.key === "+") this.camera.position.z = Math.max(4.8, this.camera.position.z - 0.35);
    if (event.key === "-") this.camera.position.z = Math.min(12, this.camera.position.z + 0.35);
    if (event.key === "Escape") this.select(null);
    this.dirty = true;
  };

  // ---------------------------------------------------------------- tools

  setCanvasLabel(label: string) {
    this.renderer.domElement.setAttribute("aria-label", label);
  }

  setAutoRotate(enabled: boolean) {
    this.autoRotateWanted = enabled;
    if (enabled) this.interactionUntil = 0;
    this.dirty = true;
  }

  reset() {
    this.select(null);
    this.tween(this.camera.position, { ...HOME_CAMERA, duration: 0.8, ease: "power3.out" });
    this.tween(this.controls.target, { ...HOME_TARGET, duration: 0.8, ease: "power3.out" });
    if (this.organ) this.tween(this.organ.pivot.rotation, { x: 0.05, y: -0.28, z: 0, duration: 0.8, ease: "power3.out" });
  }

  zoom(direction: 1 | -1) {
    this.tween(this.camera.position, {
      z: THREE.MathUtils.clamp(this.camera.position.z + direction * 1.2, 4.8, 12),
      duration: 0.5,
      ease: "power2.out",
    });
  }

  toggleIsolate() {
    this.isolated = !this.isolated;
    const plinth = this.plinth.material as THREE.MeshStandardMaterial;
    plinth.transparent = true;
    this.tween(plinth, { opacity: this.isolated ? 0.15 : 1, duration: 0.45 });
    this.tween(this.contactShadow.material, { opacity: this.isolated ? 0.08 : 0.55, duration: 0.45 });
    return this.isolated;
  }

  /** The old toolbar toggle: a half-depth side cut. */
  toggleCrossSection() {
    this.setCut(this.cutAxis ? null : "side", 0.5);
    return Boolean(this.cutAxis);
  }

  private cutPosition(depth: number) {
    return CUT_RANGE * (1 - 2 * THREE.MathUtils.clamp(depth, 0, 0.95));
  }

  /**
   * Slices the specimen open. `depth` 0–1 is how much is cut away from the
   * chosen side; the opening is painted as tissue by the cap shader, and
   * whatever the blade removes bursts off as particles.
   */
  setCut(axis: CutAxis | null, depth = 0.5) {
    const organ = this.organ;
    const wasAxis = this.cutAxis;
    this.cutAxis = axis;
    this.cutDepth = depth;
    if (!axis) {
      this.cutTween?.kill();
      this.cutTween = gsap.to(this.cutState, {
        position: CUT_RANGE,
        duration: 0.5,
        ease: "power2.inOut",
        onUpdate: () => this.applyCutPlane(),
        onComplete: () => {
          this.cutTween = null;
          if (this.cutAxis) return;
          this.capUniforms.uPlaneOn.value = 0;
          this.setClipping(null);
          this.syncSide();
        },
      });
      this.busy(0.6);
      return;
    }
    if (axis !== wasAxis) {
      if (axis === "front") {
        // Open the side the learner is looking at.
        this.cutDirection.copy(this.camera.position).sub(this.controls.target).normalize();
      } else {
        // Atlas models face the camera side-on (front to the left), so their
        // left-right axis — the sagittal normal — is Z, not X.
        const sideAxis = this.atlas ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
        if (axis === "top") this.cutDirection.set(0, 1, 0);
        else this.cutDirection.copy(sideAxis);
        // Swing round so the learner looks into the cut face, not along it.
        const distance = this.camera.position.distanceTo(this.controls.target);
        const view = axis === "top"
          ? new THREE.Vector3(0.18, 0.9, 0.4).normalize()
          : this.atlas
            ? new THREE.Vector3(-0.25, 0.2, 0.95).normalize()
            : new THREE.Vector3(0.85, 0.22, 0.48).normalize();
        this.tween(this.camera.position, {
          x: view.x * distance, y: view.y * distance, z: view.z * distance,
          duration: 0.9, ease: "power3.inOut",
        });
        this.interactionUntil = performance.now() + 4000;
      }
      this.cutState.position = CUT_RANGE;
    }
    this.capUniforms.uPlaneOn.value = 1;
    this.setClipping([this.clipPlane]);
    this.syncSide();

    const from = this.cutState.position;
    const to = this.cutPosition(depth);
    if (organ && to < from - 0.05 && performance.now() - this.lastBurst > 120) {
      this.lastBurst = performance.now();
      const direction = this.cutDirection.clone();
      this.bursts.emit(
        organ.meshes,
        direction,
        (point) => {
          const along = point.dot(direction);
          return along > to && along <= from + 0.02;
        },
        this.accent,
      );
    }
    this.cutTween?.kill();
    this.busy(0.8);
    this.cutTween = gsap.to(this.cutState, {
      position: to,
      duration: 0.6,
      ease: "power2.out",
      onUpdate: () => this.applyCutPlane(),
      onComplete: () => (this.cutTween = null),
    });
  }

  private applyCutPlane() {
    // Keeps points with dot(-d, p) + c >= 0, i.e. everything below the blade.
    this.clipPlane.normal.copy(this.cutDirection).negate();
    this.clipPlane.constant = this.cutState.position;
    this.capUniforms.uPlane.value.set(this.clipPlane.normal.x, this.clipPlane.normal.y, this.clipPlane.normal.z, this.clipPlane.constant);
    this.dirty = true;
  }

  private setClipping(planes: THREE.Plane[] | null) {
    this.hotspots.setClip(planes ? this.clipPlane : null);
    if (!this.organ) return;
    [...this.materials(this.organ), this.depthMaterial].forEach((material) => {
      if (material.clippingPlanes === planes) return;
      material.clippingPlanes = planes;
      material.needsUpdate = true;
    });
    this.dirty = true;
  }

  private warmCapShader(organ: LoadedOrgan, url: string) {
    if (this.warmMaterials.has(url)) return;
    const index = organIndexFromUrl(url);
    const twins: THREE.Material[] = [];
    const group = new THREE.Group();
    organ.meshes.forEach((mesh) => {
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      list.forEach((material) => {
        // Same program key as the live material will have when sliced:
        // patched, double sided, one clipping plane.
        const twin = material.clone();
        patchCapMaterial(twin, this.capUniforms, index);
        twin.side = THREE.DoubleSide;
        twin.clippingPlanes = [this.clipPlane];
        twins.push(twin);
        const proxy = new THREE.Mesh(mesh.geometry, twin);
        proxy.matrixAutoUpdate = false;
        group.add(proxy);
      });
    });
    this.warmMaterials.set(url, twins);
    // compileAsync uses KHR_parallel_shader_compile where available.
    void this.renderer.compileAsync(group, this.camera, this.scene).catch(() => {});
  }

  /** Back faces are only worth drawing while the specimen is open. */
  private syncSide() {
    if (!this.organ) return;
    const side = this.cutAxis || this.dissection ? THREE.DoubleSide : THREE.FrontSide;
    this.materials(this.organ).forEach((material) => {
      // The slice shader is compiled on first opening, not on every load.
      if (side === THREE.DoubleSide) patchCapMaterial(material, this.capUniforms, this.organIndex);
      if (material.side === side) return;
      material.side = side;
      material.needsUpdate = true;
    });
    this.dirty = true;
  }

  private opacity = 1;

  /** Ghosts the specimen so a slice or the far side shows through it. */
  setOpacity(value: number) {
    this.opacity = THREE.MathUtils.clamp(value, 0.08, 1);
    if (!this.fadeTween) this.applyOpacity();
  }

  private effectiveOpacity(part: AtlasPart) {
    return this.opacity * (this.partOpacity.get(part) ?? 1);
  }

  private applyOpacity() {
    const organ = this.organ;
    if (!organ) return;
    if (this.atlas) {
      this.applyAtlasOpacity(organ);
      return;
    }
    const ghost = this.opacity < 0.999;
    this.materials(organ).forEach((material) => {
      material.transparent = ghost;
      material.opacity = this.opacity;
      material.depthWrite = true;
      material.needsUpdate = true;
    });
    // Same trick as the intro fade: resolve each pixel to its nearest surface.
    this.setDepthPrepass(organ, ghost);
    this.dirty = true;
  }

  /**
   * Per-structure fading. No depth prepass here: the point of ghosting the
   * cortex is to see the real structures behind it, so faded parts simply
   * stop writing depth and blend over the opaque ones.
   */
  private applyAtlasOpacity(organ: LoadedOrgan) {
    this.setDepthPrepass(organ, false);
    organ.meshes.forEach((mesh) => {
      const part = atlasPartOf(mesh);
      if (!part) return;
      mesh.visible = !this.hiddenParts.has(part);
      const value = this.effectiveOpacity(part);
      const material = mesh.material as THREE.Material;
      const ghost = value < 0.999;
      if (material.transparent !== ghost) material.needsUpdate = true;
      material.transparent = ghost;
      material.opacity = value;
      material.depthWrite = !ghost;
      // Ghosted shells draw after everything solid inside them.
      mesh.renderOrder = ghost ? 2 : 0;
    });
    this.dirty = true;
  }

  atlasParts(): AtlasPart[] {
    if (!this.organ || !this.atlas) return [];
    const present = new Set(this.organ.meshes.map((mesh) => atlasPartOf(mesh)));
    return ATLAS_PARTS.filter((part) => present.has(part));
  }

  setPartOpacity(part: AtlasPart, value: number) {
    this.partOpacity.set(part, THREE.MathUtils.clamp(value, 0, 1));
    if (!this.fadeTween) this.applyOpacity();
  }

  setPartVisible(part: AtlasPart, visible: boolean) {
    if (visible) this.hiddenParts.delete(part);
    else this.hiddenParts.add(part);
    if (!visible && this.selectedPart === part) this.setSelectedPart(null);
    if (!this.fadeTween) this.applyOpacity();
  }

  resetParts() {
    this.partOpacity.clear();
    this.hiddenParts.clear();
    if (!this.fadeTween) this.applyOpacity();
  }

  setActivity(enabled: boolean) {
    this.activity.group.visible = enabled;
    this.dirty = true;
  }

  toggleLayers() {
    if (!this.organ) return false;
    let enabled = false;
    this.materials(this.organ).forEach((material) => {
      if (material instanceof THREE.MeshStandardMaterial) {
        material.wireframe = !material.wireframe;
        enabled = material.wireframe;
      }
    });
    this.dirty = true;
    return enabled;
  }

  /**
   * Pulls the specimen apart into its named structures. `amount` is 0–1;
   * returning to 0 restores the intact mesh.
   */
  setDissection(amount: number) {
    const organ = this.organ;
    if (!organ) return;
    const target = THREE.MathUtils.clamp(amount, 0, 1);
    if (target > 0 && !this.dissection) {
      if (this.atlas) {
        // Real structures: move them apart, nothing needs cutting.
        this.dissection = buildAtlasExplosion(organ, this.hotspots.list.map((marker) => marker.hotspot.id));
      } else {
        this.dissection = buildDissection(
          organ,
          this.hotspots.list.map((marker) => ({ id: marker.hotspot.id, point: marker.home })),
        );
        organ.meshes.forEach((mesh) => (mesh.visible = false));
      }
      organ.pivot.add(this.dissection.group);
      // Opened pieces expose their inside; the cap shader paints it as tissue.
      this.syncSide();
    }
    if (!this.dissection) return;
    this.dissectTween?.kill();
    this.busy(0.8);
    // Step back as the pieces spread so they stay in frame.
    this.tween(this.camera.position, {
      z: THREE.MathUtils.clamp(HOME_CAMERA.z + target * 2.2, 4.8, 12),
      duration: 0.7,
      ease: "power2.inOut",
    });
    this.dissectTween = gsap.to(this.dissectState, {
      amount: target,
      duration: 0.7,
      ease: "power2.inOut",
      onUpdate: () => {
        if (!this.dissection) return;
        this.hotspots.setOffsets(this.dissection.apply(this.dissectState.amount));
        this.dirty = true;
      },
      onComplete: () => {
        this.dissectTween = null;
        if (target === 0) this.endDissection();
      },
    });
  }

  private endDissection() {
    this.dissectTween?.kill();
    this.dissectTween = null;
    this.dissectState.amount = 0;
    if (!this.dissection) return;
    this.dissection.dispose();
    this.dissection = null;
    this.hotspots.setOffsets(null);
    if (this.organ) {
      this.organ.meshes.forEach((mesh) => {
        const part = atlasPartOf(mesh);
        mesh.visible = !(this.atlas && part && this.hiddenParts.has(part));
      });
      this.syncSide();
    }
    this.dirty = true;
  }

  dispose() {
    this.disposed = true;
    this.endDissection();
    this.cutTween?.kill();
    this.bursts.dispose();
    this.warmMaterials.forEach((list) => list.forEach((material) => material.dispose()));
    this.activity.dispose();
    this.loadRequest += 1;
    cancelAnimationFrame(this.frame);
    gsap.killTweensOf(this.camera.position);
    this.controls.removeEventListener("start", this.onControlStart);
    this.controls.dispose();
    this.resizeObserver.disconnect();
    this.intersectionObserver.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibilityChange);

    const canvas = this.renderer.domElement;
    canvas.removeEventListener("pointerdown", this.onPointerDown);
    canvas.removeEventListener("pointermove", this.onPointerMove);
    canvas.removeEventListener("pointerup", this.onPointerUp);
    canvas.removeEventListener("pointerleave", this.onPointerLeave);
    canvas.removeEventListener("keydown", this.onKeyDown);

    this.hotspots.dispose();
    this.depthMaterial.dispose();
    this.assets.dispose();
    this.scene.environment?.dispose();
    (this.contactShadow.material as THREE.MeshBasicMaterial).map?.dispose();
    this.renderer.dispose();
    canvas.remove();
  }
}

function contactShadowTexture() {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createRadialGradient(size / 2, size / 2, size * 0.04, size / 2, size / 2, size * 0.5);
  gradient.addColorStop(0, "rgba(94, 62, 42, 0.62)");
  gradient.addColorStop(0.45, "rgba(94, 62, 42, 0.26)");
  gradient.addColorStop(1, "rgba(94, 62, 42, 0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
