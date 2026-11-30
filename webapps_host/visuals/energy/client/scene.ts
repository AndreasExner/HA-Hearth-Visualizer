import * as THREE from 'three';
import { currentWatts, metricFor } from './types';
import type { EnergySnapshot, MetricKey } from './types';

export type SceneState = 'ready' | 'unsupported' | 'lost';
export type AnchorKey = 'pv' | 'batteryPower' | 'grid' | 'heatPump' | 'wallboxCarport' | 'wallboxAnbau';
export interface SceneCallbacks {
  onState: (state: SceneState) => void;
  onProject: (anchors: Record<AnchorKey, { x: number; y: number }>) => void;
}

const COLORS = {
  cream: '#efece3', wall: '#fcfaf4', trim: '#d7d8cf', roof: '#314e4d',
  teal: '#12645b', glass: '#264a52', panel: '#233f52', gold: '#d5a33c',
  grid: '#5d8cb4', battery: '#709564', lawn: '#d7dfce', ink: '#183d39',
};

interface Flow {
  key: MetricKey;
  curve: THREE.CatmullRomCurve3;
  tube: THREE.Mesh<THREE.TubeGeometry, THREE.MeshBasicMaterial>;
  arrow: THREE.Mesh<THREE.ConeGeometry, THREE.MeshBasicMaterial>;
  particles: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>[];
  direction: -1 | 0 | 1;
  color: THREE.Color;
  estimated: boolean;
}

/** Lightweight, demand-rendered real geometry. No textures, shadows or postprocessing. */
export class EnergyScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly world = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-8, 8, 5, -5, 0.1, 80);
  private readonly target = new THREE.Vector3(0, 1.0, 0.7);
  private readonly geometries = new Map<string, THREE.BufferGeometry>();
  private readonly materials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly flows: Flow[] = [];
  private readonly anchors: Record<AnchorKey, THREE.Vector3> = {
    pv: new THREE.Vector3(-0.9, 3.55, 0.55),
    batteryPower: new THREE.Vector3(-3.6, 1.55, -0.15),
    grid: new THREE.Vector3(4.4, 2.05, -2.8),
    heatPump: new THREE.Vector3(2.55, 0.85, -0.05),
    wallboxCarport: new THREE.Vector3(-2.4, 0.85, 3.4),
    wallboxAnbau: new THREE.Vector3(1.25, 0.85, 3.65),
  };
  private readonly scratch = new THREE.Vector3();
  private readonly tangent = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly projection = {} as Record<AnchorKey, { x: number; y: number }>;
  private readonly size = new THREE.Vector2();
  private readonly observer: ResizeObserver;
  private readonly intersection: IntersectionObserver | null;
  private readonly batteryFill: THREE.Mesh;
  private readonly selection: THREE.Mesh;
  private frame = 0;
  private lastFrame = 0;
  private phase = 0;
  private yaw = Math.PI / 4.15;
  private width = 0;
  private height = 0;
  private dirty = true;
  private projectionDirty = true;
  private motion = true;
  private visible = true;
  private inViewport = true;
  private contextLost = false;
  private destroyed = false;
  private drag: { id: number; x: number; yaw: number } | null = null;

  constructor(private readonly host: HTMLElement, private readonly callbacks: SceneCallbacks) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    this.renderer.domElement.className = 'energy-canvas';
    this.host.prepend(this.renderer.domElement);
    this.world.add(new THREE.HemisphereLight('#fffcf0', '#b7c3b0', 2.4));
    const sun = new THREE.DirectionalLight('#fff8e5', 3.1);
    sun.position.set(-4, 9, 6);
    this.world.add(sun);
    const fill = new THREE.DirectionalLight('#dcecf1', 1.3);
    fill.position.set(6, 4, -6);
    this.world.add(fill);

    this.buildGround();
    this.buildHouse();
    this.batteryFill = this.buildBattery();
    this.buildHeatPump();
    this.buildGrid();
    this.buildCar(-2.4, 3.1, '#557772', 'carport');
    this.buildCar(1.25, 3.4, '#f4f0e5', 'anbau');
    this.buildCarport();
    this.buildLandscape();
    this.buildFlows();

    const ringGeometry = new THREE.RingGeometry(0.24, 0.31, 36);
    const ringMaterial = new THREE.MeshBasicMaterial({ color: COLORS.teal, transparent: true, opacity: 0.65, side: THREE.DoubleSide });
    this.selection = new THREE.Mesh(ringGeometry, ringMaterial);
    this.selection.rotation.x = -Math.PI / 2;
    this.selection.visible = false;
    this.world.add(this.selection);
    for (const key of Object.keys(this.anchors) as AnchorKey[]) this.projection[key] = { x: 0, y: 0 };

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
    this.renderer.domElement.addEventListener('pointerdown', this.pointerDown);
    this.renderer.domElement.addEventListener('pointermove', this.pointerMove);
    this.renderer.domElement.addEventListener('pointerup', this.pointerUp);
    this.renderer.domElement.addEventListener('pointercancel', this.pointerUp);
    this.renderer.domElement.addEventListener('lostpointercapture', this.pointerUp);
    this.visible = !document.hidden;
    this.resize();
    callbacks.onState('ready');
  }

  private material(color: string, metalness = 0, roughness = 0.7): THREE.MeshStandardMaterial {
    const key = `${color}:${metalness}:${roughness}`;
    let material = this.materials.get(key);
    if (!material) {
      material = new THREE.MeshStandardMaterial({ color, metalness, roughness });
      this.materials.set(key, material);
    }
    return material;
  }

  private box(parent: THREE.Object3D, dims: [number, number, number], position: [number, number, number], color: string): THREE.Mesh {
    const key = `box:${dims.join(',')}`;
    let geometry = this.geometries.get(key);
    if (!geometry) {
      geometry = new THREE.BoxGeometry(...dims);
      this.geometries.set(key, geometry);
    }
    const mesh = new THREE.Mesh(geometry, this.material(color));
    mesh.position.set(...position);
    parent.add(mesh);
    return mesh;
  }

  private cylinder(parent: THREE.Object3D, radius: number, height: number, position: [number, number, number], color: string, segments = 20): THREE.Mesh {
    const key = `cylinder:${radius}:${height}:${segments}`;
    let geometry = this.geometries.get(key);
    if (!geometry) {
      geometry = new THREE.CylinderGeometry(radius, radius, height, segments);
      this.geometries.set(key, geometry);
    }
    const mesh = new THREE.Mesh(geometry, this.material(color));
    mesh.position.set(...position);
    parent.add(mesh);
    return mesh;
  }

  private groundShadow(x: number, z: number, sx: number, sz: number): void {
    const geometry = this.geometries.get('shadow') ?? new THREE.CircleGeometry(1, 32);
    this.geometries.set('shadow', geometry);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: '#4b6557', transparent: true, opacity: 0.085, depthWrite: false }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.028, z);
    mesh.scale.set(sx, sz, 1);
    this.world.add(mesh);
  }

  private buildGround(): void {
    const shape = new THREE.Shape();
    const x = -5.65, y = -3.65, w = 11.3, h = 9.4, r = 0.65;
    shape.moveTo(x + r, y);
    shape.lineTo(x + w - r, y);
    shape.quadraticCurveTo(x + w, y, x + w, y + r);
    shape.lineTo(x + w, y + h - r);
    shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    shape.lineTo(x + r, y + h);
    shape.quadraticCurveTo(x, y + h, x, y + h - r);
    shape.lineTo(x, y + r);
    shape.quadraticCurveTo(x, y, x + r, y);
    const ground = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.15, bevelEnabled: false, curveSegments: 12 }), this.material(COLORS.cream));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -0.16, 0.9);
    this.world.add(ground);
    this.box(this.world, [8.5, 0.025, 3.9], [-0.7, 0.005, -0.9], COLORS.lawn);
    this.box(this.world, [6.6, 0.02, 3.1], [-0.45, 0.01, 3.5], '#dfdfd6');
    for (let i = 0; i < 4; i++) this.box(this.world, [0.58, 0.035, 0.39], [0.3, 0.026, 1.45 + i * 0.45], '#f9f7ef');
    this.groundShadow(-0.15, 0.05, 2.75, 2.15);
    this.groundShadow(-3.6, -0.15, 0.9, 0.75);
  }

  private buildHouse(): void {
    const house = new THREE.Group();
    house.position.set(-0.25, 0, -0.25);
    this.world.add(house);
    this.box(house, [3.8, 0.16, 2.95], [0, 0.1, 0], '#c7cdc2');
    this.box(house, [3.6, 2.35, 2.7], [0, 1.32, 0], COLORS.wall);
    this.box(house, [3.68, 0.12, 2.78], [0, 2.48, 0], '#d9ddd3');

    // The ridge runs along X; two real sloping roof faces and solid gables.
    const vertices = [
      -1.98, 2.57, 1.55, 1.98, 2.57, 1.55, 1.98, 3.8, 0,
      -1.98, 2.57, 1.55, 1.98, 3.8, 0, -1.98, 3.8, 0,
      1.98, 2.57, -1.55, -1.98, 2.57, -1.55, -1.98, 3.8, 0,
      1.98, 2.57, -1.55, -1.98, 3.8, 0, 1.98, 3.8, 0,
      -1.98, 2.57, -1.55, -1.98, 2.57, 1.55, -1.98, 3.8, 0,
      1.98, 2.57, 1.55, 1.98, 2.57, -1.55, 1.98, 3.8, 0,
    ];
    const roofGeometry = new THREE.BufferGeometry();
    roofGeometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    roofGeometry.computeVertexNormals();
    house.add(new THREE.Mesh(roofGeometry, this.material(COLORS.roof)));
    this.box(house, [4.05, 0.095, 0.12], [0, 3.82, 0], '#48605b');
    for (const face of [1, -1]) {
      for (let row = 0; row < 2; row++) {
        for (let column = 0; column < 4; column++) {
          const panel = new THREE.Group();
          const z = face * (0.42 + row * 0.69);
          panel.position.set(-1.38 + column * 0.92, 3.85 - Math.abs(z) * (1.23 / 1.55), z);
          panel.rotation.x = face * Math.atan(1.23 / 1.55);
          house.add(panel);
          this.box(panel, [0.85, 0.055, 0.68], [0, 0, 0], '#aebbb8');
          this.box(panel, [0.795, 0.022, 0.625], [0, 0.035, 0], COLORS.panel);
          for (const offset of [-0.195, 0, 0.195]) this.box(panel, [0.007, 0.003, 0.61], [offset, 0.048, 0], '#678391');
          this.box(panel, [0.78, 0.003, 0.007], [0, 0.048, 0], '#678391');
        }
      }
    }

    // Recessed windows with pale frames, reveals and warm interior planes.
    for (const x of [-1.0, 0.92]) {
      for (const y of [1.0, 1.95]) {
        this.box(house, [0.86, 0.69, 0.08], [x, y, 1.39], '#cbd3cb');
        this.box(house, [0.72, 0.55, 0.025], [x, y, 1.445], COLORS.glass);
        this.box(house, [0.035, 0.55, 0.033], [x, y, 1.465], '#eef0e7');
        this.box(house, [0.94, 0.04, 0.17], [x, y - 0.36, 1.43], '#f5f3e8');
      }
    }
    this.box(house, [0.65, 1.25, 0.09], [-0.04, 0.78, 1.40], '#b8c2b5');
    this.box(house, [0.49, 1.09, 0.03], [-0.04, 0.78, 1.46], '#698375');
    this.box(house, [0.025, 0.14, 0.025], [0.12, 0.81, 1.49], '#d3b569');
    for (const z of [-0.66, 0.67]) {
      this.box(house, [0.08, 0.84, 0.8], [1.85, 1.55, z], '#c6d0c6');
      this.box(house, [0.02, 0.7, 0.64], [1.9, 1.55, z], COLORS.glass);
      this.box(house, [0.03, 0.7, 0.035], [1.915, 1.55, z], '#edf0e6');
    }
    // Hybrid inverter: battery and PV join here, not at individual appliances.
    this.box(this.world, [0.48, 0.64, 0.22], [-2.2, 0.78, 0.1], '#fcfaf1');
    this.box(this.world, [0.35, 0.07, 0.03], [-2.2, 0.97, 0.225], COLORS.teal);
    // Common AC distribution node, identifiable separately from the house total.
    this.cylinder(this.world, 0.23, 0.10, [-0.5, 0.09, 1.84], COLORS.teal, 32);
    this.cylinder(this.world, 0.10, 0.115, [-0.5, 0.10, 1.84], '#dcead9', 24);
  }

  private buildBattery(): THREE.Mesh {
    const battery = new THREE.Group();
    battery.position.set(-3.6, 0.04, -0.15);
    this.world.add(battery);
    this.box(battery, [0.92, 0.13, 0.72], [0, 0.065, 0], '#879a84');
    for (let i = 0; i < 3; i++) this.box(battery, [0.84, 0.46, 0.6], [0, 0.4 + i * 0.48, 0], '#f8f8ee');
    this.box(battery, [0.85, 0.15, 0.61], [0, 1.63, 0], '#415f52');
    this.box(battery, [0.085, 1.18, 0.025], [0.25, 0.94, 0.316], '#cad3c4');
    const fill = this.box(battery, [0.052, 1.14, 0.032], [0.25, 0.94, 0.335], COLORS.battery);
    fill.visible = false;
    this.box(battery, [0.3, 0.055, 0.023], [-0.13, 1.39, 0.322], '#879880');
    return fill;
  }

  private buildHeatPump(): void {
    const pump = new THREE.Group();
    pump.position.set(2.52, 0.07, -0.15);
    this.world.add(pump);
    this.box(pump, [1.3, 0.11, 0.85], [0, 0.055, 0], '#b1beb0');
    this.box(pump, [1.17, 0.95, 0.63], [0, 0.59, 0], '#e6e9df');
    this.box(pump, [1.22, 0.10, 0.7], [0, 1.08, 0], '#6e8576');
    const fan = this.cylinder(pump, 0.38, 0.042, [-0.12, 0.63, 0.335], '#455f59', 40);
    fan.rotation.x = Math.PI / 2;
    for (const radius of [0.13, 0.23, 0.33]) {
      const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.009, 5, 32), this.material('#adbab0'));
      mesh.position.set(-0.12, 0.63, 0.364);
      pump.add(mesh);
    }
    for (let i = 0; i < 4; i++) {
      const grille = this.box(pump, [0.014, 0.7, 0.014], [-0.12, 0.63, 0.369], '#9cafa2');
      grille.rotation.z = i * Math.PI / 4;
    }
    for (let i = 0; i < 5; i++) this.box(pump, [0.18, 0.027, 0.015], [0.43, 0.47 + i * 0.075, 0.332], '#99ac9e');
  }

  private buildGrid(): void {
    const grid = new THREE.Group();
    grid.position.set(4.35, 0, -2.65);
    this.world.add(grid);
    this.box(grid, [0.94, 0.11, 0.91], [0, 0.075, 0], '#bccbd0');
    this.box(grid, [0.76, 1.22, 0.68], [0, 0.75, 0], '#e0e7e6');
    this.box(grid, [0.8, 0.10, 0.74], [0, 1.39, 0], COLORS.grid);
    this.box(grid, [0.58, 0.91, 0.025], [0, 0.79, 0.36], '#b8cad0');
    this.box(grid, [0.026, 0.17, 0.03], [0.22, 0.81, 0.39], '#5d7882');
    this.cylinder(grid, 0.043, 2.45, [0.45, 1.3, -0.4], '#879d9e', 12);
    this.box(grid, [1.25, 0.075, 0.1], [0.45, 2.47, -0.4], '#718c8b');
    for (const x of [-0.05, 0.45, 0.95]) this.cylinder(grid, 0.058, 0.16, [x, 2.57, -0.4], '#bad0d0', 12);
    for (let i = 0; i < 3; i++) this.box(grid, [0.23, 0.025, 0.025], [-0.08, 0.95 - i * 0.09, 0.385], '#718d99');
  }

  private buildCar(x: number, z: number, color: string, kind: 'carport' | 'anbau'): void {
    const car = new THREE.Group();
    car.position.set(x, -0.015, z);
    this.world.add(car);
    this.groundShadow(x, z, 1.04, 1.68);
    this.box(car, [1.08, 0.32, 2.02], [0, 0.39, 0], color);
    this.box(car, [1.03, 0.19, 1.86], [0, 0.57, 0.0], color);
    this.box(car, [0.85, 0.40, 1.02], [0, 0.83, -0.16], COLORS.glass);
    this.box(car, [0.91, 0.08, 0.94], [0, 1.05, -0.16], color);
    this.box(car, [1.04, 0.12, 0.48], [0, 0.64, 0.65], color);
    this.box(car, [1.02, 0.12, 0.32], [0, 0.67, -0.82], color);
    for (const side of [-1, 1]) {
      this.box(car, [0.035, 0.37, 0.052], [side * 0.44, 0.84, -0.10], color);
      this.box(car, [0.08, 0.10, 0.17], [side * 0.57, 0.75, 0.28], color);
      for (const wheelZ of [-0.63, 0.65]) {
        const wheel = this.cylinder(car, 0.225, 0.13, [side * 0.53, 0.26, wheelZ], '#263e3b', 20);
        wheel.rotation.z = Math.PI / 2;
        const hub = this.cylinder(car, 0.13, 0.145, [side * 0.54, 0.26, wheelZ], '#b6c1ba', 16);
        hub.rotation.z = Math.PI / 2;
      }
      this.box(car, [0.25, 0.075, 0.03], [side * 0.32, 0.48, 1.03], '#fff1bd');
      this.box(car, [0.24, 0.065, 0.03], [side * 0.32, 0.51, -1.02], '#b17d65');
    }
    this.box(car, [0.48, 0.08, 0.03], [0, 0.34, 1.03], '#36534c');

    // Pedestal-mounted read-only wallbox, plus an actual cable to the vehicle.
    const chargerX = x - 0.97;
    const chargerZ = z - 0.7;
    this.box(this.world, [0.37, 0.085, 0.38], [chargerX, 0.055, chargerZ], '#8fa293');
    this.box(this.world, [0.075, 1.08, 0.075], [chargerX, 0.59, chargerZ], '#6c8578');
    this.box(this.world, [0.34, 0.49, 0.20], [chargerX, 1.0, chargerZ], kind === 'carport' ? '#f8f6ea' : '#315b53');
    this.box(this.world, [0.20, 0.075, 0.025], [chargerX, 1.11, chargerZ + 0.115], '#97b598');
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(chargerX + 0.15, 0.92, chargerZ),
      new THREE.Vector3(chargerX + 0.30, 0.3, chargerZ + 0.17),
      new THREE.Vector3(x - 0.61, 0.25, z - 0.5),
      new THREE.Vector3(x - 0.53, 0.60, z - 0.62),
    ]);
    this.world.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 20, 0.019, 5, false), this.material('#526e60')));
  }

  private buildCarport(): void {
    // An airy slatted carport: the car and wallbox remain visible from above.
    for (const x of [-3.35, -1.42]) {
      for (const z of [1.8, 4.45]) this.box(this.world, [0.065, 1.78, 0.065], [x, 0.89, z], '#8c9d85');
      this.box(this.world, [0.09, 0.10, 2.91], [x, 1.79, 3.12], '#8c9d85');
    }
    for (let i = 0; i < 6; i++) this.box(this.world, [2.12, 0.08, 0.12], [-2.385, 1.84, 1.80 + i * 0.52], '#c1cbb6');
  }

  private buildLandscape(): void {
    const leafGeometry = new THREE.IcosahedronGeometry(0.5, 1);
    this.geometries.set('leaf', leafGeometry);
    for (const [x, z, scale] of [[-4.65, -2.1, 1.1], [3.75, 1.1, 0.85], [-4.7, 1.2, 0.65]] as const) {
      this.cylinder(this.world, 0.045, 0.65, [x, 0.35, z], '#9e9d7f', 8);
      const foliage = new THREE.Mesh(leafGeometry, this.material('#a5b794'));
      foliage.position.set(x, 0.94 * scale, z);
      foliage.scale.set(0.9 * scale, 1.18 * scale, 0.9 * scale);
      this.world.add(foliage);
    }
    for (let i = 0; i < 6; i++) {
      const plant = new THREE.Mesh(leafGeometry, this.material(i % 2 ? '#bbc6a6' : '#a5b591'));
      plant.position.set(-1.65 + i * 0.58, 0.2, -2.12);
      plant.scale.set(0.55, 0.47, 0.55);
      this.world.add(plant);
    }
    this.box(this.world, [0.024, 0.018, 2.82], [-3.43, 0.032, 3.18], '#f7f7ef');
    this.box(this.world, [0.024, 0.018, 2.82], [-1.36, 0.032, 3.18], '#f7f7ef');
    this.box(this.world, [0.024, 0.018, 2.82], [0.21, 0.032, 3.55], '#f7f7ef');
    this.box(this.world, [0.024, 0.018, 2.82], [2.27, 0.032, 3.55], '#f7f7ef');
  }

  private flow(key: MetricKey, points: [number, number, number][], color: string, estimated = false): void {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, 'centripetal');
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.023, 5, false), new THREE.MeshBasicMaterial({ color: '#adb9af', transparent: true, opacity: 0.36 }));
    const material = new THREE.MeshBasicMaterial({ color });
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.078, 0.20, 8), material);
    const particleGeometry = this.geometries.get('particle') as THREE.SphereGeometry | undefined ?? new THREE.SphereGeometry(0.047, 7, 5);
    this.geometries.set('particle', particleGeometry);
    const particles = Array.from({ length: 4 }, () => new THREE.Mesh(particleGeometry, material));
    arrow.visible = false;
    this.world.add(tube, arrow, ...particles);
    particles.forEach((particle) => { particle.visible = false; });
    this.flows.push({ key, curve, tube, arrow, particles, direction: 0, color: new THREE.Color(color), estimated });
  }

  private buildFlows(): void {
    const bus: [number, number, number] = [-0.5, 0.16, 1.84];
    this.flow('pv', [[-1.15, 3.02, 0.8], [-2.35, 2.7, 0.7], [-2.35, 1.1, 0.1], [-2.2, 0.92, 0.1]], COLORS.gold);
    this.flow('batteryPower', [[-2.2, 0.75, 0.1], [-2.58, 0.24, 0.3], [-3.1, 0.24, 0.3], [-3.6, 0.92, 0.15]], COLORS.battery);
    this.flow('inverter', [[-2.2, 0.68, 0.1], [-2.5, 0.16, 0.7], [-2.0, 0.16, 1.7], bus], COLORS.teal);
    this.flow('grid', [bus, [0.5, 0.17, 2.0], [3.62, 0.17, 1.85], [4.4, 0.17, 0.65], [4.4, 0.17, -2.0], [4.35, 0.65, -2.3]], COLORS.grid);
    this.flow('heatPump', [bus, [0.5, 0.19, 1.9], [2.85, 0.19, 1.3], [2.85, 0.19, 0.5], [2.55, 0.52, 0.2]], COLORS.teal);
    this.flow('wallboxCarport', [bus, [-1.05, 0.18, 2.2], [-3.52, 0.18, 2.1], [-3.37, 0.98, 2.4]], COLORS.teal);
    this.flow('wallboxAnbau', [bus, [-0.1, 0.17, 2.4], [0.28, 0.17, 2.6], [0.28, 0.98, 2.7]], COLORS.teal, true);
    this.flow('houseOther', [bus, [-0.25, 0.16, 1.45], [-0.25, 0.45, 1.1]], COLORS.teal, true);
  }

  update(snapshot: EnergySnapshot | null, transportOnline: boolean): void {
    for (const flow of this.flows) {
      const value = transportOnline ? currentWatts(snapshot, flow.key) : null;
      let direction: -1 | 0 | 1 = 0;
      if (value !== null && Math.abs(value) > 0) {
        if (flow.key === 'batteryPower') direction = snapshot?.batteryDirectionConfirmed === true ? (value > 0 ? 1 : -1) : 0;
        else if (flow.key === 'grid' || flow.key === 'inverter') direction = value > 0 ? 1 : -1;
        else direction = value > 0 ? 1 : 0;
      }
      flow.direction = direction;
      flow.tube.visible = !snapshot || flow.key in snapshot.metrics;
      flow.tube.material.color.copy(direction ? flow.color : new THREE.Color('#a8b5ad'));
      flow.tube.material.opacity = direction ? (flow.estimated ? 0.48 : 0.75) : 0.3;
      flow.arrow.visible = direction !== 0;
      flow.curve.getPointAt(0.59, flow.arrow.position);
      flow.curve.getTangentAt(0.59, this.tangent).multiplyScalar(direction || 1).normalize();
      flow.arrow.quaternion.setFromUnitVectors(this.up, this.tangent);
      flow.particles.forEach((particle) => { particle.visible = direction !== 0 && this.motion; });
    }
    const soc = metricFor(snapshot, 'batterySoc');
    this.batteryFill.visible = transportOnline && snapshot?.connection === 'connected' && soc.status === 'ok' && soc.unit === '%' && soc.value !== null && soc.value >= 0 && soc.value <= 100;
    if (this.batteryFill.visible && soc.value !== null) {
      const fraction = soc.value / 100;
      this.batteryFill.scale.y = fraction;
      this.batteryFill.position.y = 0.37 + 0.57 * fraction;
    }
    this.dirty = true;
    this.projectionDirty = true;
    this.wake();
  }

  setMotion(enabled: boolean): void {
    this.motion = enabled;
    this.flows.forEach((flow) => flow.particles.forEach((particle) => { particle.visible = enabled && flow.direction !== 0; }));
    this.dirty = true;
    this.wake();
  }

  select(key: MetricKey | null): void {
    const anchor = key === 'batterySoc' ? this.anchors.batteryPower : key ? this.anchors[key as AnchorKey] : undefined;
    this.selection.visible = !!anchor;
    if (anchor) this.selection.position.set(anchor.x, 0.06, anchor.z);
    this.dirty = true;
    this.wake();
  }

  reset(): void { this.yaw = Math.PI / 4.15; this.updateCamera(); }
  rotate(delta: number): void {
    this.yaw = THREE.MathUtils.clamp(this.yaw + delta, 0.3, 1.2);
    this.updateCamera();
  }

  private updateCamera(): void {
    this.camera.position.set(Math.sin(this.yaw) * 13, 10.2, Math.cos(this.yaw) * 13);
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
    this.dirty = this.projectionDirty = true;
    this.wake();
  }

  private resize = (): void => {
    if (this.destroyed || this.contextLost) return;
    const { width, height } = this.host.getBoundingClientRect();
    if (width < 1 || height < 1) return;
    this.width = width;
    this.height = height;
    this.renderer.getSize(this.size);
    if (this.size.x !== width || this.size.y !== height) {
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      this.renderer.setSize(width, height, false);
    }
    const aspect = width / height;
    const viewHeight = Math.max(9.6, 13.7 / aspect);
    this.camera.left = -viewHeight * aspect / 2;
    this.camera.right = viewHeight * aspect / 2;
    this.camera.top = viewHeight / 2;
    this.camera.bottom = -viewHeight / 2;
    this.camera.updateProjectionMatrix();
    this.updateCamera();
    // setSize clears the drawing buffer. Keep one correctly sized still frame
    // even when the iframe is hidden; animation remains suspended.
    if (!this.visible || !this.inViewport) {
      this.projectAnchors();
      this.renderer.render(this.world, this.camera);
      this.dirty = false;
    }
  };

  private projectAnchors(): void {
    for (const key of Object.keys(this.anchors) as AnchorKey[]) {
      this.scratch.copy(this.anchors[key]).project(this.camera);
      this.projection[key].x = (this.scratch.x * 0.5 + 0.5) * this.width;
      this.projection[key].y = (-this.scratch.y * 0.5 + 0.5) * this.height;
    }
    this.callbacks.onProject(this.projection);
    this.projectionDirty = false;
  }

  private visibilityChange = (): void => { this.visible = !document.hidden; this.wake(); };
  private onContextLost = (event: Event): void => {
    event.preventDefault();
    this.contextLost = true;
    this.callbacks.onState('lost');
    this.wake();
  };
  private onContextRestored = (): void => {
    this.contextLost = false;
    this.callbacks.onState('ready');
    this.resize();
  };
  private pointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.drag) return;
    this.drag = { id: event.pointerId, x: event.clientX, yaw: this.yaw };
    this.renderer.domElement.setPointerCapture(event.pointerId);
  };
  private pointerMove = (event: PointerEvent): void => {
    if (!this.drag || this.drag.id !== event.pointerId) return;
    this.yaw = THREE.MathUtils.clamp(this.drag.yaw + (event.clientX - this.drag.x) * 0.003, 0.3, 1.2);
    this.updateCamera();
  };
  private pointerUp = (event: PointerEvent): void => { if (this.drag?.id === event.pointerId) this.drag = null; };

  private wake(): void {
    if (this.destroyed) return;
    if (!this.visible || !this.inViewport || this.contextLost) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.lastFrame = 0;
      return;
    }
    if (!this.frame) this.frame = requestAnimationFrame(this.draw);
  }

  private draw = (time: number): void => {
    this.frame = 0;
    if (this.destroyed || !this.visible || !this.inViewport || this.contextLost) return;
    const animated = this.motion && this.flows.some((flow) => flow.direction !== 0);
    const elapsed = this.lastFrame ? time - this.lastFrame : 34;
    if (elapsed < 1000 / 30) { if (animated || this.dirty) this.wake(); return; }
    this.lastFrame = time;
    if (animated) {
      this.phase = (this.phase + Math.min(elapsed, 70) / 1000 * 0.24) % 1;
      for (const flow of this.flows) {
        if (flow.direction === 0) continue;
        for (let i = 0; i < flow.particles.length; i++) {
          const t = (this.phase + i / flow.particles.length) % 1;
          flow.curve.getPointAt(flow.direction === 1 ? t : 1 - t, flow.particles[i]!.position);
        }
      }
    }
    if (this.projectionDirty) this.projectAnchors();
    if (this.dirty || animated) this.renderer.render(this.world, this.camera);
    this.dirty = false;
    if (animated) this.wake();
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
    canvas.removeEventListener('pointermove', this.pointerMove);
    canvas.removeEventListener('pointerup', this.pointerUp);
    canvas.removeEventListener('pointercancel', this.pointerUp);
    canvas.removeEventListener('lostpointercapture', this.pointerUp);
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