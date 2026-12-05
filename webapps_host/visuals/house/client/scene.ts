import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import glbUrl from './assets/house.glb?url';
import { FLOOR_Y, MODEL_ROOMS, STATE_TINT } from './model';
import type { ModelLayer } from './model';

export type SceneView = 'start' | ModelLayer;
export type SceneState = 'ready' | 'unsupported' | 'lost';
export type Pick = { kind: 'floor'; floor: ModelLayer } | { kind: 'room'; room: string };
export interface HouseSceneCallbacks {
  onState: (state: SceneState) => void;
  /** Screen positions (CSS px inside the host) of every anchor, after each camera change. */
  onProject: (points: Record<string, { x: number; y: number }>) => void;
  onPick: (pick: Pick) => void;
  onHover: (over: boolean) => void;
}

type Layer = 'eg' | 'dg' | 'roof' | 'context';
const VISIBLE: Record<SceneView, Record<Layer, boolean>> = {
  start: { eg: true, dg: true, roof: true, context: true },
  eg: { eg: true, dg: false, roof: false, context: true },
  dg: { eg: false, dg: true, roof: false, context: true },
};
// Looking from the south-east: the model's -x is east and -z is south.
const DIRECTION = new THREE.Vector3(-0.62, 0.56, -0.78).normalize();
const FRAMES: Record<SceneView, THREE.Box3> = {
  start: new THREE.Box3(new THREE.Vector3(-7.5, -0.1, -7.3), new THREE.Vector3(7.5, 7.5, 5.3)),
  eg: new THREE.Box3(new THREE.Vector3(-7.7, 0, -8.3), new THREE.Vector3(7.7, 1.3, 5.5)),
  dg: new THREE.Box3(new THREE.Vector3(-7.7, 2.9, -5.5), new THREE.Vector3(7.7, 4.2, 5.5)),
};
const GHOST_OPACITY = 0.14;
// The model's room floors are all white; soft alternating tones keep neighbouring rooms apart.
const FLOOR_COLORS = ['#e3ead3', '#ede4cf', '#d9e8e0', '#eadfd8', '#dfe4ee', '#ece8d0'];
const TWEEN_MS = 520;

interface Framing { center: THREE.Vector3; height: number }
const ease = (t: number): number => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

/** The architect's house model, merged per layer and material, in the look of the other 3D visuals: soft light,
 * a blob shadow, demand rendering. Floor views cut the walls with a clipping plane instead of editing the model. */
export class HouseScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly world = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-8, 8, 5, -5, 0.1, 120);
  private readonly layers: Record<Layer, THREE.Mesh[]> = { eg: [], dg: [], roof: [], context: [] };
  private readonly rooms = new Map<string, { mesh: THREE.Mesh; base: THREE.Color; floor: ModelLayer; room: string | null }>();
  private readonly anchors = new Map<string, THREE.Vector3>();
  private readonly size = new THREE.Vector2();
  private readonly observer: ResizeObserver;
  private readonly intersection: IntersectionObserver | null;
  private readonly raycaster = new THREE.Raycaster();
  private readonly clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly scratch = new THREE.Vector3();
  private view: SceneView = 'start';
  private from: Framing = { center: new THREE.Vector3(), height: 10 };
  private to: Framing = { center: new THREE.Vector3(), height: 10 };
  private current: Framing = { center: new THREE.Vector3(), height: 10 };
  private tweenStart = 0;
  private tweening = false;
  private ghost = false;
  private hover: 'eg' | 'dg' | null = null;
  private down: { x: number; y: number; at: number } | null = null;
  private frame = 0;
  private dirty = true;
  private visible = true;
  private inViewport = true;
  private contextLost = false;
  private destroyed = false;

  static async create(host: HTMLElement, callbacks: HouseSceneCallbacks): Promise<HouseScene> {
    const gltf = await new GLTFLoader().loadAsync(glbUrl);
    return new HouseScene(host, callbacks, gltf.scene);
  }

  private constructor(private readonly host: HTMLElement, private readonly callbacks: HouseSceneCallbacks, model: THREE.Object3D) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    this.renderer.domElement.className = 'scene-canvas';
    this.host.prepend(this.renderer.domElement);
    this.world.add(new THREE.HemisphereLight('#fffcf0', '#b7c3b0', 1.7));
    const sun = new THREE.DirectionalLight('#fff8e5', 2.1);
    sun.position.set(-8, 16, -10);
    this.world.add(sun);
    const fill = new THREE.DirectionalLight('#dcecf1', 0.9);
    fill.position.set(10, 6, 8);
    this.world.add(fill);
    this.addShadow();
    this.build(model);
    this.right.crossVectors(DIRECTION.clone().negate(), new THREE.Vector3(0, 1, 0)).normalize();
    this.up.crossVectors(this.right, DIRECTION.clone().negate()).normalize();

    this.observer = new ResizeObserver(this.resize);
    this.observer.observe(host);
    this.intersection = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver((entries) => {
      this.inViewport = entries.some((entry) => entry.isIntersecting);
      this.wake();
    }, { threshold: 0 }) : null;
    this.intersection?.observe(host);
    document.addEventListener('visibilitychange', this.visibilityChange);
    const canvas = this.renderer.domElement;
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    canvas.addEventListener('pointerdown', this.pointerDown);
    canvas.addEventListener('pointerup', this.pointerUp);
    canvas.addEventListener('pointermove', this.pointerMove);
    canvas.addEventListener('pointerleave', this.pointerLeave);
    this.visible = !document.hidden;
    this.resize();
    this.snapTo(this.frameFor('start'));
    callbacks.onState('ready');
  }

  /** Soft rectangular shadow under the house, drawn once into a small texture. */
  private addShadow(): void {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const context = canvas.getContext('2d');
    if (context) {
      const gradient = context.createRadialGradient(64, 64, 18, 64, 64, 62);
      gradient.addColorStop(0, 'rgba(60,78,66,0.34)');
      gradient.addColorStop(1, 'rgba(60,78,66,0)');
      context.fillStyle = gradient;
      context.fillRect(0, 0, 128, 128);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(26, 25), new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }));
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(0, -0.12, -1.2);
    plane.renderOrder = -1;
    this.world.add(plane);
  }

  private build(model: THREE.Object3D): void {
    model.updateMatrixWorld(true);
    const groups = new Map<string, { layer: Layer; material: THREE.Material; geometries: THREE.BufferGeometry[] }>();
    model.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      let top: THREE.Object3D = object;
      while (top.parent && top.parent.parent && top.parent.parent.parent) top = top.parent;
      const geometry = this.bake(object);
      const center = new THREE.Box3().setFromBufferAttribute(geometry.getAttribute('position') as THREE.BufferAttribute).getCenter(new THREE.Vector3());
      if (object.name.startsWith('Room_')) {
        const roomId = String(object.userData.roomId ?? '');
        const entry = MODEL_ROOMS[roomId];
        if (!entry) return;
        const material = (object.material as THREE.MeshStandardMaterial).clone();
        material.side = THREE.DoubleSide;
        material.color.set(FLOOR_COLORS[this.rooms.size % FLOOR_COLORS.length]!);
        const mesh = new THREE.Mesh(geometry, material);
        this.world.add(mesh);
        this.layers[entry.floor].push(mesh);
        this.rooms.set(roomId, { mesh, base: material.color.clone(), floor: entry.floor, room: entry.room });
        this.anchors.set(entry.room ?? `neutral:${roomId}`, new THREE.Vector3(center.x, FLOOR_Y[entry.floor].base + 0.9, center.z));
        return;
      }
      const group = top.name;
      const layer: Layer = group === 'Context' ? 'context'
        : group === 'Roof' ? 'roof'
        : object.name === 'Floor_Slab_DG' ? 'dg'
        : object.name.startsWith('Entry_Canopy') ? 'eg'
        : ['Foundation', 'EG_Shell', 'EG_Rooms', 'Wintergarden'].includes(group) ? 'eg'
        : group === 'DG_Shell' || group === 'DG_Rooms' ? 'dg'
        : center.y < 2.95 ? 'eg' : center.y < 4.4 ? 'dg' : 'roof';
      const source = object.material as THREE.Material;
      const key = `${layer}|${source.name}`;
      let entry = groups.get(key);
      if (!entry) { entry = { layer, material: source.clone(), geometries: [] }; groups.set(key, entry); }
      entry.geometries.push(geometry);
    });
    for (const { layer, material, geometry } of [...groups.values()].map((entry) => ({ ...entry, geometry: mergeGeometries(entry.geometries, false) }))) {
      if (!geometry) continue;
      // Both sides, so a wall cut open by the clipping plane still looks solid.
      material.side = THREE.DoubleSide;
      material.userData.baseOpacity = material.opacity;
      material.userData.baseTransparent = material.transparent;
      const mesh = new THREE.Mesh(geometry, material);
      this.world.add(mesh);
      this.layers[layer].push(mesh);
    }
    this.anchors.set('hotspot:eg', new THREE.Vector3(-7.4, 1.3, -1.8));
    this.anchors.set('hotspot:dg', new THREE.Vector3(-7.4, 4.3, 0.2));
  }

  /** World-space copy with only position and normal, non-indexed, so every piece can be merged. */
  private bake(mesh: THREE.Mesh): THREE.BufferGeometry {
    let geometry = mesh.geometry.clone();
    geometry.applyMatrix4(mesh.matrixWorld);
    if (geometry.index) geometry = geometry.toNonIndexed();
    for (const name of Object.keys(geometry.attributes)) if (name !== 'position' && name !== 'normal') geometry.deleteAttribute(name);
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
    return geometry;
  }

  setView(view: SceneView, animate = true): void {
    this.view = view;
    const show = VISIBLE[view];
    for (const layer of Object.keys(this.layers) as Layer[]) for (const mesh of this.layers[layer]) mesh.visible = show[layer];
    this.renderer.clippingPlanes = view === 'start' ? [] : [this.clip];
    if (view !== 'start') this.clip.constant = FLOOR_Y[view].cut;
    this.applyGhost();
    this.setHover(null);
    const target = this.frameFor(view);
    if (animate && this.visible) { this.from = { center: this.current.center.clone(), height: this.current.height }; this.to = target; this.tweenStart = performance.now(); this.tweening = true; }
    else this.snapTo(target);
    this.dirty = true;
    this.wake();
  }

  /** The roof can be see-through on the overview so both floors are visible. */
  setRoofGhost(ghost: boolean): void {
    this.ghost = ghost;
    this.applyGhost();
    this.dirty = true;
    this.wake();
  }

  private applyGhost(): void {
    const on = this.ghost && this.view === 'start';
    for (const mesh of this.layers.roof) {
      const material = mesh.material as THREE.MeshStandardMaterial;
      material.transparent = on || material.userData.baseTransparent === true;
      material.opacity = on ? GHOST_OPACITY : (material.userData.baseOpacity as number | undefined) ?? 1;
      material.depthWrite = !on;
      material.needsUpdate = true;
    }
  }

  /** Floor colours by state; a missing or unknown state restores the model's colour. */
  setTints(states: Record<string, string | null | undefined>): void {
    for (const entry of this.rooms.values()) {
      if (!entry.room) continue;
      const tint = STATE_TINT[states[entry.room] ?? ''];
      (entry.mesh.material as THREE.MeshStandardMaterial).color.set(tint ?? entry.base);
    }
    this.dirty = true;
    this.wake();
  }

  private setHover(layer: 'eg' | 'dg' | null): void {
    if (layer === this.hover) return;
    this.hover = layer;
    for (const name of ['eg', 'dg', 'roof'] as const) {
      const lit = layer !== null && (name === layer || (layer === 'dg' && name === 'roof'));
      for (const mesh of this.layers[name]) {
        const material = mesh.material as THREE.MeshStandardMaterial;
        material.emissive.set(lit ? '#2f9a82' : '#000000');
        material.emissiveIntensity = lit ? 0.16 : 0;
      }
    }
    this.callbacks.onHover(layer !== null);
    this.dirty = true;
    this.wake();
  }

  // --- framing ---------------------------------------------------------

  private frameFor(view: SceneView): Framing {
    const box = FRAMES[view];
    const center = box.getCenter(new THREE.Vector3());
    let halfW = 0, halfH = 0;
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      this.scratch.set(x, y, z).sub(center);
      halfW = Math.max(halfW, Math.abs(this.scratch.dot(this.right)));
      halfH = Math.max(halfH, Math.abs(this.scratch.dot(this.up)));
    }
    const aspect = this.size.x && this.size.y ? this.size.x / this.size.y : 1.6;
    return { center, height: Math.max(halfH * 2, (halfW * 2) / aspect) * 1.07 };
  }

  private snapTo(framing: Framing): void {
    this.current = { center: framing.center.clone(), height: framing.height };
    this.to = framing;
    this.tweening = false;
    this.applyFraming();
  }

  private applyFraming(): void {
    const aspect = this.size.x && this.size.y ? this.size.x / this.size.y : 1.6;
    this.camera.position.copy(this.current.center).addScaledVector(DIRECTION, 50);
    this.camera.lookAt(this.current.center);
    this.camera.left = -this.current.height * aspect / 2;
    this.camera.right = this.current.height * aspect / 2;
    this.camera.top = this.current.height / 2;
    this.camera.bottom = -this.current.height / 2;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  private project(): void {
    const points: Record<string, { x: number; y: number }> = {};
    for (const [key, position] of this.anchors) {
      this.scratch.copy(position).project(this.camera);
      points[key] = { x: (this.scratch.x + 1) / 2 * this.size.x, y: (1 - this.scratch.y) / 2 * this.size.y };
    }
    this.callbacks.onProject(points);
  }

  // --- input -----------------------------------------------------------

  private ndc(event: PointerEvent): THREE.Vector2 {
    const box = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((event.clientX - box.left) / box.width) * 2 - 1, -((event.clientY - box.top) / box.height) * 2 + 1);
  }

  private pickAt(event: PointerEvent): Pick | null {
    this.raycaster.setFromCamera(this.ndc(event), this.camera);
    if (this.view === 'start') {
      const meshes = (['eg', 'dg', 'roof'] as const).flatMap((layer) => this.layers[layer].filter((mesh) => mesh.visible).map((mesh) => ({ mesh, layer })));
      const hit = this.raycaster.intersectObjects(meshes.map((item) => item.mesh), false)[0];
      if (!hit) return null;
      const layer = meshes.find((item) => item.mesh === hit.object)?.layer;
      return layer ? { kind: 'floor', floor: layer === 'eg' ? 'eg' : 'dg' } : null;
    }
    const plates = [...this.rooms.values()].filter((entry) => entry.floor === this.view && entry.room !== null);
    const hit = this.raycaster.intersectObjects(plates.map((entry) => entry.mesh), false)[0];
    const room = plates.find((entry) => entry.mesh === hit?.object)?.room;
    return room ? { kind: 'room', room } : null;
  }

  private pointerDown = (event: PointerEvent): void => { this.down = { x: event.clientX, y: event.clientY, at: performance.now() }; };
  private pointerUp = (event: PointerEvent): void => {
    const start = this.down;
    this.down = null;
    if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8 || performance.now() - start.at > 700) return;
    const pick = this.pickAt(event);
    if (pick) this.callbacks.onPick(pick);
  };
  private pointerMove = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse') return;
    const pick = this.pickAt(event);
    this.setHover(this.view === 'start' && pick?.kind === 'floor' ? pick.floor : null);
    if (this.view !== 'start') this.callbacks.onHover(pick !== null);
  };
  private pointerLeave = (): void => { this.setHover(null); this.callbacks.onHover(false); };

  // --- lifecycle -------------------------------------------------------

  private resize = (): void => {
    if (this.destroyed || this.contextLost) return;
    const { width, height } = this.host.getBoundingClientRect();
    if (width < 1 || height < 1) return;
    if (this.size.x !== width || this.size.y !== height) {
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      this.renderer.setSize(width, height, false);
      this.size.set(width, height);
    }
    this.snapTo(this.frameFor(this.view));
    this.project();
    this.dirty = true;
    // setSize clears the drawing buffer: keep one correctly sized still frame even when hidden.
    if (!this.visible || !this.inViewport) { this.renderer.render(this.world, this.camera); this.dirty = false; }
    else this.wake();
  };

  private visibilityChange = (): void => { this.visible = !document.hidden; this.wake(); };
  private onContextLost = (event: Event): void => { event.preventDefault(); this.contextLost = true; this.callbacks.onState('lost'); this.wake(); };
  private onContextRestored = (): void => { this.contextLost = false; this.callbacks.onState('ready'); this.resize(); };

  private wake(): void {
    if (this.destroyed) return;
    if (!this.visible || !this.inViewport || this.contextLost) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      return;
    }
    if (!this.frame) this.frame = requestAnimationFrame(this.draw);
  }

  private draw = (): void => {
    this.frame = 0;
    if (this.destroyed || !this.visible || !this.inViewport || this.contextLost) return;
    if (this.tweening) {
      const t = Math.min(1, (performance.now() - this.tweenStart) / TWEEN_MS), k = ease(t);
      this.current.center.lerpVectors(this.from.center, this.to.center, k);
      this.current.height = this.from.height + (this.to.height - this.from.height) * k;
      this.applyFraming();
      this.dirty = true;
      if (t >= 1) this.tweening = false;
    }
    if (this.dirty) {
      this.renderer.render(this.world, this.camera);
      this.project();
      this.dirty = false;
    }
    if (this.tweening) this.wake();
  };

  dispose(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.intersection?.disconnect();
    document.removeEventListener('visibilitychange', this.visibilityChange);
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('webglcontextlost', this.onContextLost);
    canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    canvas.removeEventListener('pointerdown', this.pointerDown);
    canvas.removeEventListener('pointerup', this.pointerUp);
    canvas.removeEventListener('pointermove', this.pointerMove);
    canvas.removeEventListener('pointerleave', this.pointerLeave);
    this.world.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) { (material as THREE.MeshBasicMaterial).map?.dispose(); material.dispose(); }
      }
    });
    this.renderer.dispose();
    canvas.remove();
  }
}
