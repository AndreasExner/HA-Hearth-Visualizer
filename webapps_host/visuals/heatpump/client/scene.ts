import * as THREE from 'three';

export type SceneState = 'ready' | 'unsupported' | 'lost';
export type AnchorKey = 'heatpump' | 'tank' | 'buffer' | 'brine' | 'depth';
export interface SceneCallbacks {
  onState: (state: SceneState) => void;
  onProject: (anchors: Record<AnchorKey, { x: number; y: number }>) => void;
}
export interface SceneTemperatures { bufferTop: number | null; bufferBottom: number | null; hotWater: number | null; flow: number | null; heatingReturn: number | null; brineFlow: number | null; brineReturn: number | null }

const COLORS = {
  wall: '#f3f1e8', wallTrim: '#e0ddd2', floor: '#e6e4da', slab: '#c9cbc4', soil: '#b59a76', soilEdge: '#8f7655', lawn: '#a9c394',
  white: '#f7f6f1', unitShade: '#dfe1db', dark: '#2a3034', rim: '#3a4146', neutral: '#c7ccc1', display: '#1f2a2e', gap: '#f6f4ee',
};
const FLOW_DOTS = 7;

/** Temperature ramp shared by pipes and level strips: cold blue, mild teal, warm amber, hot red. */
const RAMP: [number, THREE.Color][] = [
  [0, new THREE.Color('#4f86c6')], [18, new THREE.Color('#58a5a2')], [35, new THREE.Color('#dcb04e')], [50, new THREE.Color('#e07b3c')], [65, new THREE.Color('#d24a3a')],
];
export function temperatureColor(celsius: number | null): THREE.Color {
  if (celsius === null || !Number.isFinite(celsius)) return new THREE.Color(COLORS.neutral);
  if (celsius <= RAMP[0]![0]) return RAMP[0]![1].clone();
  for (let i = 1; i < RAMP.length; i++) {
    const [t1, c1] = RAMP[i]!, [t0, c0] = RAMP[i - 1]!;
    if (celsius <= t1) return c0.clone().lerp(c1, (celsius - t0) / (t1 - t0));
  }
  return RAMP[RAMP.length - 1]![1].clone();
}

interface Path { points: THREE.Vector3[]; lengths: number[]; total: number; dots: THREE.Mesh[]; material: THREE.MeshBasicMaterial; direction: 1 | -1 }

/** Demand-rendered boiler room of a ground-source heat pump: heat pump, buffer and hot-water tank in a room whose
 * outer walls are left out, the brine line under the floor slab and two boreholes. Temperatures tint pipes and
 * level strips; moving dots show circulation while the compressor draws power. */
export class HeatpumpScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly world = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-8, 8, 5, -5, 0.1, 80);
  private readonly target = new THREE.Vector3(1.6, 0.2, -0.6);
  private readonly geometries = new Map<string, THREE.BufferGeometry>();
  private readonly materials = new Map<string, THREE.Material>();
  private readonly size = new THREE.Vector2();
  private readonly observer: ResizeObserver;
  private readonly intersection: IntersectionObserver | null;
  private readonly paths: Path[] = [];
  private readonly tint = {
    bufferTop: new THREE.MeshStandardMaterial({ color: COLORS.neutral, roughness: 0.5 }),
    bufferBottom: new THREE.MeshStandardMaterial({ color: COLORS.neutral, roughness: 0.5 }),
    hotWater: new THREE.MeshStandardMaterial({ color: COLORS.neutral, roughness: 0.5 }),
    flow: new THREE.MeshStandardMaterial({ color: COLORS.neutral, roughness: 0.45 }),
    heatingReturn: new THREE.MeshStandardMaterial({ color: COLORS.neutral, roughness: 0.45 }),
    brineFlow: new THREE.MeshStandardMaterial({ color: COLORS.neutral, roughness: 0.45 }),
    brineReturn: new THREE.MeshStandardMaterial({ color: COLORS.neutral, roughness: 0.45 }),
  };
  private readonly led = new THREE.MeshBasicMaterial({ color: '#9aa39a' });
  private readonly anchors: Record<AnchorKey, THREE.Vector3> = {
    heatpump: new THREE.Vector3(-3.7, 0.02, -1.0), tank: new THREE.Vector3(1.3, 1.78, -1.9), buffer: new THREE.Vector3(-0.4, 0.02, -1.05),
    brine: new THREE.Vector3(6.05, 0.12, 1.17), depth: new THREE.Vector3(6.05, -1.45, 1.17),
  };
  private readonly projection = {} as Record<AnchorKey, { x: number; y: number }>;
  private readonly scratch = new THREE.Vector3();
  private frame = 0;
  private lastFrame = 0;
  private time = 0;
  private running = false;
  private dirty = true;
  private motion = true;
  private visible = true;
  private inViewport = true;
  private contextLost = false;
  private destroyed = false;

  constructor(private readonly host: HTMLElement, private readonly callbacks: SceneCallbacks) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    this.renderer.domElement.className = 'scene-canvas';
    this.host.prepend(this.renderer.domElement);
    this.world.add(new THREE.HemisphereLight('#fffcf0', '#b7c3b0', 2.4));
    const sun = new THREE.DirectionalLight('#fff8e5', 3.1);
    sun.position.set(-4, 9, 6);
    this.world.add(sun);
    const fill = new THREE.DirectionalLight('#dcecf1', 1.3);
    fill.position.set(6, 4, -6);
    this.world.add(fill);

    for (const key of Object.keys(this.anchors) as AnchorKey[]) this.projection[key] = { x: 0, y: 0 };
    this.buildEarth();
    this.buildRoom();
    this.buildHeatpump(-3.3, -1.9);
    this.buildBuffer(-1.0, -1.9);
    this.buildTank(1.3, -1.9);
    this.buildHydraulics();
    this.buildBrine();
    this.setRunning(false);
    this.camera.position.set(this.target.x + Math.sin(0.5) * 13, this.target.y + 6.4, this.target.z + Math.cos(0.5) * 13);
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();

    this.observer = new ResizeObserver(this.resize);
    this.observer.observe(host);
    this.intersection = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver((entries) => {
      this.inViewport = entries.some((entry) => entry.isIntersecting);
      this.wake();
    }, { threshold: 0 }) : null;
    this.intersection?.observe(host);
    document.addEventListener('visibilitychange', this.visibilityChange);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored);
    this.visible = !document.hidden;
    this.resize();
    callbacks.onState('ready');
  }

  private material(color: string, roughness = 0.7, opacity = 1): THREE.MeshStandardMaterial {
    const key = `${color}:${roughness}:${opacity}`;
    let material = this.materials.get(key) as THREE.MeshStandardMaterial | undefined;
    if (!material) {
      material = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 });
      this.materials.set(key, material);
    }
    return material;
  }

  private box(parent: THREE.Object3D, dims: [number, number, number], position: [number, number, number], color: string | THREE.Material, opacity = 1): THREE.Mesh {
    const key = `box:${dims.join(',')}`;
    let geometry = this.geometries.get(key);
    if (!geometry) { geometry = new THREE.BoxGeometry(...dims); this.geometries.set(key, geometry); }
    const mesh = new THREE.Mesh(geometry, typeof color === 'string' ? this.material(color, 0.7, opacity) : color);
    mesh.position.set(...position);
    parent.add(mesh);
    return mesh;
  }

  private cylinder(parent: THREE.Object3D, radius: number, height: number, position: [number, number, number], color: string | THREE.Material, segments = 24, opacity = 1): THREE.Mesh {
    const key = `cylinder:${radius}:${height}:${segments}`;
    let geometry = this.geometries.get(key);
    if (!geometry) { geometry = new THREE.CylinderGeometry(radius, radius, height, segments); this.geometries.set(key, geometry); }
    const mesh = new THREE.Mesh(geometry, typeof color === 'string' ? this.material(color, 0.55, opacity) : color);
    mesh.position.set(...position);
    parent.add(mesh);
    return mesh;
  }

  /** Pipe along a polyline as cylinders with a ball at each bend, so corners stay closed. */
  private pipe(points: [number, number, number][], radius: number, material: THREE.Material): THREE.Vector3[] {
    const vectors = points.map((point) => new THREE.Vector3(...point));
    const ball = new THREE.SphereGeometry(radius, 10, 8);
    this.geometries.set(`ball:${radius}`, ball);
    vectors.forEach((point, index) => {
      if (index > 0 && index < vectors.length - 1) { const joint = new THREE.Mesh(ball, material); joint.position.copy(point); this.world.add(joint); }
    });
    for (let i = 1; i < vectors.length; i++) {
      const from = vectors[i - 1]!, to = vectors[i]!;
      const direction = to.clone().sub(from), length = direction.length();
      if (length < 1e-6) continue;
      const geometry = new THREE.CylinderGeometry(radius, radius, length, 10);
      this.geometries.set(`pipe:${radius}:${from.toArray().join(',')}:${to.toArray().join(',')}`, geometry);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.copy(from).add(to).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
      this.world.add(mesh);
    }
    return vectors;
  }

  /** Dots that travel along a pipe path; `direction` -1 runs them backwards. */
  private addFlow(points: THREE.Vector3[], color: THREE.Color | string, direction: 1 | -1 = 1): Path {
    const lengths: number[] = [];
    let total = 0;
    for (let i = 1; i < points.length; i++) { const length = points[i]!.distanceTo(points[i - 1]!); lengths.push(length); total += length; }
    const geometry = this.geometries.get('dot') ?? new THREE.SphereGeometry(0.07, 10, 8);
    this.geometries.set('dot', geometry);
    const material = new THREE.MeshBasicMaterial({ color });
    const dots = Array.from({ length: FLOW_DOTS }, () => { const dot = new THREE.Mesh(geometry, material); this.world.add(dot); return dot; });
    const path: Path = { points, lengths, total, dots, material, direction };
    this.paths.push(path);
    return path;
  }

  private placeDots(path: Path, phase: number): void {
    path.dots.forEach((dot, index) => {
      let along = ((index / path.dots.length + phase * path.direction) % 1 + 1) % 1 * path.total;
      let segment = 0;
      while (segment < path.lengths.length - 1 && along > path.lengths[segment]!) { along -= path.lengths[segment]!; segment++; }
      const a = path.points[segment]!, b = path.points[segment + 1]!;
      dot.position.lerpVectors(a, b, Math.min(1, along / (path.lengths[segment] || 1)));
    });
  }

  private buildEarth(): void {
    const width = 11.6, depth = 4.4, cx = 1.6, cz = -0.5;
    // Upper block down to the cut, a gap for the "110 m" break, and a short lower block.
    const soilTop = this.box(this.world, [width, 1.2, depth], [cx, -0.6, cz], COLORS.soil, 0.34);
    const soilLow = this.box(this.world, [width, 0.3, depth], [cx, -1.6, cz], COLORS.soil, 0.34);
    for (const block of [soilTop, soilLow]) {
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(block.geometry), new THREE.LineBasicMaterial({ color: COLORS.soilEdge, transparent: true, opacity: 0.55 }));
      edges.position.copy(block.position);
      this.world.add(edges);
    }
    this.box(this.world, [4.8, 0.04, depth], [5.0, 0.01, cz], COLORS.lawn);
    this.box(this.world, [6.6, 0.3, 4.0], [-0.8, -0.15, -0.45], COLORS.slab);
  }

  private buildRoom(): void {
    // Floor, back wall and left wall; the front and right outer walls are left out on purpose.
    this.box(this.world, [6.4, 0.06, 4.0], [-0.8, 0.03, -0.45], COLORS.floor);
    for (let i = 1; i < 8; i++) this.box(this.world, [0.012, 0.01, 4.0], [-4.0 + i * 0.8, 0.065, -0.45], '#d6d4c9');
    for (let i = 1; i < 5; i++) this.box(this.world, [6.4, 0.01, 0.012], [-0.8, 0.065, -2.45 + i * 0.8], '#d6d4c9');
    this.box(this.world, [6.5, 2.4, 0.14], [-0.8, 1.2, -2.37], COLORS.wall);
    this.box(this.world, [0.14, 2.4, 4.0], [-4.0, 1.2, -0.45], COLORS.wall);
    this.box(this.world, [6.4, 0.1, 0.16], [-0.8, 0.05, -2.3], COLORS.wallTrim);
    this.box(this.world, [0.16, 0.1, 4.0], [-3.93, 0.05, -0.45], COLORS.wallTrim);
  }

  private buildHeatpump(x: number, z: number): void {
    const group = new THREE.Group();
    group.position.set(x, 0.06, z);
    this.world.add(group);
    this.box(group, [0.62, 1.74, 0.7], [0, 0.87, 0], COLORS.white);
    this.box(group, [0.64, 0.5, 0.72], [0, 1.5, 0], COLORS.white);
    this.box(group, [0.645, 0.02, 0.725], [0, 1.24, 0], COLORS.unitShade);
    this.box(group, [0.5, 0.05, 0.02], [0, 1.65, 0.365], '#3a4146');
    this.box(group, [0.2, 0.05, 0.02], [0, 1.52, 0.365], COLORS.unitShade);
    const lamp = new THREE.Mesh(this.geometries.get('lamp') ?? new THREE.SphereGeometry(0.035, 12, 8), this.led);
    this.geometries.set('lamp', lamp.geometry);
    lamp.position.set(0.2, 1.52, 0.375);
    group.add(lamp);
  }

  private buildBuffer(x: number, z: number): void {
    const group = new THREE.Group();
    group.position.set(x, 0.06, z);
    this.world.add(group);
    this.cylinder(group, 0.28, 0.95, [0, 0.475, 0], COLORS.white, 32);
    this.cylinder(group, 0.295, 0.06, [0, 0.97, 0], COLORS.rim, 32);
    this.cylinder(group, 0.295, 0.04, [0, 0.03, 0], COLORS.rim, 32);
    for (const side of [-1, 1]) this.box(group, [0.03, 0.88, 0.05], [side * 0.275, 0.5, 0.04], COLORS.rim);
    // Level strip on the front: upper half shows the top temperature, lower half the bottom one.
    this.box(group, [0.07, 0.36, 0.02], [0, 0.69, 0.285], this.tint.bufferTop);
    this.box(group, [0.07, 0.36, 0.02], [0, 0.31, 0.285], this.tint.bufferBottom);
  }

  private buildTank(x: number, z: number): void {
    const group = new THREE.Group();
    group.position.set(x, 0.06, z);
    this.world.add(group);
    this.cylinder(group, 0.33, 1.6, [0, 0.8, 0], COLORS.white, 32);
    this.cylinder(group, 0.345, 0.07, [0, 1.62, 0], COLORS.rim, 32);
    this.box(group, [0.2, 0.2, 0.03], [0, 1.2, 0.33], COLORS.display);
    this.box(group, [0.08, 0.3, 0.02], [0, 0.75, 0.335], this.tint.hotWater);
    const hatch = this.cylinder(group, 0.1, 0.04, [0, 0.38, 0.33], COLORS.rim, 24);
    hatch.rotation.x = Math.PI / 2;
  }

  /** Heating circuit on the back wall: red-ish flow along the top, blue-ish return along the bottom. */
  private buildHydraulics(): void {
    const zTop = -2.15, zLow = -2.2;
    const flow = this.pipe([[-3.45, 1.45, -1.9], [-3.45, 1.98, zTop], [1.3, 1.98, zTop], [1.3, 1.68, -1.9]], 0.035, this.tint.flow);
    this.pipe([[-1.0, 1.98, zTop], [-1.0, 1.1, -1.9]], 0.035, this.tint.flow);
    const back = this.pipe([[-3.15, 0.3, -1.9], [-3.15, 0.25, zLow], [1.6, 0.25, zLow], [1.6, 0.3, -1.9]], 0.035, this.tint.heatingReturn);
    this.pipe([[-1.0, 0.25, zLow], [-1.0, 0.3, -1.9]], 0.035, this.tint.heatingReturn);
    this.addFlow(flow.slice(1, 3), '#fff4e6');
    this.addFlow(back.slice(1, 3), '#e6f1ff', -1);
  }

  /** Brine line below the slab, then two vertical boreholes; the depth is cut because 110 m cannot be drawn to scale. */
  private buildBrine(): void {
    const yPipe = -0.62, zReturn = 1.4, zFlow = 0.95, zMid = (zReturn + zFlow) / 2;
    const flow = this.pipe([[-3.5, 0.3, -1.51], [-3.5, 0.3, -0.8], [-3.5, yPipe, -0.8], [-3.5, yPipe, zFlow], [6.6, yPipe, zFlow]], 0.045, this.tint.brineFlow);
    const back = this.pipe([[-3.15, 0.3, -1.51], [-3.15, 0.3, -0.5], [-3.15, yPipe, -0.5], [-3.15, yPipe, zReturn], [6.6, yPipe, zReturn]], 0.045, this.tint.brineReturn);
    for (const x of [5.5, 6.6]) {
      const casing = this.cylinder(this.world, 0.42, 1.2, [x, -1.15, zMid], '#8f7a5a', 24, 0.35);
      casing.renderOrder = 1;
      for (const [z, material] of [[zFlow, this.tint.brineFlow], [zReturn, this.tint.brineReturn]] as const) {
        const down = this.cylinder(this.world, 0.045, 1.15, [x, -1.175, z], material, 10);
        down.renderOrder = 2;
      }
    }
    // Break marks where the depth is cut: two white slanted bars across the lower shaft.
    for (const x of [5.5, 6.6]) { const bar = this.box(this.world, [1.0, 0.08, 0.04], [x, -1.33, zMid + 0.5], COLORS.gap); bar.rotation.z = 0.35; }
    this.addFlow([flow[3]!, flow[2]!, flow[1]!, flow[0]!], '#e8f4ee');
    this.addFlow([back[0]!, back[1]!, back[2]!, back[3]!], '#e8f4ee');
  }

  setTemperatures(values: SceneTemperatures): void {
    for (const key of Object.keys(this.tint) as (keyof SceneTemperatures)[]) this.tint[key].color.copy(temperatureColor(values[key]));
    this.dirty = true;
    this.wake();
  }

  /** The compressor counts as running once the unit draws power; unknown power leaves everything still. */
  setRunning(running: boolean): void {
    this.running = running;
    this.led.color.set(running ? '#4cae6b' : '#9aa39a');
    for (const path of this.paths) { path.material.opacity = 1; this.placeDots(path, 0); path.dots.forEach((dot) => { dot.visible = running; }); }
    this.dirty = true;
    this.wake();
  }

  setMotion(enabled: boolean): void {
    this.motion = enabled;
    for (const path of this.paths) this.placeDots(path, 0);
    this.dirty = true;
    this.wake();
  }

  private resize = (): void => {
    if (this.destroyed || this.contextLost) return;
    const { width, height } = this.host.getBoundingClientRect();
    if (width < 1 || height < 1) return;
    this.renderer.getSize(this.size);
    if (this.size.x !== width || this.size.y !== height) {
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      this.renderer.setSize(width, height, false);
    }
    const aspect = width / height;
    // Wide frames keep a fixed height; narrow ones widen the view so the boreholes stay in frame.
    const viewHeight = Math.max(7.6, Math.min(13.5 / aspect, 14.5));
    this.camera.left = -viewHeight * aspect / 2;
    this.camera.right = viewHeight * aspect / 2;
    this.camera.top = viewHeight / 2;
    this.camera.bottom = -viewHeight / 2;
    this.camera.updateProjectionMatrix();
    this.projectAnchors(width, height);
    this.dirty = true;
    if (!this.visible || !this.inViewport) { this.renderer.render(this.world, this.camera); this.dirty = false; }
    else this.wake();
  };

  private projectAnchors(width: number, height: number): void {
    for (const key of Object.keys(this.anchors) as AnchorKey[]) {
      this.scratch.copy(this.anchors[key]).project(this.camera);
      this.projection[key] = { x: (this.scratch.x + 1) / 2 * width, y: (1 - this.scratch.y) / 2 * height };
    }
    this.callbacks.onProject(this.projection);
  }

  private visibilityChange = (): void => { this.visible = !document.hidden; this.wake(); };
  private onContextLost = (event: Event): void => { event.preventDefault(); this.contextLost = true; this.callbacks.onState('lost'); this.wake(); };
  private onContextRestored = (): void => { this.contextLost = false; this.callbacks.onState('ready'); this.resize(); };

  private wake(): void {
    if (this.destroyed) return;
    if (!this.visible || !this.inViewport || this.contextLost) {
      cancelAnimationFrame(this.frame);
      this.frame = 0; this.lastFrame = 0;
      return;
    }
    if (!this.frame) this.frame = requestAnimationFrame(this.draw);
  }

  private draw = (now: number): void => {
    this.frame = 0;
    if (this.destroyed || !this.visible || !this.inViewport || this.contextLost) return;
    const elapsed = this.lastFrame ? now - this.lastFrame : 34;
    if (elapsed < 1000 / 30) { this.wake(); return; }
    this.lastFrame = now;
    if (this.motion && this.running) {
      this.time += Math.min(elapsed, 80) / 1000;
      for (const path of this.paths) this.placeDots(path, this.time * 0.18);
      this.renderer.render(this.world, this.camera);
      this.dirty = false;
      this.wake();
      return;
    }
    if (this.dirty) { this.renderer.render(this.world, this.camera); this.dirty = false; }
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
    const geometries = new Set<THREE.BufferGeometry>(this.geometries.values());
    const materials = new Set<THREE.Material>([...this.materials.values(), ...Object.values(this.tint), this.led, ...this.paths.map((path) => path.material)]);
    this.world.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) {
        geometries.add(object.geometry);
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
      }
    });
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
    this.renderer.dispose();
    canvas.remove();
  }
}
