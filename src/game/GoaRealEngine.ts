import {
  Map as MapLibreMap,
  MercatorCoordinate,
  setWorkerUrl,
  type CustomLayerInterface,
  type CustomRenderMethodInput,
  type GeoJSONSource,
  type MapOptions,
  type StyleSpecification,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  type GoaWorldData,
  computeGoaRoute,
  findNearestRoadSnap,
  loadGoaWorld,
} from './goaData';
import { buildVehicle, type VehicleRig } from './vehicles';
import { loadGoaLandmarks3D, type GoaLandmarksController } from './goaLandmarks3D';
import { CoastalAudio } from './audio';
import { getFeaturedLandmarks, matchPlace, ROUTE_CHALLENGES } from './challenges';
import type {
  ActiveRouteInfo,
  CameraMode,
  ChallengeStatus,
  GameHudState,
  GoaPlace,
  MapStyleMode,
  TimeOfDay,
  VehicleId,
} from '../types/goa';

setWorkerUrl('/workers/maplibre-gl-worker.mjs');

const TERRAIN_EXAGGERATION = 1.45;
const INITIAL_LNG = 73.8336;
const INITIAL_LAT = 15.5016;

interface SkyPreset {
  skyColor: string;
  horizonColor: string;
  fogColor: string;
  atmosphereBlend: number;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  satBrightnessMax: number;
  satSaturation: number;
  satContrast: number;
}

const SKY_PRESETS: Record<TimeOfDay, SkyPreset> = {
  sunset: {
    skyColor: '#1f4f7c',
    horizonColor: '#f3aa71',
    fogColor: '#eab389',
    atmosphereBlend: 0.72,
    sunColor: 0xffc88a,
    sunIntensity: 2.5,
    hemiSky: 0xffd7a8,
    hemiGround: 0x3b483a,
    hemiIntensity: 1.15,
    satBrightnessMax: 0.96,
    satSaturation: 0.08,
    satContrast: 0.08,
  },
  noon: {
    skyColor: '#2677bd',
    horizonColor: '#c3e5f5',
    fogColor: '#cbe4ef',
    atmosphereBlend: 0.58,
    sunColor: 0xfff8ea,
    sunIntensity: 2.65,
    hemiSky: 0xd9efff,
    hemiGround: 0x4c5c44,
    hemiIntensity: 1.35,
    satBrightnessMax: 1.0,
    satSaturation: 0.06,
    satContrast: 0.05,
  },
  dawn: {
    skyColor: '#2e4a73',
    horizonColor: '#f4c7b4',
    fogColor: '#e4cabf',
    atmosphereBlend: 0.74,
    sunColor: 0xffdfbe,
    sunIntensity: 1.95,
    hemiSky: 0xe6d2df,
    hemiGround: 0x334036,
    hemiIntensity: 1.05,
    satBrightnessMax: 0.88,
    satSaturation: -0.05,
    satContrast: 0.04,
  },
  night: {
    skyColor: '#061120',
    horizonColor: '#16304d',
    fogColor: '#102236',
    atmosphereBlend: 0.8,
    sunColor: 0x9ec5f8,
    sunIntensity: 0.85,
    hemiSky: 0x2d4e73,
    hemiGround: 0x0f1822,
    hemiIntensity: 0.75,
    satBrightnessMax: 0.42,
    satSaturation: -0.22,
    satContrast: 0.16,
  },
};

function buildRealGoaStyle(): StyleSpecification {
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      dem: {
        type: 'raster-dem',
        tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
        tileSize: 256,
        maxzoom: 15,
        encoding: 'terrarium',
        attribution: 'Elevation © AWS Open Data',
      },
      satellite: {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 16,
        attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
      },
      topo: {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 16,
        attribution: 'Terrain © Esri, USGS, OpenStreetMap',
      },
      openmaptiles: {
        type: 'vector',
        url: 'https://tiles.openfreemap.org/planet',
        attribution: '© OpenStreetMap contributors · OpenFreeMap',
      },
    },
    terrain: {
      source: 'dem',
      exaggeration: TERRAIN_EXAGGERATION,
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': '#0b2234' },
      },
      {
        id: 'satellite-base',
        type: 'raster',
        source: 'satellite',
        layout: { visibility: 'visible' },
        paint: {
          'raster-brightness-max': 0.96,
          'raster-saturation': 0.08,
          'raster-contrast': 0.08,
        },
      },
      {
        id: 'topo-base',
        type: 'raster',
        source: 'topo',
        layout: { visibility: 'none' },
        paint: {
          'raster-brightness-max': 0.96,
          'raster-contrast': 0.08,
        },
      },
      {
        id: 'vector-land-bg',
        type: 'background',
        layout: { visibility: 'none' },
        paint: { 'background-color': '#e9e5dc' },
      },
      {
        id: 'vector-landuse-park',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        layout: { visibility: 'none' },
        filter: ['in', 'class', 'wood', 'grass', 'farmland'],
        paint: { 'fill-color': '#c7ddb4', 'fill-opacity': 0.85 },
      },
      {
        id: 'vector-sand',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        layout: { visibility: 'none' },
        filter: ['==', 'class', 'sand'],
        paint: { 'fill-color': '#efe0b8' },
      },
      {
        id: 'vector-water',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'water',
        layout: { visibility: 'none' },
        paint: { 'fill-color': '#4da3c4' },
      },
      {
        id: 'hillshade-relief',
        type: 'hillshade',
        source: 'dem',
        layout: { visibility: 'none' },
        paint: {
          'hillshade-exaggeration': 0.55,
          'hillshade-shadow-color': '#2b3e4c',
          'hillshade-highlight-color': '#fff6e5',
          'hillshade-illumination-direction': 250,
        },
      },
      {
        id: 'vector-roads-minor',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
        filter: ['in', 'class', 'minor', 'service', 'tertiary'],
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.8, 15, 3.2, 18, 9.5],
        },
      },
      {
        id: 'vector-roads-major',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
        filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary'],
        paint: {
          'line-color': [
            'match',
            ['get', 'class'],
            ['motorway', 'trunk'],
            '#f3c36e',
            'primary',
            '#f8dfa6',
            '#ffffff',
          ],
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.5, 14, 4.5, 18, 15],
        },
      },
      {
        id: 'buildings-3d',
        type: 'fill-extrusion',
        source: 'openmaptiles',
        'source-layer': 'building',
        minzoom: 13.5,
        filter: ['!', ['has', 'hide_3d']],
        paint: {
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 6],
          'fill-extrusion-color': [
            'interpolate',
            ['linear'],
            ['coalesce', ['get', 'render_height'], 6],
            0, '#e8c4a6',
            6, '#eddcc4',
            12, '#e2c99c',
            22, '#d8c9ba',
            36, '#cbd5e1',
          ],
          'fill-extrusion-vertical-gradient': true,
          'fill-extrusion-opacity': 0.24,
        },
      },
      {
        id: 'road-labels',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'transportation_name',
        minzoom: 12.5,
        layout: {
          'symbol-placement': 'line',
          'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': 11,
        },
        paint: {
          'text-color': '#ffffff',
          'text-halo-color': 'rgba(10, 22, 30, 0.85)',
          'text-halo-width': 1.6,
        },
      },
      {
        id: 'place-labels',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        minzoom: 9,
        maxzoom: 16,
        filter: ['in', 'class', 'city', 'town', 'village', 'suburb'],
        layout: {
          'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['match', ['get', 'class'], 'city', 16, 'town', 13, 11],
        },
        paint: {
          'text-color': '#fff8ec',
          'text-halo-color': 'rgba(8, 18, 26, 0.9)',
          'text-halo-width': 2.0,
        },
      },
    ],
  };
}

export class GoaRealEngine {
  private container: HTMLElement;
  private onHud: (hud: GameHudState) => void;
  private onChallengeFinish?: (status: ChallengeStatus, vehicle: VehicleId) => void;

  private map: MapLibreMap | null = null;
  private mapLoaded = false;
  private styleMode: MapStyleMode = 'satellite';
  private timeOfDay: TimeOfDay = 'sunset';
  private cameraMode: CameraMode = 'chase';

  private world: GoaWorldData | null = null;
  private featuredLandmarks: GoaPlace[] = [];
  private audio = new CoastalAudio();

  // Three.js vehicle scene embedded natively inside MapLibre WebGL context!
  private threeScene = new THREE.Scene();
  private threeCamera = new THREE.Camera();
  private threeRenderer: THREE.WebGLRenderer | null = null;
  private envMapRT: THREE.WebGLRenderTarget | null = null;
  private landmarks3D: GoaLandmarksController | null = null;
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private vehicleId: VehicleId = 'roadster';
  private rig: VehicleRig;

  // Vehicle state in world meters (exact Goa projection centered on Panaji)
  private pos = new THREE.Vector3(0, 0, 0);
  private altM = 8;
  private yaw = 0; // 0 = North (-Z in world), +PI/2 = East (+X in world)
  private speed = 0;
  private bodyRoll = 0;
  private bodyPitch = 0;
  private steerAngle = 0;

  private started = false;
  private ready = false;
  private loadingLabel = 'Loading real Goa satellite & road graph...';
  private loadingPct = 10;
  private flightMode = false;
  private autopilot = false;
  private autopilotIdx = 0;
  private totalDistanceKm = 0;
  private discoveredIds = new Set<string>();
  private toast: string | null = null;
  private toastTimer = 0;
  private currentNearestRoad = 'Mandovi Promenade';
  private currentNearestPlace = 'Panaji';

  private activeRoute: ActiveRouteInfo | null = null;
  private challenge: ChallengeStatus | null = null;
  private checkpointCoords: Array<{ x: number; z: number; lng: number; lat: number }> = [];
  private challengeStartTime = 0;

  private keys = new Set<string>();
  private touch = { throttle: 0, steer: 0, boost: false, brake: false };
  private paused = false;
  private disposed = false;
  private rafId = 0;
  private lastFrame = 0;
  private lastHudEmit = 0;
  private lastPlaceCheck = 0;
  private lastCamKey = '';
  private lastAnimRepaint = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private currentFps = 60;
  private elapsed = 0;

  private modelMatrix = new THREE.Matrix4();
  private projMatrix = new THREE.Matrix4();
  private rotXMat = new THREE.Matrix4().makeRotationX(Math.PI / 2);
  private rotYMat = new THREE.Matrix4();
  private tiltMat = new THREE.Matrix4();
  private scaleMat = new THREE.Matrix4();
  private transMat = new THREE.Matrix4();

  constructor(
    container: HTMLElement,
    callbacks: {
      onHud: (hud: GameHudState) => void;
      onChallengeFinish?: (status: ChallengeStatus, vehicle: VehicleId) => void;
    },
  ) {
    this.container = container;
    this.onHud = callbacks.onHud;
    this.onChallengeFinish = callbacks.onChallengeFinish;

    this.hemiLight = new THREE.HemisphereLight(
      SKY_PRESETS.sunset.hemiSky,
      SKY_PRESETS.sunset.hemiGround,
      SKY_PRESETS.sunset.hemiIntensity,
    );
    this.sunLight = new THREE.DirectionalLight(
      SKY_PRESETS.sunset.sunColor,
      SKY_PRESETS.sunset.sunIntensity,
    );
    this.sunLight.position.set(-40, 65, 30);
    this.threeScene.add(this.hemiLight, this.sunLight);

    this.rig = buildVehicle(this.vehicleId, () => this.map?.triggerRepaint());
    this.threeScene.add(this.rig.root);

    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);

    this.init();
    this.lastFrame = performance.now();
    this.loop(this.lastFrame);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
    this.keys.add(e.code);
    if (!this.started) return;
    if (e.code === 'KeyF') this.toggleFlightMode();
    if (e.code === 'KeyP') this.toggleAutopilot();
    if (e.code === 'KeyC') this.cycleCamera();
    if (e.code === 'KeyR') this.resetToNearestRoad();
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private async init(): Promise<void> {
    try {
      this.emitHud();

      // Create MapLibre GL JS 6 real-world 3D map immediately so satellite tiles stream in parallel!
      const map = new MapLibreMap({
        container: this.container,
        style: buildRealGoaStyle(),
        center: [INITIAL_LNG, INITIAL_LAT],
        zoom: 15.1,
        pitch: 68,
        bearing: -38,
        maxPitch: 82,
        attributionControl: { compact: true },
        canvasContextAttributes: { antialias: true },
      } as MapOptions);
      this.map = map;

      map.on('style.load', () => {
        if (this.disposed) return;
        this.mapLoaded = true;
        this.addDynamicMapLayers(map);
        this.addThreeLayers(map);
        this.applyTimeOfDay(this.timeOfDay);
        this.setMapStyle(this.styleMode);
        this.syncLandmarkLayer();
        this.syncRouteLayer();
        this.syncCheckpointLayer();
        this.configureInteractionForMode();
      });

      const world = await loadGoaWorld((label, pct) => {
        this.loadingLabel = label;
        this.loadingPct = pct;
        this.emitHud();
      });
      if (this.disposed) return;
      this.world = world;
      this.featuredLandmarks = getFeaturedLandmarks(world.places);

      // Load real-life architectural 3D bridges (Atal Setu, New Zuari, Mandovi, etc.) + monuments in 1 scene!
      loadGoaLandmarks3D(world.places, (lat, lon) => {
        const wp = world.latLonToWorld(lat, lon);
        return world.sampleHeight(wp.x, wp.z);
      })
        .then((ctrl) => {
          if (this.disposed) {
            ctrl.dispose();
            return;
          }
          if (this.envMapRT) {
            ctrl.scene.environment = this.envMapRT.texture;
          }
          this.landmarks3D = ctrl;
          this.map?.triggerRepaint();
        })
        .catch((err) => console.warn('3D landmarks load error:', err));

      // Spawn cleanly on the open Panaji Mandovi waterfront road looking straight toward Atal Setu!
      const wf = world.latLonToWorld(15.5005, 73.8322);
      const snap = findNearestRoadSnap(world, wf.x, wf.z);
      this.pos.set(snap.x, 0, snap.z);
      // Orient toward Atal Setu crossing over the Mandovi River for a dramatic opening shot!
      this.yaw = Math.atan2(Math.sin(snap.yaw), -Math.cos(snap.yaw));
      this.currentNearestRoad = snap.name;
      this.altM = this.computeAltitudeM(this.pos.x, this.pos.z);

      this.syncLandmarkLayer();
      this.ready = true;
      this.loadingPct = 100;
      this.loadingLabel = 'Ready';
      this.emitHud();
    } catch (err) {
      console.error('GoaRealEngine init error:', err);
      this.loadingLabel = 'Failed to initialize real Goa 3D map.';
      this.emitHud();
    }
  }

  private addDynamicMapLayers(map: MapLibreMap): void {
    map.addSource('active-route', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
    map.addLayer({
      id: 'active-route-glow',
      type: 'line',
      source: 'active-route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#14b8a6', 'line-width': 14, 'line-opacity': 0.35, 'line-blur': 6 },
    });
    map.addLayer({
      id: 'active-route-line',
      type: 'line',
      source: 'active-route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#2dd4bf', 'line-width': 5.5, 'line-opacity': 0.96 },
    });

    map.addSource('checkpoints', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
    map.addLayer({
      id: 'checkpoints-ring',
      type: 'circle',
      source: 'checkpoints',
      paint: {
        'circle-radius': ['case', ['get', 'active'], 16, 10],
        'circle-color': ['case', ['get', 'active'], '#f59e0b', '#14b8a6'],
        'circle-opacity': ['case', ['get', 'active'], 0.85, 0.45],
        'circle-stroke-width': 2.5,
        'circle-stroke-color': '#ffffff',
      },
    });

    map.addSource('landmarks', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
    map.addLayer(
      {
        id: 'landmarks-dot',
        type: 'circle',
        source: 'landmarks',
        paint: {
          'circle-radius': 5,
          'circle-color': ['case', ['get', 'discovered'], '#14b8a6', '#f59e0b'],
          'circle-stroke-width': 1.5,
          'circle-stroke-color': '#0b1922',
        },
      },
      map.getLayer('place-labels') ? 'place-labels' : undefined,
    );
  }

  private ensureThreeRenderer(mlMap: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    if (this.threeRenderer) return;
    const renderer = new THREE.WebGLRenderer({
      canvas: mlMap.getCanvas(),
      context: gl,
      antialias: true,
    });
    renderer.autoClear = false;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    this.threeRenderer = renderer;

    // Safely generate PBR environment reflections while preserving MapLibre's active FBO/viewport/scissor!
    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const prevViewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
    const prevScissorTest = gl.getParameter(gl.SCISSOR_TEST) as boolean;
    const prevScissorBox = gl.getParameter(gl.SCISSOR_BOX) as Int32Array;
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
      const roomEnv = new RoomEnvironment();
      this.envMapRT = pmrem.fromScene(roomEnv, 0.04);
      roomEnv.dispose();
      pmrem.dispose();
      this.threeScene.environment = this.envMapRT.texture;
      if (this.landmarks3D) {
        this.landmarks3D.scene.environment = this.envMapRT.texture;
      }
    } catch (err) {
      console.warn('PMREM environment map skipped:', err);
    } finally {
      renderer.setRenderTarget(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
      gl.viewport(prevViewport[0], prevViewport[1], prevViewport[2], prevViewport[3]);
      if (prevScissorTest) gl.enable(gl.SCISSOR_TEST);
      else gl.disable(gl.SCISSOR_TEST);
      gl.scissor(prevScissorBox[0], prevScissorBox[1], prevScissorBox[2], prevScissorBox[3]);
      renderer.resetState();
    }
  }

  private addThreeLayers(map: MapLibreMap): void {
    const landmarksLayer: CustomLayerInterface = {
      id: 'goa-landmarks-3d',
      type: 'custom',
      renderingMode: '3d',
      onAdd: (mlMap, gl) => {
        this.ensureThreeRenderer(mlMap, gl);
      },
      render: (_gl, options: CustomRenderMethodInput) => {
        if (!this.threeRenderer || !this.landmarks3D) return;
        const lm = this.landmarks3D;
        const merc = MercatorCoordinate.fromLngLat([lm.lng, lm.lat], lm.altM);
        const meterScale = merc.meterInMercatorCoordinateUnits();
        this.transMat.makeTranslation(merc.x, merc.y, merc.z);
        this.scaleMat.makeScale(meterScale, meterScale, meterScale);
        this.modelMatrix.copy(this.transMat).multiply(this.scaleMat).multiply(this.rotXMat);

        this.projMatrix.fromArray(options.defaultProjectionData.mainMatrix as ArrayLike<number>);
        this.threeCamera.matrixWorld.identity();
        this.threeCamera.matrixWorldInverse.identity();
        this.threeCamera.projectionMatrix.copy(this.projMatrix).multiply(this.modelMatrix);
        this.threeCamera.projectionMatrixInverse.copy(this.threeCamera.projectionMatrix).invert();

        this.threeRenderer.resetState();
        this.threeRenderer.render(lm.scene, this.threeCamera);
      },
    };

    const vehicleLayer: CustomLayerInterface = {
      id: 'goa-vehicle-3d',
      type: 'custom',
      renderingMode: '3d',
      onAdd: (mlMap, gl) => {
        this.ensureThreeRenderer(mlMap, gl);
      },
      render: (_gl, options: CustomRenderMethodInput) => {
        if (!this.threeRenderer || !this.world || !this.started) return;
        const { lat, lon } = this.world.worldToLatLon(this.pos.x, this.pos.z);
        const merc = MercatorCoordinate.fromLngLat([lon, lat], this.altM);
        const meterScale = merc.meterInMercatorCoordinateUnits() * 1.45;

        // Exact Mercator transform:
        // Three.js +Y = Up -> Mercator +Z; Three.js +Z = Forward -> Mercator -Y (North, yaw=0)
        // Bearing clockwise from North: yaw = +PI/2 -> East (+X)
        this.transMat.makeTranslation(merc.x, merc.y, merc.z);
        this.scaleMat.makeScale(meterScale, meterScale, meterScale);
        this.rotYMat.makeRotationY(this.yaw);
        this.tiltMat.makeRotationFromEuler(new THREE.Euler(this.bodyPitch, 0, this.bodyRoll, 'XYZ'));

        this.modelMatrix
          .copy(this.transMat)
          .multiply(this.scaleMat)
          .multiply(this.rotXMat)
          .multiply(this.rotYMat)
          .multiply(this.tiltMat);

        this.projMatrix.fromArray(options.defaultProjectionData.mainMatrix as ArrayLike<number>);
        this.threeCamera.matrixWorld.identity();
        this.threeCamera.matrixWorldInverse.identity();
        this.threeCamera.projectionMatrix.copy(this.projMatrix).multiply(this.modelMatrix);
        this.threeCamera.projectionMatrixInverse.copy(this.threeCamera.projectionMatrix).invert();

        this.rig.root.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) o.frustumCulled = false;
        });

        this.threeRenderer.resetState();
        this.threeRenderer.render(this.threeScene, this.threeCamera);
      },
    };

    map.addLayer(landmarksLayer);
    map.addLayer(vehicleLayer);
  }

  private computeAltitudeM(x: number, z: number): number {
    if (!this.world) return 0;
    const { lat, lon } = this.world.worldToLatLon(x, z);
    const realBridgeY = this.landmarks3D?.sampleBridgeDeckHeight(lat, lon) ?? null;
    const bridgeY = realBridgeY !== null ? realBridgeY : this.world.sampleBridgeHeight(x, z);
    const queried = this.mapLoaded && this.map ? this.map.queryTerrainElevation([lon, lat]) : null;
    const groundY =
      typeof queried === 'number' && Number.isFinite(queried)
        ? Math.max(0, queried)
        : this.world.sampleHeight(x, z);
    if (bridgeY !== null && bridgeY > groundY - 0.5) return bridgeY + (realBridgeY !== null ? 0.08 : 0.5);
    return groundY + 0.25;
  }

  private configureInteractionForMode(): void {
    const map = this.map;
    if (!map) return;
    if (this.flightMode) {
      map.dragPan.enable();
      map.dragRotate.enable();
      map.scrollZoom.enable();
      map.doubleClickZoom.enable();
      map.touchZoomRotate.enable();
    } else {
      map.dragPan.disable();
      map.dragRotate.disable();
      map.scrollZoom.disable();
      map.doubleClickZoom.disable();
      map.touchZoomRotate.disable();
    }
  }

  private syncLandmarkLayer(): void {
    const map = this.map;
    if (!map || !this.mapLoaded || !this.world) return;
    const src = map.getSource('landmarks') as GeoJSONSource | undefined;
    if (!src) return;
    src.setData({
      type: 'FeatureCollection',
      features: this.featuredLandmarks.map((lm) => ({
        type: 'Feature',
        properties: { name: lm.name, discovered: this.discoveredIds.has(lm.name) },
        geometry: { type: 'Point', coordinates: [lm.lon, lm.lat] },
      })),
    });
  }

  private syncRouteLayer(): void {
    const map = this.map;
    if (!map || !this.mapLoaded || !this.world) return;
    const src = map.getSource('active-route') as GeoJSONSource | undefined;
    if (!src) return;
    if (!this.activeRoute || this.activeRoute.points.length < 2) {
      src.setData({ type: 'FeatureCollection', features: [] });
      return;
    }
    const coords = this.activeRoute.points.map(([x, z]) => {
      const ll = this.world!.worldToLatLon(x, z);
      return [ll.lon, ll.lat];
    });
    src.setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: coords },
        },
      ],
    });
  }

  private syncCheckpointLayer(): void {
    const map = this.map;
    if (!map || !this.mapLoaded) return;
    const src = map.getSource('checkpoints') as GeoJSONSource | undefined;
    if (!src) return;
    const activeIdx = this.challenge && !this.challenge.finished ? this.challenge.checkpointIndex : -1;
    src.setData({
      type: 'FeatureCollection',
      features: this.checkpointCoords
        .map((cp, idx) => ({ cp, idx }))
        .filter(({ idx }) => idx >= activeIdx && activeIdx >= 0)
        .map(({ cp, idx }) => ({
          type: 'Feature',
          properties: { active: idx === activeIdx },
          geometry: { type: 'Point', coordinates: [cp.lng, cp.lat] },
        })),
    });
  }

  public startDriving(): void {
    this.audio.unlock();
    this.started = true;
    this.flightMode = false;
    this.lastCamKey = '';
    this.configureInteractionForMode();
    if (this.map && this.world) {
      const camCenterX = this.pos.x + Math.sin(this.yaw) * 11;
      const camCenterZ = this.pos.z - Math.cos(this.yaw) * 11;
      const ll = this.world.worldToLatLon(camCenterX, camCenterZ);
      this.map.jumpTo({
        center: [ll.lon, ll.lat],
        zoom: 19.35,
        pitch: 77,
        bearing: (this.yaw * 180) / Math.PI,
      });
    }
    this.showToast('WASD / Arrows drive · Shift boost · F free-fly explore · C camera');
    this.emitHud();
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) this.audio.updateEngine(0, false, false);
    if (!paused) this.map?.resize();
  }

  public setTouchInput(input: Partial<typeof this.touch>): void {
    Object.assign(this.touch, input);
  }

  public setMapStyle(mode: MapStyleMode): void {
    this.styleMode = mode;
    const map = this.map;
    if (!map || !this.mapLoaded) {
      this.emitHud();
      return;
    }
    const vis = (show: boolean) => (show ? 'visible' : 'none');
    const safeVis = (id: string, show: boolean) => {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis(show));
    };

    safeVis('satellite-base', mode === 'satellite');
    safeVis('topo-base', mode === 'terrain');
    safeVis('hillshade-relief', mode === 'terrain' || mode === 'streets');
    safeVis('vector-land-bg', mode === 'streets');
    safeVis('vector-landuse-park', mode === 'streets');
    safeVis('vector-sand', mode === 'streets');
    safeVis('vector-water', mode === 'streets');
    safeVis('vector-roads-minor', mode === 'streets');
    safeVis('vector-roads-major', mode === 'streets');

    if (map.getLayer('buildings-3d')) {
      map.setPaintProperty(
        'buildings-3d',
        'fill-extrusion-opacity',
        mode === 'satellite' ? 0.24 : mode === 'terrain' ? 0.65 : 0.88,
      );
      map.setPaintProperty(
        'buildings-3d',
        'fill-extrusion-color',
        mode === 'satellite'
          ? [
              'interpolate',
              ['linear'],
              ['coalesce', ['get', 'render_height'], 6],
              0, '#e8c4a6',
              6, '#eddcc4',
              12, '#e2c99c',
              22, '#d8c9ba',
              36, '#cbd5e1',
            ]
          : mode === 'terrain'
            ? '#ded4c5'
            : '#e6e0d8',
      );
    }

    if (map.getLayer('road-labels')) {
      map.setPaintProperty('road-labels', 'text-color', mode === 'satellite' ? '#ffffff' : '#1e293b');
      map.setPaintProperty(
        'road-labels',
        'text-halo-color',
        mode === 'satellite' ? 'rgba(10, 22, 30, 0.88)' : 'rgba(255, 255, 255, 0.92)',
      );
    }
    if (map.getLayer('place-labels')) {
      map.setPaintProperty('place-labels', 'text-color', mode === 'satellite' ? '#fff8ec' : '#0f172a');
      map.setPaintProperty(
        'place-labels',
        'text-halo-color',
        mode === 'satellite' ? 'rgba(8, 18, 26, 0.9)' : 'rgba(255, 255, 255, 0.95)',
      );
    }
    this.emitHud();
  }

  public setVehicle(id: VehicleId): void {
    if (this.vehicleId === id) return;
    if (this.challenge && !this.challenge.finished) {
      this.showToast('Finish or clear the challenge before switching vehicles');
      return;
    }
    this.vehicleId = id;
    this.threeScene.remove(this.rig.root);
    this.rig = buildVehicle(id, () => this.map?.triggerRepaint());
    this.threeScene.add(this.rig.root);
    this.map?.triggerRepaint();
    this.showToast(
      `Switched to ${id === 'roadster' ? 'Ferrari 458 Italia GT' : id === 'scooter' ? 'Goan Vespa Scooter' : 'Beach 4×4 SUV'}`,
    );
    this.emitHud();
  }

  public applyTimeOfDay(tod: TimeOfDay): void {
    this.timeOfDay = tod;
    const p = SKY_PRESETS[tod];
    this.sunLight.color.setHex(p.sunColor);
    this.sunLight.intensity = p.sunIntensity;
    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity;
    for (const m of this.rig.headlightMats) {
      m.emissiveIntensity = tod === 'night' ? 3.4 : tod === 'sunset' ? 1.8 : 0.7;
    }

    const map = this.map;
    if (map && this.mapLoaded) {
      try {
        map.setSky({
          'sky-color': p.skyColor,
          'horizon-color': p.horizonColor,
          'fog-color': p.fogColor,
          'atmosphere-blend': p.atmosphereBlend,
          'sky-horizon-blend': 0.55,
          'horizon-fog-blend': 0.6,
        });
      } catch {
        // Ignore sky errors if style still settling
      }
      if (map.getLayer('satellite-base')) {
        map.setPaintProperty('satellite-base', 'raster-brightness-max', p.satBrightnessMax);
        map.setPaintProperty('satellite-base', 'raster-saturation', p.satSaturation);
        map.setPaintProperty('satellite-base', 'raster-contrast', p.satContrast);
      }
      map.triggerRepaint();
    }
    this.emitHud();
  }

  public cycleCamera(): void {
    this.cameraMode =
      this.cameraMode === 'chase' ? 'hood' : this.cameraMode === 'hood' ? 'aerial' : 'chase';
    this.emitHud();
  }

  public toggleFlightMode(): void {
    if (!this.flightMode && this.challenge && !this.challenge.finished) {
      this.showToast('Free-fly explore is disabled during route challenges');
      return;
    }
    this.flightMode = !this.flightMode;
    this.autopilot = false;
    this.configureInteractionForMode();
    if (this.flightMode && this.map) {
      this.map.easeTo({ pitch: 58, zoom: Math.min(this.map.getZoom(), 14.8), duration: 550 });
      this.showToast('Free-Explore ON — drag, zoom & tilt anywhere in Goa');
    } else {
      this.showToast('Drive Mode ON');
    }
    this.emitHud();
  }

  public toggleAutopilot(): void {
    if (!this.activeRoute || this.activeRoute.points.length < 2) {
      this.showToast('Pick a Goa destination first to start Auto-Cruise');
      return;
    }
    this.autopilot = !this.autopilot;
    if (this.autopilot) {
      this.flightMode = false;
      this.configureInteractionForMode();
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
    const bridgeSpawn = label ? this.landmarks3D?.getBridgeSpawnPoint(label) ?? null : null;
    if (bridgeSpawn) {
      const wp = this.world.latLonToWorld(bridgeSpawn.lat, bridgeSpawn.lon);
      this.pos.set(wp.x, 0, wp.z);
      this.yaw = bridgeSpawn.yaw;
      this.altM = bridgeSpawn.altM;
      this.currentNearestRoad = label!;
    } else {
      const snap = findNearestRoadSnap(this.world, x, z);
      this.pos.set(snap.x, 0, snap.z);
      this.yaw = Math.atan2(Math.sin(snap.yaw), -Math.cos(snap.yaw));
      this.currentNearestRoad = snap.name;
      this.altM = this.computeAltitudeM(this.pos.x, this.pos.z);
    }
    this.speed = 0;
    this.autopilot = false;
    this.lastCamKey = '';
    const ll = this.world.worldToLatLon(this.pos.x, this.pos.z);
    this.map?.jumpTo({
      center: [ll.lon, ll.lat],
      zoom: this.flightMode ? 14.5 : this.cameraMode === 'aerial' ? 15.2 : 19.35,
      pitch: this.cameraMode === 'aerial' ? 50 : 77,
      bearing: (this.yaw * 180) / Math.PI,
    });
    this.showToast(`Arrived at ${label || this.currentNearestRoad}`);
    this.emitHud();
  }

  public resetToNearestRoad(): void {
    if (!this.world) return;
    const snap = findNearestRoadSnap(this.world, this.pos.x, this.pos.z);
    this.pos.set(snap.x, 0, snap.z);
    this.yaw = Math.atan2(Math.sin(snap.yaw), -Math.cos(snap.yaw));
    this.speed = 0;
    this.currentNearestRoad = snap.name;
    this.altM = this.computeAltitudeM(this.pos.x, this.pos.z);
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
    this.syncRouteLayer();
    this.showToast(`Route set: ${destName} (${route.distanceKm.toFixed(1)} km)`);
    this.emitHud();
    return route;
  }

  public loadSavedRoute(route: {
    fromName: string;
    fromX: number;
    fromZ: number;
    toName: string;
    toX: number;
    toZ: number;
  }): void {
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
    this.syncRouteLayer();
    this.emitHud();
  }

  public clearRoute(): void {
    this.activeRoute = null;
    this.challenge = null;
    this.checkpointCoords = [];
    this.autopilot = false;
    this.syncRouteLayer();
    this.syncCheckpointLayer();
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
    this.configureInteractionForMode();
    this.teleportTo(fromP.x, fromP.z, fromP.name);

    const route = computeGoaRoute(this.world, fromP.name, fromP.x, fromP.z, toP.name, toP.x, toP.z);
    if (route.points.length >= 2) {
      const dx = route.points[1][0] - route.points[0][0];
      const dz = route.points[1][1] - route.points[0][1];
      this.yaw = Math.atan2(dx, -dz);
    }
    this.activeRoute = route;
    this.syncRouteLayer();

    this.checkpointCoords = [];
    const total = route.points.length;
    for (let i = 1; i <= c.checkpointsCount; i++) {
      const idx = Math.min(total - 1, Math.round((i / c.checkpointsCount) * (total - 1)));
      const [px, pz] = route.points[idx];
      const ll = this.world.worldToLatLon(px, pz);
      this.checkpointCoords.push({ x: px, z: pz, lng: ll.lon, lat: ll.lat });
    }

    this.challengeStartTime = performance.now();
    this.challenge = {
      routeId: c.id,
      title: c.title,
      elapsedMs: 0,
      checkpointIndex: 0,
      totalCheckpoints: this.checkpointCoords.length,
      distanceKm: route.distanceKm,
      distanceRemainingKm: route.distanceKm,
      finished: false,
      avgSpeedKmh: 0,
    };
    this.syncCheckpointLayer();
    this.showToast(`Challenge started: ${c.title}`);
    this.emitHud();
  }

  public hydrateDiscovered(ids: string[], distanceKm: number): void {
    ids.forEach((id) => this.discoveredIds.add(id));
    if (distanceKm > this.totalDistanceKm) this.totalDistanceKm = distanceKm;
    this.syncLandmarkLayer();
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

    this.landmarks3D?.update(this.elapsed, this.timeOfDay);

    if (this.map && this.mapLoaded) {
      if (!this.started) {
        // Live cinematic orbit framing Atal Setu cable-stayed bridge & real Panaji!
        this.map.setBearing((-38 + this.elapsed * 3.8) % 360);
      } else if (!this.flightMode && this.world) {
        this.stepDriving(dt);
      } else if (this.flightMode) {
        this.audio.updateEngine(0, false, false);
        const c = this.map.getCenter();
        const wp = this.world?.latLonToWorld(c.lat, c.lng);
        if (wp) {
          this.pos.x = wp.x;
          this.pos.z = wp.z;
          this.yaw = (this.map.getBearing() * Math.PI) / 180;
        }
      }
    }

    if (now - this.lastHudEmit > 95) {
      this.lastHudEmit = now;
      this.emitHud();
    }
  };

  private stepDriving(dt: number): void {
    if (!this.world || !this.map) return;

    const fwdKey = this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0;
    const revKey = this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0;
    const leftKey = this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0;
    const rightKey = this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0;
    const boost = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touch.boost;
    const braking = this.keys.has('Space') || this.touch.brake;

    let throttle = Math.max(-1, Math.min(1, fwdKey - revKey + this.touch.throttle));
    let steerInput = Math.max(-1, Math.min(1, rightKey - leftKey - this.touch.steer));

    // Auto-Cruise along exact real Goa OSM route!
    if (this.autopilot && this.activeRoute && this.activeRoute.points.length > 1) {
      if (Math.abs(steerInput) > 0.1 || Math.abs(throttle) > 0.1) {
        this.autopilot = false;
      } else {
        const target = this.activeRoute.points[this.autopilotIdx];
        if (target) {
          const dx = target[0] - this.pos.x;
          const dz = target[1] - this.pos.z;
          const d = Math.hypot(dx, dz);
          if (d < 45 && this.autopilotIdx < this.activeRoute.points.length - 1) {
            this.autopilotIdx++;
          } else if (d < 28) {
            this.autopilot = false;
            this.speed *= 0.2;
            this.showToast(`Arrived at ${this.activeRoute.toName}!`);
          }
          const targetYaw = Math.atan2(dx, -dz);
          let diff = targetYaw - this.yaw;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          steerInput = Math.max(-1, Math.min(1, diff * 2.5));
          throttle = Math.abs(diff) > 0.85 ? 0.35 : 0.72;
        }
      }
    }

    const maxV = this.rig.maxSpeed * (boost ? this.rig.boostMult : 1.0);
    if (throttle > 0) {
      this.speed += this.rig.accel * (boost ? 1.55 : 1.0) * throttle * dt;
    } else if (throttle < 0) {
      this.speed += this.rig.accel * 1.15 * throttle * dt;
    } else {
      this.speed *= Math.exp(-2.0 * dt);
    }
    if (braking) this.speed *= Math.exp(-5.4 * dt);
    this.speed = Math.max(-maxV * 0.35, Math.min(maxV, this.speed));

    const speedFactor = Math.min(1, Math.abs(this.speed) / 14);
    const revSign = this.speed >= 0 ? 1 : -1;
    const steerRate =
      this.rig.turnRate * (braking ? 1.3 : 1.0) * (1 - Math.min(0.45, Math.abs(this.speed) / 170));
    this.yaw += steerInput * steerRate * speedFactor * revSign * dt;

    // Compass heading movement: yaw=0 -> North (-Z), yaw=+PI/2 -> East (+X)
    const prevX = this.pos.x;
    const prevZ = this.pos.z;
    const nextX = prevX + Math.sin(this.yaw) * this.speed * dt;
    const nextZ = prevZ - Math.cos(this.yaw) * this.speed * dt;

    const { xMin, xMax, zMin, zMax } = this.world.meta.world;
    const cx = Math.max(xMin + 80, Math.min(xMax - 80, nextX));
    const cz = Math.max(zMin + 80, Math.min(zMax - 80, nextZ));

    const rawNext = this.world.sampleRawElev(cx, cz);
    const nextLl = this.world.worldToLatLon(cx, cz);
    const bridgeY =
      this.landmarks3D?.sampleBridgeDeckHeight(nextLl.lat, nextLl.lon) ??
      this.world.sampleBridgeHeight(cx, cz);
    if (rawNext <= -1.8 && bridgeY === null) {
      this.speed *= -0.25;
    } else {
      this.totalDistanceKm += Math.hypot(cx - prevX, cz - prevZ) / 1000;
      this.pos.x = cx;
      this.pos.z = cz;
    }

    const targetAlt = this.computeAltitudeM(this.pos.x, this.pos.z);
    this.altM += (targetAlt - this.altM) * Math.min(1, dt * 12);

    const targetRoll =
      steerInput * Math.min(1, Math.abs(this.speed) / 48) * (this.vehicleId === 'scooter' ? 0.34 : 0.12);
    this.bodyRoll += (targetRoll - this.bodyRoll) * Math.min(1, dt * 9);
    const targetPitch = (targetAlt - this.altM) * 0.04;
    this.bodyPitch += (Math.max(-0.22, Math.min(0.22, targetPitch)) - this.bodyPitch) * Math.min(1, dt * 8);
    this.steerAngle += (steerInput * 0.4 - this.steerAngle) * Math.min(1, dt * 12);
    this.rig.brakeLights.emissiveIntensity = braking || throttle < 0 ? 2.6 : 0.55;

    const wheelDelta = (this.speed * dt) / Math.max(0.2, this.rig.wheelRadius);
    for (let i = 0; i < this.rig.wheels.length; i++) {
      this.rig.wheels[i].rotation.x += wheelDelta * this.rig.wheelSpinSign;
    }
    for (let i = 0; i < this.rig.frontWheelSteer.length; i++) {
      this.rig.frontWheelSteer[i].rotation.y = this.rig.isRealGlb ? this.steerAngle : -this.steerAngle;
    }
    this.audio.updateEngine(Math.abs(this.speed) / this.rig.maxSpeed, boost && throttle > 0, true);

    // Position real MapLibre chase camera tightly behind the Ferrari 458 Italia GLB!
    const lookAheadM = this.cameraMode === 'hood' ? 38 : this.cameraMode === 'aerial' ? 18 : 11 + Math.min(12, Math.abs(this.speed) * 0.12);
    const camCenterX = this.pos.x + Math.sin(this.yaw) * lookAheadM;
    const camCenterZ = this.pos.z - Math.cos(this.yaw) * lookAheadM;
    const ll = this.world.worldToLatLon(camCenterX, camCenterZ);

    const zoom =
      this.cameraMode === 'hood'
        ? 19.9
        : this.cameraMode === 'aerial'
          ? 15.2
          : 19.35 - Math.min(0.65, (Math.abs(this.speed) / 140) * 0.65);
    const pitch = this.cameraMode === 'hood' ? 80 : this.cameraMode === 'aerial' ? 50 : 77;

    const bearing = (this.yaw * 180) / Math.PI;
    const camKey = `${ll.lon.toFixed(6)},${ll.lat.toFixed(6)},${zoom.toFixed(3)},${pitch},${bearing.toFixed(2)},${this.altM.toFixed(2)},${this.bodyRoll.toFixed(3)},${this.bodyPitch.toFixed(3)}`;
    this.rig.root.visible = this.cameraMode !== 'hood';
    if (camKey !== this.lastCamKey) {
      this.lastCamKey = camKey;
      this.map.jumpTo({
        center: [ll.lon, ll.lat],
        zoom,
        pitch,
        bearing,
      });
      this.map.triggerRepaint();
    } else if (this.elapsed - this.lastAnimRepaint > 0.35) {
      this.lastAnimRepaint = this.elapsed;
      this.map.triggerRepaint();
    }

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

    let changed = false;
    for (const lm of this.featuredLandmarks) {
      if (this.discoveredIds.has(lm.name)) continue;
      if (Math.hypot(lm.x - this.pos.x, lm.z - this.pos.z) < 420) {
        this.discoveredIds.add(lm.name);
        changed = true;
        this.audio.playChime('discover');
        this.showToast(`Discovered ${lm.name}!`);
      }
    }
    if (changed) this.syncLandmarkLayer();
  }

  private checkChallengeProgress(): void {
    if (!this.challenge || this.challenge.finished) return;
    const elapsedMs = performance.now() - this.challengeStartTime;
    this.challenge.elapsedMs = elapsedMs;

    const cp = this.checkpointCoords[this.challenge.checkpointIndex];
    if (cp) {
      const dist = Math.hypot(cp.x - this.pos.x, cp.z - this.pos.z);
      this.challenge.distanceRemainingKm = dist / 1000;
      if (dist < 60) {
        this.challenge.checkpointIndex++;
        if (this.challenge.checkpointIndex >= this.challenge.totalCheckpoints) {
          this.challenge.finished = true;
          this.challenge.distanceRemainingKm = 0;
          this.challenge.avgSpeedKmh = this.challenge.distanceKm / Math.max(elapsedMs / 3600000, 0.001);
          this.syncCheckpointLayer();
          this.audio.playChime('finish');
          this.showToast(`Finished ${this.challenge.title}!`);
          this.onChallengeFinish?.({ ...this.challenge }, this.vehicleId);
        } else {
          this.syncCheckpointLayer();
          this.audio.playChime('checkpoint');
          this.showToast(`Checkpoint ${this.challenge.checkpointIndex}/${this.challenge.totalCheckpoints}`);
        }
      }
    }
  }

  private emitHud(): void {
    const ll = this.world
      ? this.world.worldToLatLon(this.pos.x, this.pos.z)
      : { lat: INITIAL_LAT, lon: INITIAL_LNG };
    const rawElev = this.world ? Math.max(0, this.world.sampleRawElev(this.pos.x, this.pos.z)) : 0;
    const onBridge = this.world
      ? (this.landmarks3D?.sampleBridgeDeckHeight(ll.lat, ll.lon) ?? null) !== null
      : false;
    const elev = onBridge ? Math.max(rawElev, this.altM) : rawElev;
    const deg = ((this.yaw * 180) / Math.PI + 360) % 360;

    this.onHud({
      ready: this.ready,
      started: this.started,
      loadingLabel: this.loadingLabel,
      loadingPct: this.loadingPct,
      speedKmh: Math.round(Math.abs(this.speed) * 1.45),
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
      mapStyle: this.styleMode,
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
    this.audio.dispose();
    this.landmarks3D?.dispose();
    this.landmarks3D = null;
    this.envMapRT?.dispose();
    this.envMapRT = null;
    this.threeRenderer?.dispose();
    this.threeRenderer = null;
    this.map?.remove();
    this.map = null;
  }
}
