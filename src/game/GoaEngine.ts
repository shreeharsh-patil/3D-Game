import * as THREE from 'three';
import {
  type GoaWorldData,
  WATER_LEVEL,
  computeGoaRoute,
  findNearestRoadSnap,
  loadGoaWorld,
} from './goaData';
import { buildVehicle, type VehicleRig } from './vehicles';
import { CoastalAudio } from './audio';
import { getFeaturedLandmarks, matchPlace, ROUTE_CHALLENGES } from './challenges';
import type {
  ActiveRouteInfo,
  CameraMode,
  ChallengeStatus,
  GameHudState,
  GoaPlace,
  TimeOfDay,
  VehicleId,
} from '../types/goa';

const LOCAL_PATCH_SIZE = 7200;
const LOCAL_PATCH_SEGS = 96;
const SCENERY_CELL = 900;
const MINOR_STREAM_RADIUS = 1750;

interface TimePreset {
  zenith: number;
  horizon: number;
  fog: number;
  fogDensity: number;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sunDir: THREE.Vector3;
  waterDeep: number;
  waterShallow: number;
  headlights: number;
}

const TIME_PRESETS: Record<TimeOfDay, TimePreset> = {
  sunset: {
    zenith: 0x1d4e78,
    horizon: 0xf4a261,
    fog: 0xe9b080,
    fogDensity: 0.000048,
    sunColor: 0xffc682,
    sunIntensity: 2.35,
    hemiSky: 0xffcf99,
    hemiGround: 0x3b4d34,
    hemiIntensity: 1.05,
    sunDir: new THREE.Vector3(-0.72, 0.28, 0.42).normalize(),
    waterDeep: 0x0b395c,
    waterShallow: 0x2692a1,
    headlights: 0.6,
  },
  noon: {
    zenith: 0x2574b8,
    horizon: 0xb7dff0,
    fog: 0xc2e2ee,
    fogDensity: 0.000038,
    sunColor: 0xfff8e7,
    sunIntensity: 2.6,
    hemiSky: 0xcde9fb,
    hemiGround: 0x4b6a3c,
    hemiIntensity: 1.2,
    sunDir: new THREE.Vector3(-0.42, 0.84, 0.34).normalize(),
    waterDeep: 0x0c4c7d,
    waterShallow: 0x1ea4b5,
    headlights: 0.0,
  },
  dawn: {
    zenith: 0x2b4570,
    horizon: 0xf2c6b4,
    fog: 0xe2c7bd,
    fogDensity: 0.00006,
    sunColor: 0xffddb8,
    sunIntensity: 1.85,
    hemiSky: 0xdcc7d8,
    hemiGround: 0x364734,
    hemiIntensity: 0.95,
    sunDir: new THREE.Vector3(0.75, 0.26, -0.35).normalize(),
    waterDeep: 0x163f63,
    waterShallow: 0x3d8f9e,
    headlights: 0.35,
  },
  night: {
    zenith: 0x071426,
    horizon: 0x142c47,
    fog: 0x102236,
    fogDensity: 0.000058,
    sunColor: 0x9fc5f8,
    sunIntensity: 0.72,
    hemiSky: 0x294b72,
    hemiGround: 0x141d18,
    hemiIntensity: 0.55,
    sunDir: new THREE.Vector3(-0.45, 0.65, -0.4).normalize(),
    waterDeep: 0x051829,
    waterShallow: 0x0f3b52,
    headlights: 28.0,
  },
};

function seededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class GoaEngine {
  private container: HTMLElement;
  private onHud: (hud: GameHudState) => void;
  private onDiscover?: (placeName: string, allIds: string[]) => void;
  private onChallengeFinish?: (status: ChallengeStatus, vehicle: VehicleId) => void;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private skyMat: THREE.ShaderMaterial;
  private waterMat: THREE.ShaderMaterial;
  private audio = new CoastalAudio();

  private world: GoaWorldData | null = null;
  private featuredLandmarks: GoaPlace[] = [];

  private localTerrainMesh: THREE.Mesh | null = null;
  private localTerrainCenter = new THREE.Vector2(999999, 999999);
  private terrainTex: THREE.Texture | null = null;

  private localMinorMesh: THREE.Mesh | null = null;
  private localMinorCenter = new THREE.Vector2(999999, 999999);

  private sceneryGroup = new THREE.Group();
  private sceneryCenter = new THREE.Vector2(999999, 999999);
  private palmTrunkGeo: THREE.CylinderGeometry;
  private palmCrownGeo: THREE.BufferGeometry;
  private houseWallGeo: THREE.BoxGeometry;
  private houseRoofGeo: THREE.ConeGeometry;
  private beaconMeshes = new Map<string, THREE.Mesh>();
  private lighthouseBeam: THREE.Object3D | null = null;

  private routeLineMesh: THREE.Mesh | null = null;
  private checkpointGroup = new THREE.Group();
  private checkpointPositions: THREE.Vector3[] = [];
  private activeRoute: ActiveRouteInfo | null = null;
  private challenge: ChallengeStatus | null = null;
  private challengeStartTime = 0;

  private vehicleId: VehicleId = 'roadster';
  private rig: VehicleRig;
  private pos = new THREE.Vector3(0, 12, 0);
  private yaw = 0;
  private speed = 0;
  private steerAngle = 0;
  private bodyRoll = 0;
  private bodyPitch = 0;
  private camPos = new THREE.Vector3(0, 45, -110);
  private camLook = new THREE.Vector3(0, 8, 0);
  private normalTmp: [number, number, number] = [0, 1, 0];

  private started = false;
  private ready = false;
  private loadingLabel = 'Initializing Goa 3D...';
  private loadingPct = 4;
  private timeOfDay: TimeOfDay = 'sunset';
  private cameraMode: CameraMode = 'chase';
  private flightMode = false;
  private autopilot = false;
  private autopilotIdx = 0;
  private totalDistanceKm = 0;
  private discoveredIds = new Set<string>();
  private toast: string | null = null;
  private toastTimer = 0;

  private keys = new Set<string>();
  private touch = { throttle: 0, steer: 0, boost: false, brake: false };
  private disposed = false;
  private paused = false;
  private rafId = 0;
  private lastFrame = 0;
  private lastHudEmit = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private currentFps = 60;
  private elapsed = 0;
  private lastPlaceCheck = 0;
  private currentNearestRoad = 'Mandovi Promenade';
  private currentNearestPlace = 'Panaji';

  private resizeObserver: ResizeObserver;

  constructor(
    container: HTMLElement,
    callbacks: {
      onHud: (hud: GameHudState) => void;
      onDiscover?: (placeName: string, allIds: string[]) => void;
      onChallengeFinish?: (status: ChallengeStatus, vehicle: VehicleId) => void;
    },
  ) {
    this.container = container;
    this.onHud = callbacks.onHud;
    this.onDiscover = callbacks.onDiscover;
    this.onChallengeFinish = callbacks.onChallengeFinish;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(TIME_PRESETS.sunset.fog, TIME_PRESETS.sunset.fogDensity);

    const w = Math.max(container.clientWidth, 320);
    const h = Math.max(container.clientHeight, 240);
    this.camera = new THREE.PerspectiveCamera(58, w / h, 0.8, 72000);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    // Sky Dome shader
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: new THREE.Color(TIME_PRESETS.sunset.zenith) },
        uHorizon: { value: new THREE.Color(TIME_PRESETS.sunset.horizon) },
        uSunDir: { value: TIME_PRESETS.sunset.sunDir.clone() },
        uSunColor: { value: new THREE.Color(TIME_PRESETS.sunset.sunColor) },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        varying vec3 vWorldDir;
        void main() {
          vec3 d = normalize(vWorldDir);
          float h = clamp(d.y * 1.15, 0.0, 1.0);
          vec3 sky = mix(uHorizon, uZenith, pow(h, 0.55));
          float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
          sky += uSunColor * pow(sunDot, 10.0) * 0.32;
          sky += uSunColor * smoothstep(0.996, 0.9992, sunDot) * 1.2;
          gl_FragColor = vec4(sky, 1.0);
        }
      `,
    });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(52000, 32, 20), this.skyMat);
    skyDome.frustumCulled = false;
    skyDome.name = 'skyDome';
    this.scene.add(skyDome);

    // Lighting
    this.hemiLight = new THREE.HemisphereLight(
      TIME_PRESETS.sunset.hemiSky,
      TIME_PRESETS.sunset.hemiGround,
      TIME_PRESETS.sunset.hemiIntensity,
    );
    this.sunLight = new THREE.DirectionalLight(
      TIME_PRESETS.sunset.sunColor,
      TIME_PRESETS.sunset.sunIntensity,
    );
    this.sunLight.position.copy(TIME_PRESETS.sunset.sunDir).multiplyScalar(12000);
    this.scene.add(this.hemiLight, this.sunLight);

    // Animated Arabian Sea Water Plane
    this.waterMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: TIME_PRESETS.sunset.sunDir.clone() },
        uSunColor: { value: new THREE.Color(TIME_PRESETS.sunset.sunColor) },
        uDeep: { value: new THREE.Color(TIME_PRESETS.sunset.waterDeep) },
        uShallow: { value: new THREE.Color(TIME_PRESETS.sunset.waterShallow) },
        uFogColor: { value: new THREE.Color(TIME_PRESETS.sunset.fog) },
        uFogDensity: { value: TIME_PRESETS.sunset.fogDensity },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        varying vec3 vWorldPos;
        void main() {
          vec2 p = vWorldPos.xz * 0.012;
          float w1 = sin(p.x * 2.1 + uTime * 0.85) * cos(p.y * 1.7 - uTime * 0.6);
          float w2 = sin((p.x + p.y) * 3.2 - uTime * 1.15) * 0.5;
          vec3 n = normalize(vec3((w1 + w2) * 0.08, 1.0, (w1 - w2) * 0.08));
          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float fres = pow(1.0 - max(dot(viewDir, n), 0.0), 3.0);
          float coastBand = smoothstep(-24000.0, 4000.0, vWorldPos.x);
          vec3 col = mix(uDeep, uShallow, coastBand * 0.55 + fres * 0.45);
          vec3 halfV = normalize(normalize(uSunDir) + viewDir);
          float spec = pow(max(dot(n, halfV), 0.0), 96.0);
          col += uSunColor * spec * 1.35;
          float dist = length(cameraPosition - vWorldPos);
          float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
          col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(180000, 220000, 1, 1), this.waterMat);
    waterMesh.rotation.x = -Math.PI / 2;
    waterMesh.position.set(16000, WATER_LEVEL + 0.15, 16000);
    this.scene.add(waterMesh);

    // Reusable low-poly tropical assets
    this.palmTrunkGeo = new THREE.CylinderGeometry(0.28, 0.55, 11, 6);
    this.palmTrunkGeo.translate(0, 5.5, 0);
    this.palmCrownGeo = new THREE.ConeGeometry(4.2, 3.2, 7);
    this.palmCrownGeo.translate(0, 11.2, 0);
    this.houseWallGeo = new THREE.BoxGeometry(9.5, 5.2, 7.5);
    this.houseWallGeo.translate(0, 2.6, 0);
    this.houseRoofGeo = new THREE.ConeGeometry(7.2, 3.6, 4);
    this.houseRoofGeo.rotateY(Math.PI / 4);
    this.houseRoofGeo.translate(0, 7.0, 0);

    this.scene.add(this.sceneryGroup, this.checkpointGroup);

    // Vehicle
    this.rig = buildVehicle(this.vehicleId);
    this.scene.add(this.rig.root);

    this.applyTimeOfDay(this.timeOfDay);
    this.bindEvents();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.initWorld();
    this.lastFrame = performance.now();
    this.loop(this.lastFrame);
  }

  private bindEvents(): void {
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
    const code = e.code;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      e.preventDefault();
    }
    this.keys.add(code);
    if (!this.started) return;
    if (code === 'KeyF') this.toggleFlightMode();
    if (code === 'KeyP') this.toggleAutopilot();
    if (code === 'KeyC') this.cycleCamera();
    if (code === 'KeyR') this.resetToNearestRoad();
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handleResize(): void {
    if (this.disposed) return;
    const w = Math.max(this.container.clientWidth, 320);
    const h = Math.max(this.container.clientHeight, 240);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private async initWorld(): Promise<void> {
    try {
      this.emitHud();
      const world = await loadGoaWorld((label, pct) => {
        this.loadingLabel = label;
        this.loadingPct = pct;
        this.emitHud();
      });
      if (this.disposed) return;
      this.world = world;
      this.featuredLandmarks = getFeaturedLandmarks(world.places);

      this.loadingLabel = 'Sculpting Goa elevation & coastline...';
      this.loadingPct = 82;
      this.emitHud();

      // Load baked Goa terrain texture
      const texLoader = new THREE.TextureLoader();
      const tex = await texLoader.loadAsync(world.meta.dem.texture);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(this.renderer.capabilities.getMaxAnisotropy(), 8);
      this.terrainTex = tex;

      this.buildGlobalTerrain(world, tex);
      this.buildRivers(world);

      this.loadingLabel = 'Laying all 25,000+ Goa highways, bridges & village lanes...';
      this.loadingPct = 92;
      this.emitHud();

      this.buildMajorRoadsMesh(world);
      this.buildMinorRoadsOverview(world);
      this.buildIconicMonuments(world);
      this.buildLandmarkBeacons();

      // Start smoothly in Panaji waterfront overlooking Mandovi & Atal Setu!
      const snap = findNearestRoadSnap(world, 60, -150);
      this.pos.set(snap.x, this.getSurfaceHeight(snap.x, snap.z), snap.z);
      this.yaw = snap.yaw;
      this.currentNearestRoad = snap.name;
      this.camPos.set(snap.x - 160, this.pos.y + 85, snap.z + 210);
      this.camLook.set(snap.x + 120, this.pos.y + 6, snap.z - 220);

      this.updateLocalTerrain(this.pos.x, this.pos.z);
      this.updateLocalMinorRoads(this.pos.x, this.pos.z);
      this.updateSceneryAround(this.pos.x, this.pos.z);

      this.ready = true;
      this.loadingPct = 100;
      this.loadingLabel = 'Ready';
      this.emitHud();
    } catch (err) {
      console.error(err);
      this.loadingLabel = 'Failed to load Goa world data.';
      this.emitHud();
    }
  }

  private getSurfaceHeight(x: number, z: number): number {
    if (!this.world) return 0;
    const bridgeY = this.world.sampleBridgeHeight(x, z);
    const groundY = this.world.sampleHeight(x, z);
    if (bridgeY !== null && bridgeY > groundY - 0.5) return bridgeY + 0.5;
    return groundY;
  }

  private buildGlobalTerrain(world: GoaWorldData, texture: THREE.Texture): void {
    const { xMin, xMax, zMin, zMax } = world.meta.world;
    const segX = 220;
    const segZ = 290;
    const geo = new THREE.PlaneGeometry(xMax - xMin, zMax - zMin, segX, segZ);
    geo.rotateX(-Math.PI / 2);
    const cx = (xMin + xMax) * 0.5;
    const cz = (zMin + zMax) * 0.5;
    geo.translate(cx, 0, cz);

    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i);
      const vz = posAttr.getZ(i);
      const raw = world.sampleRawElev(vx, vz);
      const y = raw <= 0.2 ? -3.5 : world.sampleHeight(vx, vz);
      posAttr.setY(i, y);
    }
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      map: texture,
      roughness: 0.94,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = false;
    this.scene.add(mesh);
  }

  private updateLocalTerrain(cx: number, cz: number): void {
    if (!this.world || !this.terrainTex) return;
    if (this.localTerrainCenter.distanceTo(new THREE.Vector2(cx, cz)) < 1100) return;
    this.localTerrainCenter.set(cx, cz);

    if (this.localTerrainMesh) {
      this.scene.remove(this.localTerrainMesh);
      this.localTerrainMesh.geometry.dispose();
    }

    const { xMin, xMax, zMin, zMax } = this.world.meta.world;
    const geo = new THREE.PlaneGeometry(LOCAL_PATCH_SIZE, LOCAL_PATCH_SIZE, LOCAL_PATCH_SEGS, LOCAL_PATCH_SEGS);
    geo.rotateX(-Math.PI / 2);
    geo.translate(cx, 0, cz);

    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const uvAttr = geo.attributes.uv as THREE.BufferAttribute;
    const half = LOCAL_PATCH_SIZE * 0.5;

    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i);
      const vz = posAttr.getZ(i);
      const u = (vx - xMin) / (xMax - xMin);
      const v = 1.0 - (vz - zMin) / (zMax - zMin);
      uvAttr.setXY(i, Math.max(0, Math.min(1, u)), Math.max(0, Math.min(1, v)));

      const edgeDist = Math.max(Math.abs(vx - cx), Math.abs(vz - cz)) / half;
      const skirtDrop = edgeDist > 0.88 ? ((edgeDist - 0.88) / 0.12) * 3.8 : 0;
      const raw = this.world.sampleRawElev(vx, vz);
      const y = (raw <= 0.2 ? -3.2 : this.world.sampleHeight(vx, vz)) + 0.12 - skirtDrop;
      posAttr.setY(i, y);
    }
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      map: this.terrainTex,
      roughness: 0.92,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    this.localTerrainMesh = new THREE.Mesh(geo, mat);
    this.scene.add(this.localTerrainMesh);
  }

  private buildRivers(world: GoaWorldData): void {
    const verts: number[] = [];
    for (const rv of world.rivers) {
      const p = rv.p;
      const halfW = rv.n.toLowerCase().includes('mandovi') || rv.n.toLowerCase().includes('zuari') ? 45 : 18;
      for (let i = 0; i < p.length - 2; i += 2) {
        const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3];
        const dx = bx - ax, dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 1) continue;
        const nx = (-dz / len) * halfW;
        const nz = (dx / len) * halfW;
        const ya = Math.max(world.sampleHeight(ax, az) + 0.35, WATER_LEVEL + 0.3);
        const yb = Math.max(world.sampleHeight(bx, bz) + 0.35, WATER_LEVEL + 0.3);
        if (ya > 18 && yb > 18) continue; // Skip mountain stream vertices
        verts.push(
          ax - nx, ya, az - nz,
          ax + nx, ya, az + nz,
          bx - nx, yb, bz - nz,
          ax + nx, ya, az + nz,
          bx + nx, yb, bz + nz,
          bx - nx, yb, bz - nz,
        );
      }
    }
    if (!verts.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    const mat = new THREE.MeshBasicMaterial({
      color: 0x26899d,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
    });
    this.scene.add(new THREE.Mesh(geo, mat));
  }

  private buildMajorRoadsMesh(world: GoaWorldData): void {
    // Merge all 3,718 major/secondary/tertiary highways & bridges into 1 fast vertex-colored mesh!
    const positions: number[] = [];
    const colors: number[] = [];
    const pillarMatrices: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();

    const cAsphaltNH = new THREE.Color(0x282d35);
    const cAsphalt = new THREE.Color(0x363b42);
    const cBridgeDeck = new THREE.Color(0x8e969e);
    const cStripe = new THREE.Color(0xe6be5c);
    const cEdge = new THREE.Color(0xd5d8dc);

    const pushQuad = (
      ax: number, ay: number, az: number,
      bx: number, by: number, bz: number,
      nx: number, nz: number,
      w0: number, w1: number,
      col: THREE.Color,
    ) => {
      positions.push(
        ax + nx * w0, ay, az + nz * w0,
        ax + nx * w1, ay, az + nz * w1,
        bx + nx * w0, by, bz + nz * w0,
        ax + nx * w1, ay, az + nz * w1,
        bx + nx * w1, by, bz + nz * w1,
        bx + nx * w0, by, bz + nz * w0,
      );
      for (let k = 0; k < 6; k++) colors.push(col.r, col.g, col.b);
    };

    for (let i = 0; i < world.majorRoads.length; i++) {
      const rd = world.majorRoads[i];
      const p = rd.p;
      const isBridge = rd.b === 1;
      const halfW = rd.c === 0 ? 11 : rd.c === 1 ? 9.5 : rd.c === 2 ? 7.8 : rd.c === 3 ? 6.2 : 4.8;
      const baseCol = isBridge ? cBridgeDeck : rd.c <= 1 ? cAsphaltNH : cAsphalt;
      const deckMinY = rd.c <= 1 ? 15.0 : 10.5;

      for (let j = 0; j < p.length - 2; j += 2) {
        const ax = p[j], az = p[j + 1];
        const bx = p[j + 2], bz = p[j + 3];
        const dx = bx - ax, dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const nx = -dz / len;
        const nz = dx / len;

        const gA = world.sampleHeight(ax, az);
        const gB = world.sampleHeight(bx, bz);
        const ya = isBridge ? Math.max(gA, gB, deckMinY) : gA + 1.15;
        const yb = isBridge ? Math.max(gA, gB, deckMinY) : gB + 1.15;

        // Subtle mid asphalt
        pushQuad(ax, ya, az, bx, yb, bz, nx, nz, -halfW, halfW, baseCol);

        // Edge lines on primary+ roads
        if (rd.c <= 2) {
          pushQuad(ax, ya + 0.14, az, bx, yb + 0.14, bz, nx, nz, -halfW + 0.2, -halfW + 0.75, cEdge);
          pushQuad(ax, ya + 0.14, az, bx, yb + 0.14, bz, nx, nz, halfW - 0.75, halfW - 0.2, cEdge);
          if (rd.c <= 1) {
            pushQuad(ax, ya + 0.16, az, bx, yb + 0.16, bz, nx, nz, -0.35, 0.35, cStripe);
          }
        }

        // Bridge piers over estuaries
        if (isBridge && len > 25 && (gA < 2 || gB < 2)) {
          const steps = Math.max(1, Math.floor(len / 85));
          for (let s = 0; s <= steps; s++) {
            const t = steps === 0 ? 0.5 : s / steps;
            const px = ax + dx * t;
            const pz = az + dz * t;
            if (world.sampleHeight(px, pz) < 2) {
              const py = ya * (1 - t) + yb * t;
              dummy.position.set(px, py * 0.5 - 2, pz);
              dummy.scale.set(2.8, py + 4, 2.8);
              dummy.rotation.set(0, 0, 0);
              dummy.updateMatrix();
              pillarMatrices.push(dummy.matrix.clone());
            }
          }
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.scene.add(new THREE.Mesh(geo, mat));

    if (pillarMatrices.length > 0) {
      const pGeo = new THREE.CylinderGeometry(1, 1.15, 1, 8);
      const pMat = new THREE.MeshStandardMaterial({ color: 0xbac0c7, roughness: 0.85 });
      const inst = new THREE.InstancedMesh(pGeo, pMat, pillarMatrices.length);
      pillarMatrices.forEach((m, idx) => inst.setMatrixAt(idx, m));
      inst.instanceMatrix.needsUpdate = true;
      this.scene.add(inst);
    }
  }

  private buildMinorRoadsOverview(world: GoaWorldData): void {
    // Render ALL 21,505 minor/village/residential routes across Goa in ONE super-fast LineSegments draw call!
    const verts: number[] = [];
    for (let i = 0; i < world.minorRoads.length; i++) {
      const rd = world.minorRoads[i];
      const p = rd.p;
      for (let j = 0; j < p.length - 2; j += 2) {
        const ax = p[j], az = p[j + 1];
        const bx = p[j + 2], bz = p[j + 3];
        const ya = world.sampleHeight(ax, az) + 1.05;
        const yb = world.sampleHeight(bx, bz) + 1.05;
        verts.push(ax, ya, az, bx, yb, bz);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0xc2b8a3,
      transparent: true,
      opacity: 0.52,
    });
    this.scene.add(new THREE.LineSegments(geo, mat));
  }

  private updateLocalMinorRoads(cx: number, cz: number): void {
    if (!this.world) return;
    if (this.localMinorCenter.distanceTo(new THREE.Vector2(cx, cz)) < 650) return;
    this.localMinorCenter.set(cx, cz);

    if (this.localMinorMesh) {
      this.scene.remove(this.localMinorMesh);
      this.localMinorMesh.geometry.dispose();
      this.localMinorMesh = null;
    }

    const verts: number[] = [];
    const r2 = MINOR_STREAM_RADIUS * MINOR_STREAM_RADIUS;
    for (let i = 0; i < this.world.minorRoads.length; i++) {
      const rd = this.world.minorRoads[i];
      const p = rd.p;
      const mx = p[0];
      const mz = p[1];
      if ((mx - cx) ** 2 + (mz - cz) ** 2 > r2 * 1.4) continue;
      const halfW = rd.c === 5 ? 3.5 : 2.8;
      for (let j = 0; j < p.length - 2; j += 2) {
        const ax = p[j], az = p[j + 1];
        const bx = p[j + 2], bz = p[j + 3];
        if ((ax - cx) ** 2 + (az - cz) ** 2 > r2) continue;
        const dx = bx - ax, dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 0.8) continue;
        const nx = (-dz / len) * halfW;
        const nz = (dx / len) * halfW;
        const ya = this.world.sampleHeight(ax, az) + 0.9;
        const yb = this.world.sampleHeight(bx, bz) + 0.9;
        verts.push(
          ax - nx, ya, az - nz,
          ax + nx, ya, az + nz,
          bx - nx, yb, bz - nz,
          ax + nx, ya, az + nz,
          bx + nx, yb, bz + nz,
          bx - nx, yb, bz - nz,
        );
      }
    }
    if (!verts.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    const mat = new THREE.MeshBasicMaterial({
      color: 0x5c5b59,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.localMinorMesh = new THREE.Mesh(geo, mat);
    this.scene.add(this.localMinorMesh);
  }

  private buildIconicMonuments(world: GoaWorldData): void {
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf4efe8, roughness: 0.7 });
    const lateriteMat = new THREE.MeshStandardMaterial({ color: 0xa45136, roughness: 0.92 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xb94a2d, roughness: 0.8 });

    // 1. Atal Setu Cable-Stayed Pylons spanning Mandovi River
    const atal = matchPlace(world.places, 'Atal Setu Bridge');
    if (atal) {
      const bridgeGrp = new THREE.Group();
      for (const offsetZ of [-220, 0, 220]) {
        const pylon = new THREE.Mesh(new THREE.BoxGeometry(5.5, 92, 5.5), whiteMat);
        pylon.position.set(atal.x, 42, atal.z + offsetZ);
        bridgeGrp.add(pylon);
        // Cable fans
        const cableMat = new THREE.LineBasicMaterial({ color: 0xe6edf5 });
        const cablePts: number[] = [];
        for (let k = 1; k <= 6; k++) {
          cablePts.push(atal.x, 86 - k * 3, atal.z + offsetZ, atal.x, 15.5, atal.z + offsetZ + k * 24);
          cablePts.push(atal.x, 86 - k * 3, atal.z + offsetZ, atal.x, 15.5, atal.z + offsetZ - k * 24);
        }
        const cg = new THREE.BufferGeometry();
        cg.setAttribute('position', new THREE.Float32BufferAttribute(cablePts, 3));
        bridgeGrp.add(new THREE.LineSegments(cg, cableMat));
      }
      this.scene.add(bridgeGrp);
    }

    // 2. Fort Aguada Lighthouse with rotating beam
    const aguada = matchPlace(world.places, 'Fort Aguada');
    if (aguada) {
      const y = world.sampleHeight(aguada.x, aguada.z);
      const grp = new THREE.Group();
      grp.position.set(aguada.x, y, aguada.z);
      const wall = new THREE.Mesh(new THREE.BoxGeometry(58, 16, 48), lateriteMat);
      wall.position.y = 8;
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 5.6, 36, 16), whiteMat);
      tower.position.set(0, 26, 0);
      const lantern = new THREE.Mesh(
        new THREE.SphereGeometry(4.2, 12, 12),
        new THREE.MeshBasicMaterial({ color: 0xffe49e }),
      );
      lantern.position.set(0, 46, 0);
      const beam = new THREE.Mesh(
        new THREE.ConeGeometry(18, 220, 14, 1, true),
        new THREE.MeshBasicMaterial({ color: 0xffe394, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false }),
      );
      beam.rotation.z = Math.PI / 2;
      beam.position.set(110, 46, 0);
      this.lighthouseBeam = new THREE.Object3D();
      this.lighthouseBeam.add(beam);
      grp.add(wall, tower, lantern, this.lighthouseBeam);
      this.scene.add(grp);
    }

    // 3. Basilica of Bom Jesus (Old Goa)
    const basilica = matchPlace(world.places, 'Basilica of Bom Jesus');
    if (basilica) {
      const y = world.sampleHeight(basilica.x, basilica.z);
      const g = new THREE.Group();
      g.position.set(basilica.x, y, basilica.z);
      const nave = new THREE.Mesh(new THREE.BoxGeometry(32, 26, 62), lateriteMat);
      nave.position.y = 13;
      const facade = new THREE.Mesh(new THREE.BoxGeometry(36, 38, 8), lateriteMat);
      facade.position.set(0, 19, 32);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(28, 12, 4), roofMat);
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(1, 1, 1.9);
      roof.position.y = 31;
      g.add(nave, facade, roof);
      this.scene.add(g);
    }

    // 4. Other coastal forts (Chapora, Reis Magos, Cabo de Rama, Terekhol)
    for (const fortName of ['Reis Magos Fort', 'Cabo de Rama Fort', 'Terekhol Fort', 'Corjuem Fort']) {
      const f = matchPlace(world.places, fortName);
      if (!f) continue;
      const y = world.sampleHeight(f.x, f.z);
      const fort = new THREE.Mesh(new THREE.BoxGeometry(46, 14, 46), lateriteMat);
      fort.position.set(f.x, y + 6, f.z);
      this.scene.add(fort);
    }

    // 5. Dudhsagar Falls (towering white cascading ribbon in Western Ghats!)
    const falls = matchPlace(world.places, 'Dudhsagar Falls');
    if (falls) {
      const y = world.sampleHeight(falls.x, falls.z);
      const fallGeo = new THREE.PlaneGeometry(42, 310);
      const fallMat = new THREE.MeshBasicMaterial({
        color: 0xeaf6ff,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
      });
      const cascade = new THREE.Mesh(fallGeo, fallMat);
      cascade.position.set(falls.x, y + 120, falls.z);
      cascade.rotation.y = -Math.PI / 2.2;
      this.scene.add(cascade);
    }
  }

  private buildLandmarkBeacons(): void {
    const geo = new THREE.CylinderGeometry(10, 16, 460, 12, 1, true);
    geo.translate(0, 230, 0);
    for (const lm of this.featuredLandmarks) {
      if (!this.world) continue;
      const y = this.world.sampleHeight(lm.x, lm.z);
      const color =
        lm.kind === 'beach' ? 0x14b8a6 : lm.kind === 'fort' ? 0xea580c : lm.kind === 'waterfall' ? 0x38bdf8 : 0xf59e0b;
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(lm.x, y, lm.z);
      this.scene.add(mesh);
      this.beaconMeshes.set(lm.name, mesh);
    }
  }

  private updateSceneryAround(cx: number, cz: number): void {
    if (!this.world) return;
    if (this.sceneryCenter.distanceTo(new THREE.Vector2(cx, cz)) < 480) return;
    this.sceneryCenter.set(cx, cz);

    while (this.sceneryGroup.children.length > 0) {
      this.sceneryGroup.remove(this.sceneryGroup.children[0]);
    }

    const palmMatrices: THREE.Matrix4[] = [];
    const houseMatrices: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();

    const baseCellX = Math.floor(cx / SCENERY_CELL);
    const baseCellZ = Math.floor(cz / SCENERY_CELL);

    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const cellX = baseCellX + dx;
        const cellZ = baseCellZ + dz;
        const rng = seededRand(cellX * 73856093 ^ cellZ * 19349663);

        // Coconut palms on coastal/lowland/forest hills
        for (let i = 0; i < 36; i++) {
          const px = (cellX + rng()) * SCENERY_CELL;
          const pz = (cellZ + rng()) * SCENERY_CELL;
          const raw = this.world.sampleRawElev(px, pz);
          if (raw < 2.2 || raw > 260) continue;
          const py = this.world.sampleHeight(px, pz);
          if (this.world.sampleBridgeHeight(px, pz) !== null) continue;
          const sc = 0.8 + rng() * 0.95;
          dummy.position.set(px, py - 0.5, pz);
          dummy.rotation.set((rng() - 0.5) * 0.14, rng() * Math.PI * 2, (rng() - 0.5) * 0.14);
          dummy.scale.set(sc, sc * (0.9 + rng() * 0.45), sc);
          dummy.updateMatrix();
          palmMatrices.push(dummy.matrix.clone());
        }

        // Goan terracotta-roofed Konkani houses near lowland settlements
        for (let i = 0; i < 12; i++) {
          const px = (cellX + rng()) * SCENERY_CELL;
          const pz = (cellZ + rng()) * SCENERY_CELL;
          const raw = this.world.sampleRawElev(px, pz);
          if (raw < 3.0 || raw > 68) continue;
          const py = this.world.sampleHeight(px, pz);
          if (this.world.sampleBridgeHeight(px, pz) !== null) continue;
          const sc = 0.85 + rng() * 0.7;
          dummy.position.set(px, py - 0.3, pz);
          dummy.rotation.set(0, rng() * Math.PI * 2, 0);
          dummy.scale.set(sc, sc * (0.85 + rng() * 0.5), sc);
          dummy.updateMatrix();
          houseMatrices.push(dummy.matrix.clone());
        }
      }
    }

    if (palmMatrices.length > 0) {
      const trunks = new THREE.InstancedMesh(
        this.palmTrunkGeo,
        new THREE.MeshStandardMaterial({ color: 0x6f523b, roughness: 0.95 }),
        palmMatrices.length,
      );
      const crowns = new THREE.InstancedMesh(
        this.palmCrownGeo,
        new THREE.MeshStandardMaterial({ color: 0x2f7036, roughness: 0.85 }),
        palmMatrices.length,
      );
      palmMatrices.forEach((m, i) => {
        trunks.setMatrixAt(i, m);
        crowns.setMatrixAt(i, m);
      });
      trunks.instanceMatrix.needsUpdate = true;
      crowns.instanceMatrix.needsUpdate = true;
      this.sceneryGroup.add(trunks, crowns);
    }

    if (houseMatrices.length > 0) {
      const walls = new THREE.InstancedMesh(
        this.houseWallGeo,
        new THREE.MeshStandardMaterial({ color: 0xf1e1c6, roughness: 0.88 }),
        houseMatrices.length,
      );
      const roofs = new THREE.InstancedMesh(
        this.houseRoofGeo,
        new THREE.MeshStandardMaterial({ color: 0xb74b2e, roughness: 0.85 }),
        houseMatrices.length,
      );
      houseMatrices.forEach((m, i) => {
        walls.setMatrixAt(i, m);
        roofs.setMatrixAt(i, m);
      });
      walls.instanceMatrix.needsUpdate = true;
      roofs.instanceMatrix.needsUpdate = true;
      this.sceneryGroup.add(walls, roofs);
    }
  }

  private renderActiveRouteRibbon(): void {
    if (this.routeLineMesh) {
      this.scene.remove(this.routeLineMesh);
      this.routeLineMesh.geometry.dispose();
      this.routeLineMesh = null;
    }
    if (!this.world || !this.activeRoute || this.activeRoute.points.length < 2) return;

    const pts = this.activeRoute.points;
    const verts: number[] = [];
    const halfW = 4.2;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      const dx = bx - ax, dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.5) continue;
      const nx = (-dz / len) * halfW;
      const nz = (dx / len) * halfW;
      const ya = this.getSurfaceHeight(ax, az) + 2.8;
      const yb = this.getSurfaceHeight(bx, bz) + 2.8;
      verts.push(
        ax - nx, ya, az - nz,
        ax + nx, ya, az + nz,
        bx - nx, yb, bz - nz,
        ax + nx, ya, az + nz,
        bx + nx, yb, bz + nz,
        bx - nx, yb, bz - nz,
      );
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    const mat = new THREE.MeshBasicMaterial({
      color: 0x14b8a6,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    });
    this.routeLineMesh = new THREE.Mesh(geo, mat);
    this.scene.add(this.routeLineMesh);
  }

  private buildCheckpointsForRoute(route: ActiveRouteInfo, count: number): void {
    while (this.checkpointGroup.children.length > 0) {
      this.checkpointGroup.remove(this.checkpointGroup.children[0]);
    }
    this.checkpointPositions = [];
    if (!this.world || route.points.length < 2) return;

    const total = route.points.length;
    const archGeo = new THREE.TorusGeometry(15, 1.4, 8, 28, Math.PI);
    const activeMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
    const dimMat = new THREE.MeshBasicMaterial({ color: 0x14b8a6, transparent: true, opacity: 0.5 });

    for (let i = 1; i <= count; i++) {
      const idx = Math.min(total - 1, Math.round((i / count) * (total - 1)));
      const [px, pz] = route.points[idx];
      const prevIdx = Math.max(0, idx - 1);
      const [ox, oz] = route.points[prevIdx];
      const yaw = Math.atan2(px - ox, pz - oz);
      const py = this.getSurfaceHeight(px, pz);
      const arch = new THREE.Mesh(archGeo, i === 1 ? activeMat : dimMat);
      arch.position.set(px, py + 0.5, pz);
      arch.rotation.y = yaw;
      this.checkpointGroup.add(arch);
      this.checkpointPositions.push(new THREE.Vector3(px, py, pz));
    }
  }

  public startDriving(): void {
    this.audio.unlock();
    this.started = true;
    this.showToast('WASD / Arrows to drive · Shift Turbo · F Fly · P Auto-Cruise');
    this.emitHud();
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) this.audio.updateEngine(0, false, false);
  }

  public setTouchInput(input: Partial<typeof this.touch>): void {
    Object.assign(this.touch, input);
  }

  public setVehicle(id: VehicleId): void {
    if (this.vehicleId === id) return;
    if (this.challenge && !this.challenge.finished) {
      this.showToast('Finish or clear the challenge before switching vehicles');
      return;
    }
    this.vehicleId = id;
    this.scene.remove(this.rig.root);
    this.rig = buildVehicle(id);
    this.rig.root.position.copy(this.pos);
    this.rig.root.rotation.y = this.yaw;
    this.scene.add(this.rig.root);
    this.applyTimeOfDay(this.timeOfDay);
    this.showToast(`Switched to ${id === 'roadster' ? 'Coastal Roadster' : id === 'scooter' ? 'Goan Scooter' : 'Beach 4x4 SUV'}`);
    this.emitHud();
  }

  public applyTimeOfDay(tod: TimeOfDay): void {
    this.timeOfDay = tod;
    const p = TIME_PRESETS[tod];
    this.skyMat.uniforms.uZenith.value.setHex(p.zenith);
    this.skyMat.uniforms.uHorizon.value.setHex(p.horizon);
    this.skyMat.uniforms.uSunColor.value.setHex(p.sunColor);
    this.skyMat.uniforms.uSunDir.value.copy(p.sunDir);
    this.waterMat.uniforms.uDeep.value.setHex(p.waterDeep);
    this.waterMat.uniforms.uShallow.value.setHex(p.waterShallow);
    this.waterMat.uniforms.uSunColor.value.setHex(p.sunColor);
    this.waterMat.uniforms.uSunDir.value.copy(p.sunDir);
    this.waterMat.uniforms.uFogColor.value.setHex(p.fog);
    this.waterMat.uniforms.uFogDensity.value = p.fogDensity;
    this.sunLight.color.setHex(p.sunColor);
    this.sunLight.intensity = p.sunIntensity;
    this.sunLight.position.copy(p.sunDir).multiplyScalar(12000);
    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity;
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.setHex(p.fog);
      this.scene.fog.density = p.fogDensity;
    }
    this.rig.headlights.forEach((h) => {
      h.intensity = p.headlights;
    });
    this.emitHud();
  }

  public cycleCamera(): void {
    this.cameraMode = this.cameraMode === 'chase' ? 'hood' : this.cameraMode === 'hood' ? 'aerial' : 'chase';
    this.emitHud();
  }

  public toggleFlightMode(): void {
    if (!this.flightMode && this.challenge && !this.challenge.finished) {
      this.showToast('Flight mode is disabled during route challenges');
      return;
    }
    this.flightMode = !this.flightMode;
    if (this.flightMode) {
      this.autopilot = false;
      this.pos.y = Math.max(this.pos.y + 45, 70);
      this.showToast('Drone Flight Mode ON — soar over all of Goa');
    } else {
      this.resetToNearestRoad();
      this.showToast('Driving Mode ON');
    }
    this.emitHud();
  }

  public toggleAutopilot(): void {
    if (!this.activeRoute || this.activeRoute.points.length < 2) {
      this.showToast('Pick a Goa route destination first to start Auto-Cruise');
      return;
    }
    this.autopilot = !this.autopilot;
    if (this.autopilot) {
      this.flightMode = false;
      // Start at closest route vertex
      let bestIdx = 0;
      let bestD = Infinity;
      this.activeRoute.points.forEach(([rx, rz], i) => {
        const d = (rx - this.pos.x) ** 2 + (rz - this.pos.z) ** 2;
        if (d < bestD) {
          bestD = d;
          bestIdx = i;
        }
      });
      this.autopilotIdx = Math.min(this.activeRoute.points.length - 1, bestIdx + 1);
      this.showToast(`Auto-Cruise gliding to ${this.activeRoute.toName}`);
    } else {
      this.showToast('Manual steering resumed');
    }
    this.emitHud();
  }

  public toggleMute(): void {
    this.audio.unlock();
    this.audio.setMuted(!this.audio.isMuted());
    this.emitHud();
  }

  public teleportTo(x: number, z: number, label?: string): void {
    if (!this.world) return;
    const snap = findNearestRoadSnap(this.world, x, z);
    this.pos.set(snap.x, this.getSurfaceHeight(snap.x, snap.z), snap.z);
    this.yaw = snap.yaw;
    this.speed = 0;
    this.autopilot = false;
    this.currentNearestRoad = snap.name;
    this.updateLocalTerrain(this.pos.x, this.pos.z);
    this.updateLocalMinorRoads(this.pos.x, this.pos.z);
    this.updateSceneryAround(this.pos.x, this.pos.z);
    this.showToast(`Arrived at ${label || snap.name}`);
    this.emitHud();
  }

  public resetToNearestRoad(): void {
    if (!this.world) return;
    const snap = findNearestRoadSnap(this.world, this.pos.x, this.pos.z);
    this.pos.set(snap.x, this.getSurfaceHeight(snap.x, snap.z), snap.z);
    this.yaw = snap.yaw;
    this.speed = 0;
    this.currentNearestRoad = snap.name;
    this.emitHud();
  }

  public planRouteTo(destName: string, destX: number, destZ: number): ActiveRouteInfo | null {
    if (!this.world) return null;
    const route = computeGoaRoute(
      this.world,
      this.currentNearestPlace || 'Current Position',
      this.pos.x,
      this.pos.z,
      destName,
      destX,
      destZ,
    );
    this.activeRoute = route;
    this.autopilotIdx = 1;
    this.renderActiveRouteRibbon();
    this.showToast(`Route set: ${destName} (${route.distanceKm.toFixed(1)} km)`);
    this.emitHud();
    return route;
  }

  public loadSavedRoute(route: { fromName: string; fromX: number; fromZ: number; toName: string; toX: number; toZ: number }): void {
    if (!this.world) return;
    this.teleportTo(route.fromX, route.fromZ, route.fromName);
    const computed = computeGoaRoute(
      this.world,
      route.fromName,
      route.fromX,
      route.fromZ,
      route.toName,
      route.toX,
      route.toZ,
    );
    this.activeRoute = computed;
    this.autopilotIdx = 1;
    this.renderActiveRouteRibbon();
    this.emitHud();
  }

  public clearRoute(): void {
    this.activeRoute = null;
    this.challenge = null;
    this.autopilot = false;
    this.renderActiveRouteRibbon();
    while (this.checkpointGroup.children.length > 0) {
      this.checkpointGroup.remove(this.checkpointGroup.children[0]);
    }
    this.emitHud();
  }

  public startChallenge(challengeId: string): void {
    if (!this.world) return;
    const c = ROUTE_CHALLENGES.find((r) => r.id === challengeId);
    if (!c) return;
    const fromP = matchPlace(this.world.places, c.fromQuery);
    const toP = matchPlace(this.world.places, c.toQuery);
    if (!fromP || !toP) return;

    this.started = true;
    this.flightMode = false;
    this.autopilot = false;
    this.teleportTo(fromP.x, fromP.z, fromP.name);
    const route = computeGoaRoute(this.world, fromP.name, fromP.x, fromP.z, toP.name, toP.x, toP.z);
    if (route.points.length >= 2) {
      this.yaw = Math.atan2(route.points[1][0] - route.points[0][0], route.points[1][1] - route.points[0][1]);
    }
    this.activeRoute = route;
    this.renderActiveRouteRibbon();
    this.buildCheckpointsForRoute(route, c.checkpointsCount);
    this.challengeStartTime = performance.now();
    this.challenge = {
      routeId: c.id,
      title: c.title,
      elapsedMs: 0,
      checkpointIndex: 0,
      totalCheckpoints: this.checkpointPositions.length,
      distanceKm: route.distanceKm,
      distanceRemainingKm: route.distanceKm,
      finished: false,
      avgSpeedKmh: 0,
    };
    this.showToast(`Challenge started: ${c.title}!`);
    this.emitHud();
  }

  public hydrateDiscovered(ids: string[], distanceKm: number): void {
    ids.forEach((id) => this.discoveredIds.add(id));
    if (distanceKm > this.totalDistanceKm) this.totalDistanceKm = distanceKm;
  }

  public getWorld(): GoaWorldData | null {
    return this.world;
  }

  public getFeaturedLandmarks(): GoaPlace[] {
    return this.featuredLandmarks;
  }

  private showToast(msg: string): void {
    this.toast = msg;
    this.toastTimer = 3.8;
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const dt = Math.min((now - this.lastFrame) / 1000, 0.05);
    this.lastFrame = now;
    if (this.paused) return;

    this.elapsed += dt;
    this.fpsAccum += dt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.5) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toast = null;
    }

    this.waterMat.uniforms.uTime.value = this.elapsed;
    if (this.lighthouseBeam) this.lighthouseBeam.rotation.y += dt * 0.85;

    if (this.ready && this.world) {
      if (!this.started) {
        // Live cinematic orbit over Panaji & Atal Setu!
        const angle = this.elapsed * 0.12;
        const radius = 580;
        const tx = Math.sin(angle) * radius;
        const tz = Math.cos(angle) * radius - 140;
        this.camera.position.set(tx, 165 + Math.sin(this.elapsed * 0.35) * 18, tz);
        this.camera.lookAt(120, 14, -180);
      } else {
        this.stepSimulation(dt);
      }
    }

    this.renderer.render(this.scene, this.camera);

    if (now - this.lastHudEmit > 90) {
      this.lastHudEmit = now;
      this.emitHud();
    }
  };

  private stepSimulation(dt: number): void {
    if (!this.world) return;

    const fwdKey = this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0;
    const revKey = this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0;
    const leftKey = this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0;
    const rightKey = this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0;
    const boost = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touch.boost;
    const braking = this.keys.has('Space') || this.touch.brake;

    let throttle = fwdKey - revKey + this.touch.throttle;
    throttle = Math.max(-1, Math.min(1, throttle));
    let steerInput = leftKey - rightKey + this.touch.steer;
    steerInput = Math.max(-1, Math.min(1, steerInput));

    if (this.flightMode) {
      const flySpeed = (boost ? 680 : 210) * dt;
      this.yaw += steerInput * 1.65 * dt;
      this.pos.x += Math.sin(this.yaw) * throttle * flySpeed;
      this.pos.z += Math.cos(this.yaw) * throttle * flySpeed;
      if (this.keys.has('KeyE') || this.keys.has('Space')) this.pos.y += 140 * dt;
      if (this.keys.has('KeyQ')) this.pos.y -= 140 * dt;
      const minY = this.getSurfaceHeight(this.pos.x, this.pos.z) + 8;
      this.pos.y = Math.max(minY, Math.min(1900, this.pos.y));
      this.speed = Math.abs(throttle) * (boost ? 188 : 58);
      this.audio.updateEngine(0.2, false, false);
    } else {
      // Optional Autopilot along exact real Goa OSM route!
      if (this.autopilot && this.activeRoute && this.activeRoute.points.length > 1) {
        if (Math.abs(steerInput) > 0.1 || Math.abs(throttle) > 0.1) {
          this.autopilot = false;
        } else {
          const target = this.activeRoute.points[this.autopilotIdx];
          if (target) {
            const dx = target[0] - this.pos.x;
            const dz = target[1] - this.pos.z;
            const d = Math.hypot(dx, dz);
            if (d < 42 && this.autopilotIdx < this.activeRoute.points.length - 1) {
              this.autopilotIdx++;
            } else if (d < 28) {
              this.autopilot = false;
              this.speed *= 0.2;
              this.showToast(`Arrived at ${this.activeRoute.toName}!`);
            }
            const targetYaw = Math.atan2(dx, dz);
            let diff = targetYaw - this.yaw;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            steerInput = Math.max(-1, Math.min(1, diff * 2.4));
            throttle = Math.abs(diff) > 0.9 ? 0.35 : 0.78;
          }
        }
      }

      const maxV = this.rig.maxSpeed * (boost ? this.rig.boostMult : 1.0);
      if (throttle > 0) {
        this.speed += this.rig.accel * (boost ? 1.65 : 1.0) * throttle * dt;
      } else if (throttle < 0) {
        this.speed += this.rig.accel * 1.15 * throttle * dt;
      } else {
        this.speed *= Math.exp(-1.8 * dt);
      }
      if (braking) this.speed *= Math.exp(-5.0 * dt);
      this.speed = Math.max(-maxV * 0.35, Math.min(maxV, this.speed));

      const speedFactor = Math.min(1, Math.abs(this.speed) / 14);
      const revSign = this.speed >= 0 ? 1 : -1;
      const steerRate = this.rig.turnRate * (braking ? 1.35 : 1.0) * (1 - Math.min(0.45, Math.abs(this.speed) / 160));
      this.yaw += steerInput * steerRate * speedFactor * revSign * dt;

      const prevX = this.pos.x;
      const prevZ = this.pos.z;
      const nextX = prevX + Math.sin(this.yaw) * this.speed * dt;
      const nextZ = prevZ + Math.cos(this.yaw) * this.speed * dt;

      // Clamp to Goa world boundaries
      const { xMin, xMax, zMin, zMax } = this.world.meta.world;
      const cx = Math.max(xMin + 80, Math.min(xMax - 80, nextX));
      const cz = Math.max(zMin + 80, Math.min(zMax - 80, nextZ));

      // Gentle sea boundary bounce if not on a bridge!
      const rawNext = this.world.sampleRawElev(cx, cz);
      const bridgeY = this.world.sampleBridgeHeight(cx, cz);
      if (rawNext <= -1.2 && bridgeY === null) {
        this.speed *= -0.25;
      } else {
        const movedM = Math.hypot(cx - prevX, cz - prevZ);
        this.totalDistanceKm += movedM / 1000;
        this.pos.x = cx;
        this.pos.z = cz;
      }

      const groundY = this.getSurfaceHeight(this.pos.x, this.pos.z);
      this.pos.y += (groundY + this.rig.rideHeight - this.pos.y) * Math.min(1, dt * 16);

      // Terrain pitch & banking roll
      this.world.sampleNormal(this.pos.x, this.pos.z, this.normalTmp);
      const fx = Math.sin(this.yaw);
      const fz = Math.cos(this.yaw);
      const slopeFwd = -(this.normalTmp[0] * fx + this.normalTmp[2] * fz);
      this.bodyPitch += (slopeFwd * 0.65 - this.bodyPitch) * Math.min(1, dt * 8);
      const targetRoll = -steerInput * Math.min(1, Math.abs(this.speed) / 45) * (this.vehicleId === 'scooter' ? 0.36 : 0.14);
      this.bodyRoll += (targetRoll - this.bodyRoll) * Math.min(1, dt * 9);

      this.steerAngle += (steerInput * 0.45 - this.steerAngle) * Math.min(1, dt * 12);
      this.rig.brakeLights.emissiveIntensity = braking || throttle < 0 ? 2.4 : 0.35;

      // Spin wheels
      for (let i = 0; i < this.rig.wheels.length; i++) {
        this.rig.wheels[i].rotation.x += (this.speed * dt) / 0.45;
      }

      this.audio.updateEngine(Math.abs(this.speed) / this.rig.maxSpeed, boost && throttle > 0, true);
    }

    // Update vehicle transform
    this.rig.root.position.copy(this.pos);
    this.rig.root.rotation.set(this.bodyPitch, this.yaw, 0, 'YXZ');
    this.rig.bodyTilt.rotation.z = this.bodyRoll;
    this.rig.root.visible = this.cameraMode !== 'hood' && !this.flightMode;

    // Stream local terrain, village roads & scenery around player
    this.updateLocalTerrain(this.pos.x, this.pos.z);
    this.updateLocalMinorRoads(this.pos.x, this.pos.z);
    this.updateSceneryAround(this.pos.x, this.pos.z);

    // Camera follow
    const fovTarget = this.flightMode ? 62 : 56 + Math.min(14, (Math.abs(this.speed) / 110) * 14);
    this.camera.fov += (fovTarget - this.camera.fov) * Math.min(1, dt * 6);
    this.camera.updateProjectionMatrix();

    if (this.flightMode) {
      this.camera.position.set(this.pos.x, this.pos.y, this.pos.z);
      const lookX = this.pos.x + Math.sin(this.yaw) * 120;
      const lookZ = this.pos.z + Math.cos(this.yaw) * 120;
      this.camera.lookAt(lookX, this.pos.y - 26, lookZ);
    } else if (this.cameraMode === 'hood') {
      const lx = this.pos.x + Math.sin(this.yaw) * 1.4;
      const lz = this.pos.z + Math.cos(this.yaw) * 1.4;
      this.camera.position.set(lx, this.pos.y + 2.8, lz);
      this.camera.lookAt(this.pos.x + Math.sin(this.yaw) * 80, this.pos.y + 2.0, this.pos.z + Math.cos(this.yaw) * 80);
    } else if (this.cameraMode === 'aerial') {
      const dist = 165;
      const targetCam = new THREE.Vector3(
        this.pos.x - Math.sin(this.yaw) * dist,
        this.pos.y + 135,
        this.pos.z - Math.cos(this.yaw) * dist,
      );
      this.camPos.lerp(targetCam, Math.min(1, dt * 5));
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.pos.x, this.pos.y + 2, this.pos.z);
    } else {
      const back = 19 + Math.min(7, Math.abs(this.speed) * 0.08);
      const desired = new THREE.Vector3(
        this.pos.x - Math.sin(this.yaw) * back,
        this.pos.y + 7.2,
        this.pos.z - Math.cos(this.yaw) * back,
      );
      const terrainUnderCam = this.getSurfaceHeight(desired.x, desired.z) + 3.2;
      if (desired.y < terrainUnderCam) desired.y = terrainUnderCam;
      this.camPos.lerp(desired, Math.min(1, dt * 7.5));
      const lookDesired = new THREE.Vector3(
        this.pos.x + Math.sin(this.yaw) * 24,
        this.pos.y + 2.2,
        this.pos.z + Math.cos(this.yaw) * 24,
      );
      this.camLook.lerp(lookDesired, Math.min(1, dt * 10));
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
    }

    // Periodic landmark discovery & challenge checkpoints
    if (this.elapsed - this.lastPlaceCheck > 0.35) {
      this.lastPlaceCheck = this.elapsed;
      this.checkLandmarksAndPlace();
    }
    this.checkChallengeProgress();
  }

  private checkLandmarksAndPlace(): void {
    if (!this.world) return;
    let bestP: GoaPlace | null = null;
    let bestD = Infinity;
    for (const p of this.world.places) {
      const d = Math.hypot(p.x - this.pos.x, p.z - this.pos.z);
      if (d < bestD) {
        bestD = d;
        bestP = p;
      }
    }
    if (bestP) this.currentNearestPlace = bestP.name;

    for (const lm of this.featuredLandmarks) {
      if (this.discoveredIds.has(lm.name)) continue;
      if (Math.hypot(lm.x - this.pos.x, lm.z - this.pos.z) < 420) {
        this.discoveredIds.add(lm.name);
        const beacon = this.beaconMeshes.get(lm.name);
        if (beacon) beacon.visible = false;
        this.audio.playChime('discover');
        this.showToast(`Discovered ${lm.name}!`);
        this.onDiscover?.(lm.name, Array.from(this.discoveredIds));
      }
    }
  }

  private checkChallengeProgress(): void {
    if (!this.challenge || this.challenge.finished) return;
    const elapsedMs = performance.now() - this.challengeStartTime;
    this.challenge.elapsedMs = elapsedMs;

    const cp = this.checkpointPositions[this.challenge.checkpointIndex];
    if (cp) {
      const distToCp = Math.hypot(cp.x - this.pos.x, cp.z - this.pos.z);
      this.challenge.distanceRemainingKm = distToCp / 1000;
      if (distToCp < 55) {
        this.challenge.checkpointIndex++;
        if (this.checkpointGroup.children[this.challenge.checkpointIndex - 1]) {
          this.checkpointGroup.children[this.challenge.checkpointIndex - 1].visible = false;
        }
        if (this.challenge.checkpointIndex >= this.challenge.totalCheckpoints) {
          this.challenge.finished = true;
          const totalKm = this.challenge.distanceKm;
          this.challenge.avgSpeedKmh = totalKm / Math.max(elapsedMs / 3600000, 0.001);
          this.challenge.distanceRemainingKm = 0;
          this.audio.playChime('finish');
          this.showToast(`Finished ${this.challenge.title}!`);
          this.onChallengeFinish?.({ ...this.challenge }, this.vehicleId);
        } else {
          const nextArch = this.checkpointGroup.children[this.challenge.checkpointIndex] as THREE.Mesh | undefined;
          if (nextArch) nextArch.material = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
          this.audio.playChime('checkpoint');
          this.showToast(`Checkpoint ${this.challenge.checkpointIndex}/${this.challenge.totalCheckpoints}`);
        }
      }
    }
  }

  private emitHud(): void {
    const ll = this.world ? this.world.worldToLatLon(this.pos.x, this.pos.z) : { lat: 15.4989, lon: 73.8278 };
    const elev = this.world ? Math.max(0, this.world.sampleRawElev(this.pos.x, this.pos.z)) : 0;
    const deg = ((this.yaw * 180) / Math.PI + 360) % 360;

    this.onHud({
      ready: this.ready,
      started: this.started,
      loadingLabel: this.loadingLabel,
      loadingPct: this.loadingPct,
      speedKmh: Math.round(Math.abs(this.speed) * 2.15), // arcade-calibrated Goa cruiser speedometer
      headingDeg: Math.round(deg),
      elevationM: Math.round(elev),
      x: this.pos.x,
      z: this.pos.z,
      lat: ll.lat,
      lon: ll.lon,
      nearestRoad: this.currentNearestRoad,
      nearestPlace: this.currentNearestPlace,
      vehicle: this.vehicleId,
      timeOfDay: this.timeOfDay,
      cameraMode: this.cameraMode,
      mapStyle: 'terrain',
      flightMode: this.flightMode,
      autopilot: this.autopilot,
      muted: this.audio.isMuted(),
      totalDistanceKm: this.totalDistanceKm,
      discoveredIds: Array.from(this.discoveredIds),
      activeRoute: this.activeRoute,
      challenge: this.challenge ? { ...this.challenge } : null,
      toast: this.toast,
      fps: this.currentFps,
      majorRoadCount: this.world?.majorRoads.length ?? 0,
      minorRoadCount: this.world?.minorRoads.length ?? 0,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.resizeObserver.disconnect();
    this.audio.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
