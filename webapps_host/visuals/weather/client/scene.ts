import * as THREE from 'three';

export type SceneState = 'ready' | 'unsupported' | 'lost';
export interface SceneCallbacks { onState: (state: SceneState) => void }

const COLORS = {
  cream: '#efece3', lawn: '#a9c394', paver: '#d3d4cc', paverLine: '#b9bbb0', wood: '#f6f4ee', trim: '#e4e2d9',
  roof: '#2f353a', roofLine: '#3d444a', glass: '#2b3b41', pole: '#f9f8f3', dark: '#2a3034', red: '#d9473b',
  leafDark: '#5f8a55', leaf: '#6f9a63', leafLight: '#86ad76', trunk: '#8f8368',
};
const SOCK_SEGMENTS = 5;
const SOCK_LENGTH = 0.36;
const SOCK_MOUTH = 0.27;
const SOCK_TAIL = 0.12;
// A windsock stands out horizontally at roughly 25 km/h (about 15 kn).
const FULL_EXTENSION_KMH = 25;

/** Demand-rendered scene: a carport with the weather station and a windsock whose
 * droop and flutter follow the wind speed. Wind direction is deliberately not shown here. */
export class WeatherScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly world = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-8, 8, 5, -5, 0.1, 80);
  private readonly target = new THREE.Vector3(-0.5, 1.7, 0.7);
  private readonly geometries = new Map<string, THREE.BufferGeometry>();
  private readonly materials = new Map<string, THREE.Material>();
  private readonly sock: THREE.Group[] = [];
  private readonly sockRoot = new THREE.Group();
  private readonly cups = new THREE.Group();
  private readonly size = new THREE.Vector2();
  private readonly observer: ResizeObserver;
  private readonly intersection: IntersectionObserver | null;
  private frame = 0;
  private lastFrame = 0;
  private time = 0;
  private extension = 0;
  private extensionTarget = 0;
  private windKmh = 0;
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
    this.renderer.domElement.className = 'weather-canvas';
    this.host.prepend(this.renderer.domElement);
    this.world.add(new THREE.HemisphereLight('#fffcf0', '#b7c3b0', 2.4));
    const sun = new THREE.DirectionalLight('#fff8e5', 3.1);
    sun.position.set(-4, 9, 6);
    this.world.add(sun);
    const fill = new THREE.DirectionalLight('#dcecf1', 1.3);
    fill.position.set(6, 4, -6);
    this.world.add(fill);

    this.buildGround();
    this.buildCarport();
    this.buildCar(0.8, 0.75);
    this.buildStation();
    this.buildWindsock(-3.3, 1.2);
    this.buildLandscape();
    this.poseSock(0);
    this.camera.position.set(Math.sin(0.5) * 13, 6.6, Math.cos(0.5) * 13);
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

  private material(color: string, roughness = 0.7, double = false): THREE.MeshStandardMaterial {
    const key = `${color}:${roughness}:${double}`;
    let material = this.materials.get(key) as THREE.MeshStandardMaterial | undefined;
    if (!material) {
      material = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, side: double ? THREE.DoubleSide : THREE.FrontSide });
      this.materials.set(key, material);
    }
    return material;
  }

  private box(parent: THREE.Object3D, dims: [number, number, number], position: [number, number, number], color: string): THREE.Mesh {
    const key = `box:${dims.join(',')}`;
    let geometry = this.geometries.get(key);
    if (!geometry) { geometry = new THREE.BoxGeometry(...dims); this.geometries.set(key, geometry); }
    const mesh = new THREE.Mesh(geometry, this.material(color));
    mesh.position.set(...position);
    parent.add(mesh);
    return mesh;
  }

  private cylinder(parent: THREE.Object3D, radius: number, height: number, position: [number, number, number], color: string, segments = 16): THREE.Mesh {
    const key = `cylinder:${radius}:${height}:${segments}`;
    let geometry = this.geometries.get(key);
    if (!geometry) { geometry = new THREE.CylinderGeometry(radius, radius, height, segments); this.geometries.set(key, geometry); }
    const mesh = new THREE.Mesh(geometry, this.material(color));
    mesh.position.set(...position);
    parent.add(mesh);
    return mesh;
  }

  private shadow(x: number, z: number, sx: number, sz: number): void {
    const geometry = this.geometries.get('shadow') ?? new THREE.CircleGeometry(1, 32);
    this.geometries.set('shadow', geometry);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: '#4b6557', transparent: true, opacity: 0.09, depthWrite: false }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.03, z);
    mesh.scale.set(sx, sz, 1);
    this.world.add(mesh);
  }

  private buildGround(): void {
    const shape = new THREE.Shape();
    const x = -6.1, y = -3.9, w = 11.9, h = 8.9, r = 0.7;
    shape.moveTo(x + r, y);
    shape.lineTo(x + w - r, y);
    shape.quadraticCurveTo(x + w, y, x + w, y + r);
    shape.lineTo(x + w, y + h - r);
    shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    shape.lineTo(x + r, y + h);
    shape.quadraticCurveTo(x, y + h, x, y + h - r);
    shape.lineTo(x, y + r);
    shape.quadraticCurveTo(x, y, x + r, y);
    const slab = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: false, curveSegments: 12 }), this.material(COLORS.cream));
    slab.rotation.x = -Math.PI / 2;
    slab.position.set(0, -0.17, 0.9);
    this.world.add(slab);
    this.box(this.world, [4.1, 0.03, 7.4], [-3.85, 0.005, 0.6], COLORS.lawn);
    this.box(this.world, [2.5, 0.03, 6.4], [4.35, 0.005, 0.8], COLORS.lawn);
    this.box(this.world, [5.7, 0.025, 8.2], [0.55, 0.012, 0.6], COLORS.paver);
    for (let i = 1; i < 12; i++) this.box(this.world, [5.7, 0.008, 0.02], [0.55, 0.028, -3.5 + i * 0.7], COLORS.paverLine);
    for (let i = 1; i < 10; i++) this.box(this.world, [0.02, 0.008, 8.2], [-2.3 + i * 0.57, 0.028, 0.6], COLORS.paverLine);
    this.shadow(0.8, 0.8, 2.6, 3.1);
  }

  private buildCarport(): void {
    const cx = 0.8, backZ = -1.45, frontZ = 2.65, halfSpan = 1.8, wallTop = 2.4;
    const midZ = (backZ + frontZ) / 2;
    for (const x of [cx - halfSpan, cx + halfSpan]) for (const z of [backZ, frontZ]) this.box(this.world, [0.14, wallTop, 0.14], [x, wallTop / 2, z], COLORS.wood);
    for (const z of [backZ, frontZ]) this.box(this.world, [halfSpan * 2 + 0.14, 0.16, 0.12], [cx, wallTop - 0.08, z], COLORS.wood);
    for (const x of [cx - halfSpan, cx + halfSpan]) this.box(this.world, [0.12, 0.16, frontZ - backZ + 0.14], [x, wallTop - 0.08, midZ], COLORS.wood);
    // Braces under the front beam, like the real posts.
    for (const side of [-1, 1]) {
      const brace = this.box(this.world, [0.09, 0.8, 0.09], [cx + side * (halfSpan - 0.36), wallTop - 0.46, frontZ], COLORS.wood);
      brace.rotation.z = -side * 0.62;
    }
    this.box(this.world, [halfSpan * 2, 2.1, 0.08], [cx, 1.1, backZ + 0.02], COLORS.wood);
    for (let i = 0; i < 9; i++) this.box(this.world, [0.06, 0.04, 1.9], [cx + halfSpan - 0.04, 0.35 + i * 0.2, backZ + 1.0], COLORS.trim);

    const rise = 1.12, angle = Math.atan2(rise, halfSpan), overhang = 0.4;
    const slope = (halfSpan + overhang) / Math.cos(angle), depth = frontZ - backZ + 0.5, roofMidZ = midZ;
    for (const side of [-1, 1]) {
      const panel = new THREE.Group();
      panel.position.set(cx + side * (halfSpan + overhang) / 2, wallTop + rise - (halfSpan + overhang) / 2 * Math.tan(angle) + 0.08, roofMidZ);
      panel.rotation.z = -side * angle;
      this.world.add(panel);
      this.box(panel, [slope, 0.12, depth], [0, 0, 0], COLORS.roof);
      for (let i = 0; i < 10; i++) this.box(panel, [0.022, 0.03, depth], [-slope / 2 + 0.15 + i * (slope - 0.3) / 9, 0.07, 0], COLORS.roofLine);
      this.box(panel, [slope, 0.17, 0.05], [0, 0.0, depth / 2 + 0.02], COLORS.wood);
    }
    this.box(this.world, [0.16, 0.1, depth + 0.02], [cx, wallTop + rise + 0.12, roofMidZ], '#23282c');
    for (const z of [backZ - 0.2, frontZ + 0.2]) {
      const gable = new THREE.Shape();
      gable.moveTo(-halfSpan - 0.05, 0); gable.lineTo(halfSpan + 0.05, 0); gable.lineTo(0, rise + 0.02); gable.closePath();
      const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(gable, { depth: 0.09, bevelEnabled: false }), this.material(COLORS.wood));
      mesh.position.set(cx, wallTop, z - 0.045);
      this.world.add(mesh);
    }
    // A dark running-dog silhouette as the gable emblem, modelled as simple blocks.
    const emblem = new THREE.Group();
    emblem.position.set(cx, wallTop + 0.55, frontZ + 0.27);
    this.world.add(emblem);
    this.box(emblem, [0.62, 0.1, 0.02], [0, 0, 0], COLORS.dark);
    this.box(emblem, [0.2, 0.09, 0.02], [0.36, 0.05, 0], COLORS.dark);
    for (const x of [-0.26, 0.22]) this.box(emblem, [0.2, 0.05, 0.02], [x, -0.07, 0], COLORS.dark);
  }

  private buildCar(x: number, z: number): void {
    const car = new THREE.Group();
    car.position.set(x, -0.01, z);
    this.world.add(car);
    this.box(car, [1.5, 0.36, 3.0], [0, 0.48, 0], '#f3f2ec');
    this.box(car, [1.42, 0.3, 2.7], [0, 0.78, -0.05], '#f3f2ec');
    this.box(car, [1.3, 0.52, 1.7], [0, 1.1, -0.25], COLORS.glass);
    this.box(car, [1.34, 0.08, 1.55], [0, 1.4, -0.25], '#f3f2ec');
    this.box(car, [1.46, 0.14, 0.7], [0, 0.78, 1.05], '#f3f2ec');
    this.box(car, [1.1, 0.06, 0.05], [0, 0.72, 1.4], '#2b3236');
    this.box(car, [1.12, 0.13, 0.12], [0, 0.34, 1.5], '#9aa3a0');
    for (const side of [-1, 1]) {
      this.box(car, [0.3, 0.04, 0.03], [side * 0.45, 0.82, 1.42], '#f7f9fb');
      this.box(car, [0.14, 0.12, 0.2], [side * 0.8, 0.98, 0.72], '#f3f2ec');
      for (const wheelZ of [-0.95, 0.95]) {
        const wheel = this.cylinder(car, 0.34, 0.2, [side * 0.7, 0.34, wheelZ], '#222a2d', 20);
        wheel.rotation.z = Math.PI / 2;
        const hub = this.cylinder(car, 0.2, 0.22, [side * 0.7, 0.34, wheelZ], '#c0c8c4', 16);
        hub.rotation.z = Math.PI / 2;
      }
    }
    this.shadow(x, z, 1.15, 1.9);
  }

  private buildStation(): void {
    const station = new THREE.Group();
    station.position.set(0.8, 3.68, 2.1);
    this.world.add(station);
    this.cylinder(station, 0.03, 0.8, [0, 0.4, 0], '#26292c', 8);
    for (let i = 0; i < 4; i++) this.cylinder(station, 0.13 - i * 0.012, 0.028, [0, 0.14 + i * 0.05, 0], COLORS.pole, 20);
    this.box(station, [0.62, 0.025, 0.025], [0, 0.78, 0], '#26292c');
    this.box(station, [0.36, 0.035, 0.012], [0.22, 0.62, 0], COLORS.dark);
    this.box(station, [0.08, 0.1, 0.012], [0.42, 0.62, 0], COLORS.dark);
    this.cups.position.set(0, 0.82, 0);
    station.add(this.cups);
    const cupGeometry = new THREE.SphereGeometry(0.045, 8, 6, 0, Math.PI);
    this.geometries.set('cup', cupGeometry);
    for (let i = 0; i < 3; i++) {
      const arm = new THREE.Group();
      arm.rotation.y = i * Math.PI * 2 / 3;
      this.cups.add(arm);
      this.box(arm, [0.2, 0.012, 0.012], [0.1, 0, 0], '#26292c');
      const cup = new THREE.Mesh(cupGeometry, this.material(COLORS.dark, 0.7, true));
      cup.position.set(0.21, 0, 0);
      cup.rotation.y = Math.PI / 2;
      arm.add(cup);
    }
  }

  private buildWindsock(x: number, z: number): void {
    const height = 4.45;
    this.box(this.world, [0.5, 0.06, 0.5], [x, 0.04, z], COLORS.dark);
    this.cylinder(this.world, 0.05, height, [x, height / 2, z], COLORS.pole, 12);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 10), this.material(COLORS.dark));
    ball.position.set(x, height + 0.05, z);
    this.world.add(ball);
    this.shadow(x + 0.2, z + 0.2, 0.55, 0.4);

    this.sockRoot.position.set(x, height - 0.02, z);
    this.world.add(this.sockRoot);
    let parent: THREE.Object3D = this.sockRoot;
    for (let i = 0; i < SOCK_SEGMENTS; i++) {
      const start = SOCK_MOUTH - (SOCK_MOUTH - SOCK_TAIL) * i / SOCK_SEGMENTS;
      const end = SOCK_MOUTH - (SOCK_MOUTH - SOCK_TAIL) * (i + 1) / SOCK_SEGMENTS;
      const geometry = new THREE.CylinderGeometry(end, start, SOCK_LENGTH, 20, 1, true);
      geometry.rotateZ(-Math.PI / 2);
      geometry.translate(SOCK_LENGTH / 2, 0, 0);
      this.geometries.set(`sock:${i}`, geometry);
      const segment = new THREE.Group();
      segment.position.x = i === 0 ? 0 : SOCK_LENGTH;
      segment.add(new THREE.Mesh(geometry, this.material(i % 2 === 0 ? COLORS.red : '#f7f4ee', 0.8, true)));
      parent.add(segment);
      this.sock.push(segment);
      parent = segment;
    }
    const ring = new THREE.Mesh(new THREE.TorusGeometry(SOCK_MOUTH, 0.018, 6, 28), this.material('#c9ccc8', 0.5));
    ring.rotation.y = Math.PI / 2;
    this.sock[0]!.add(ring);
  }

  private buildLandscape(): void {
    const leafGeometry = new THREE.IcosahedronGeometry(0.5, 1);
    this.geometries.set('leaf', leafGeometry);
    const blob = (x: number, y: number, z: number, sx: number, sy: number, sz: number, color: string): void => {
      const mesh = new THREE.Mesh(leafGeometry, this.material(color, 0.9));
      mesh.position.set(x, y, z);
      mesh.scale.set(sx, sy, sz);
      this.world.add(mesh);
    };
    // Tree left of the carport.
    this.cylinder(this.world, 0.1, 1.5, [-4.9, 0.75, -1.5], COLORS.trunk, 8);
    blob(-4.9, 2.0, -1.5, 1.9, 1.7, 1.9, COLORS.leaf);
    blob(-5.2, 2.5, -1.3, 1.4, 1.3, 1.4, COLORS.leafLight);
    blob(-4.6, 2.7, -1.7, 1.2, 1.1, 1.2, COLORS.leafDark);
    this.shadow(-4.8, -1.3, 1.1, 0.8);
    // Hedges and round shrubs along the front lawn.
    for (const [x, z, s] of [[-2.6, 2.9, 1], [-3.5, 3.1, 1.2], [-4.6, 2.7, 1.05], [-1.9, 2.3, 0.7]] as const) blob(x, 0.3 * s + 0.1, z, 0.95 * s, 0.7 * s, 0.95 * s, s > 1 ? COLORS.leafDark : COLORS.leaf);
    for (const [x, z] of [[-5.1, 1.2], [-5.1, 0.2]] as const) blob(x, 0.35, z, 0.7, 0.7, 1.0, COLORS.leafDark);
    // Right side: thuja, round shrub, hydrangea.
    const thuja = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.8, 14), this.material(COLORS.leafDark, 0.9));
    thuja.position.set(4.7, 0.95, -0.2);
    this.geometries.set('thuja', thuja.geometry);
    this.world.add(thuja);
    blob(3.9, 0.35, 2.8, 0.9, 0.8, 0.9, COLORS.leaf);
    blob(3.85, 0.42, 1.3, 1.0, 0.8, 1.0, COLORS.leafLight);
    for (const [dx, dy, dz] of [[-0.25, 0.3, 0.15], [0.15, 0.38, -0.1], [0.3, 0.25, 0.2], [-0.05, 0.45, 0.2], [0.05, 0.3, -0.3]] as const) blob(3.85 + dx, 0.42 + dy, 1.3 + dz, 0.2, 0.2, 0.2, '#eef3e0');
    this.shadow(3.9, 1.5, 0.8, 0.6);
  }

  /** wind speed in km/h; unknown wind leaves the sock hanging, it is never guessed. */
  update(windKmh: number | null): void {
    this.windKmh = windKmh !== null && Number.isFinite(windKmh) && windKmh > 0 ? windKmh : 0;
    this.extensionTarget = Math.min(1, this.windKmh / FULL_EXTENSION_KMH);
    if (!this.motion) { this.extension = this.extensionTarget; this.poseSock(0); }
    this.dirty = true;
    this.wake();
  }

  setMotion(enabled: boolean): void {
    this.motion = enabled;
    if (!enabled) { this.extension = this.extensionTarget; this.poseSock(0); }
    this.dirty = true;
    this.wake();
  }

  /** Each segment bends down by an amount that shrinks with the wind; the tail flutters more than the mouth. */
  private poseSock(flutter: number): void {
    const f = this.extension;
    const sag = Math.pow(1 - f, 1.3);
    let previous = 0;
    for (let i = 0; i < SOCK_SEGMENTS; i++) {
      const share = i / (SOCK_SEGMENTS - 1);
      const wave = flutter * Math.sin(this.time * (3 + 7 * f) - i * 0.9) * share * (0.05 + 0.17 * f);
      const absolute = -(Math.PI / 2) * sag * (0.55 + 0.45 * share) + wave;
      this.sock[i]!.rotation.z = absolute - previous;
      previous = absolute;
    }
    this.sockRoot.rotation.y = flutter * 0.13 * f * Math.sin(this.time * 1.7);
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
    // Wide frames crop to the carport and windsock instead of shrinking the whole plot.
    const viewHeight = aspect > 2 ? 7.6 : Math.max(9.0, Math.min(15.4 / aspect, 12.6));
    this.camera.left = -viewHeight * aspect / 2;
    this.camera.right = viewHeight * aspect / 2;
    this.camera.top = viewHeight / 2;
    this.camera.bottom = -viewHeight / 2;
    this.camera.updateProjectionMatrix();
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
    const dt = Math.min(elapsed, 80) / 1000;
    if (this.motion) {
      this.time += dt;
      this.extension += (this.extensionTarget - this.extension) * Math.min(1, dt * 1.8);
      this.poseSock(1);
      this.cups.rotation.y += dt * Math.min(14, 1.5 + this.windKmh * 0.35);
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
    const materials = new Set<THREE.Material>(this.materials.values());
    this.world.traverse((object) => {
      if (object instanceof THREE.Mesh) {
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
