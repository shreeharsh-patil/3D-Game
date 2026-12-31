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
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import {
  type GoaWorldData,
  computeGoaRoute,
  findNearestRoadSnap,
  loadGoaWorld,
} from './goaData';
import { buildVehicle, createVehicleFxSystem, type VehicleFxSystem, type VehicleRig } from './vehicles';
import { loadGoaLandmarks3D, type GoaLandmarksController } from './goaLandmarks3D';
import { loadGoaMonuments3D, type GoaMonumentsController } from './goaMonuments3D';
import { loadGoaWaterAtmosphere3D, type WaterAtmosphereController } from './goaWaterAtmosphere3D';
import { loadGoaTraffic3D, type GoaTrafficController } from './goaTraffic3D';
import { loadGoaDistricts3D, type GoaDistrictsController } from './goaDistricts3D';
import { loadGoaTowns3D, type GoaTownsController } from './goaTowns3D';
import { loadGoaTransitHubs3D, type GoaTransitHubsController } from './goaTransitHubs3D';
import { loadGoaHeroPlaces3D, type GoaHeroPlacesController } from './goaHeroPlaces3D';
import { createGoanFacadePattern, getGoanFacadeImageId } from './goaBuildingTextures';
import { CoastalAudio } from './audio';
import { getFeaturedLandmarks, matchPlace, ROUTE_CHALLENGES } from './challenges';
import type {
  ActiveRouteInfo,
  CameraMode,
  ChallengeStatus,
  GameHudState,
  GoaPlace,
  MapStyleMode,
  RoadSurface,
  TimeOfDay,
  VehicleId,
} from '../types/goa';

setWorkerUrl('/workers/maplibre-gl-worker.mjs');

const TERRAIN_EXAGGERATION = 1.45;
const INITIAL_LNG = 73.8358;
const INITIAL_LAT = 15.502;
const ATAL_SETU_TARGET = { lng: 73.83713255, lat: 15.5026534, altM: 36, zoom: 16.2, pitch: 70 };
const NEW_ZUARI_TARGET = { lng: 73.906201, lat: 15.411539, altM: 56, zoom: 15.55, pitch: 69 };

type ShowcaseTarget = 'vehicle' | 'atal-setu' | 'new-zuari' | null;

interface SkyPreset {
  skyColor: string;
  horizonColor: string;
  fogColor: string;
  atmosphereBlend: number;
  sunColor: number;
  sunIntensity: number;
  sunPos: [number, number, number];
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  hdriKind: 'day' | 'sunset';
  envIntensityVehicle: number;
  envIntensityLandmarks: number;
  exposure: number;
  satBrightnessMin: number;
  satBrightnessMax: number;
  satSaturation: number;
  satContrast: number;
  lightColor: string;
  lightIntensity: number;
  lightPos: [number, number, number];
  hillshadeDir: number;
  hillshadeHighlight: string;
  hillshadeShadow: string;
}

const SKY_PRESETS: Record<TimeOfDay, SkyPreset> = {
  sunset: {
    skyColor: '#1b4a78',
    horizonColor: '#f5a562',
    fogColor: '#e9ad7d',
    atmosphereBlend: 0.72,
    sunColor: 0xffc682,
    sunIntensity: 2.55,
    sunPos: [-65, 36, 42],
    hemiSky: 0xffd7a8,
    hemiGround: 0x354437,
    hemiIntensity: 1.05,
    hdriKind: 'sunset',
    envIntensityVehicle: 1.08,
    envIntensityLandmarks: 1.05,
    exposure: 1.05,
    satBrightnessMin: 0.02,
    satBrightnessMax: 0.96,
    satSaturation: 0.16,
    satContrast: 0.14,
    lightColor: '#ffd2a1',
    lightIntensity: 0.48,
    lightPos: [1.35, 255, 62],
    hillshadeDir: 255,
    hillshadeHighlight: '#ffd9ad',
    hillshadeShadow: '#1a2d40',
  },
  noon: {
    skyColor: '#2173bc',
    horizonColor: '#c7e7f7',
    fogColor: '#cbe4ef',
    atmosphereBlend: 0.56,
    sunColor: 0xfff8ea,
    sunIntensity: 2.75,
    sunPos: [-28, 86, 36],
    hemiSky: 0xd9efff,
    hemiGround: 0x455841,
    hemiIntensity: 1.2,
    hdriKind: 'day',
    envIntensityVehicle: 1.08,
    envIntensityLandmarks: 1.02,
    exposure: 1.03,
    satBrightnessMin: 0.01,
    satBrightnessMax: 1.0,
    satSaturation: 0.12,
    satContrast: 0.12,
    lightColor: '#fff9ed',
    lightIntensity: 0.36,
    lightPos: [1.15, 195, 28],
    hillshadeDir: 195,
    hillshadeHighlight: '#fff6e0',
    hillshadeShadow: '#233847',
  },
  dawn: {
    skyColor: '#2b4770',
    horizonColor: '#f5c2ae',
    fogColor: '#e5c6b9',
    atmosphereBlend: 0.74,
    sunColor: 0xffd9b5,
    sunIntensity: 2.05,
    sunPos: [68, 34, 24],
    hemiSky: 0xe6d2df,
    hemiGround: 0x2f3d34,
    hemiIntensity: 0.98,
    hdriKind: 'sunset',
    envIntensityVehicle: 1.0,
    envIntensityLandmarks: 0.95,
    exposure: 1.04,
    satBrightnessMin: 0.01,
    satBrightnessMax: 0.9,
    satSaturation: 0.02,
    satContrast: 0.1,
    lightColor: '#ffdfcc',
    lightIntensity: 0.42,
    lightPos: [1.35, 95, 58],
    hillshadeDir: 95,
    hillshadeHighlight: '#ffe6d6',
    hillshadeShadow: '#1e3044',
  },
  night: {
    skyColor: '#050f1d',
    horizonColor: '#132a46',
    fogColor: '#0e1f33',
    atmosphereBlend: 0.82,
    sunColor: 0x9ec5f8,
    sunIntensity: 0.78,
    sunPos: [-40, 58, 46],
    hemiSky: 0x28476d,
    hemiGround: 0x0c141d,
    hemiIntensity: 0.65,
    hdriKind: 'sunset',
    envIntensityVehicle: 0.34,
    envIntensityLandmarks: 0.28,
    exposure: 1.04,
    satBrightnessMin: 0.0,
    satBrightnessMax: 0.38,
    satSaturation: -0.26,
    satContrast: 0.22,
    lightColor: '#9ec5f8',
    lightIntensity: 0.26,
    lightPos: [1.25, 230, 48],
    hillshadeDir: 230,
    hillshadeHighlight: '#4e6c8a',
    hillshadeShadow: '#060c14',
  },
};

const SATELLITE_BUILDING_COLORS = [
  'interpolate',
  ['linear'],
  ['coalesce', ['get', 'render_height'], 6],
  0, '#c87752',
  5, '#dfc092',
  10, '#d8b489',
  18, '#e8dfd1',
  30, '#c2ccd6',
];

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
      'dem-hillshade': {
        type: 'raster-dem',
        tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
        tileSize: 256,
        maxzoom: 15,
        encoding: 'terrarium',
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
        paint: { 'background-color': '#091f30' },
      },
      {
        id: 'satellite-base',
        type: 'raster',
        source: 'satellite',
        layout: { visibility: 'visible' },
        paint: {
          'raster-brightness-min': 0.02,
          'raster-brightness-max': 0.96,
          'raster-saturation': 0.16,
          'raster-contrast': 0.14,
        },
      },
      {
        id: 'topo-base',
        type: 'raster',
        source: 'topo',
        layout: { visibility: 'none' },
        paint: {
          'raster-brightness-max': 0.96,
          'raster-contrast': 0.1,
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
        source: 'dem-hillshade',
        layout: { visibility: 'visible' },
        paint: {
          'hillshade-exaggeration': 0.2,
          'hillshade-shadow-color': '#1a2d40',
          'hillshade-highlight-color': '#ffd9ad',
          'hillshade-illumination-direction': 255,
        },
      },
      // Crisp modeled road stack draped on top of satellite imagery for sharp driving readability
      {
        id: 'real-road-footpath',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 14.5,
        layout: { visibility: 'visible', 'line-cap': 'round', 'line-join': 'round' },
        filter: ['in', 'class', 'track', 'path', 'pedestrian', 'service'],
        paint: {
          'line-color': '#b8afa0',
          'line-width': ['interpolate', ['linear'], ['zoom'], 14.5, 1.2, 16.5, 3.0, 19, 6.2],
          'line-opacity': 0.45,
        },
      },
      {
        id: 'real-road-sidewalk',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 13.0,
        layout: { visibility: 'visible', 'line-cap': 'round', 'line-join': 'round' },
        filter: ['in', 'class', 'minor', 'tertiary', 'secondary', 'primary'],
        paint: {
          'line-color': '#b6ae9f',
          'line-width': ['interpolate', ['linear'], ['zoom'], 13, 2.2, 15, 7.0, 17, 15.5, 19, 28],
          'line-opacity': 0.56,
        },
      },
      {
        id: 'real-road-shoulder',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 11.4,
        layout: { visibility: 'visible', 'line-cap': 'round', 'line-join': 'round' },
        filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary'],
        paint: {
          'line-color': '#1d2026',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11.4, 2.6, 14, 7.8, 16.5, 16.5, 19, 32],
          'line-opacity': 0.65,
        },
      },
      {
        id: 'real-road-asphalt',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 11.4,
        layout: { visibility: 'visible', 'line-cap': 'round', 'line-join': 'round' },
        filter: ['in', 'class', 'minor', 'tertiary', 'secondary', 'primary', 'trunk', 'motorway'],
        paint: {
          'line-color': [
            'match',
            ['get', 'class'],
            ['motorway', 'trunk'],
            '#2e323a',
            ['primary', 'secondary'],
            '#353942',
            '#3e424b',
          ],
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            11.4, ['match', ['get', 'class'], ['motorway', 'trunk'], 1.8, 'primary', 1.3, 0.7],
            14, ['match', ['get', 'class'], ['motorway', 'trunk'], 5.8, 'primary', 4.6, 'secondary', 3.8, 2.2],
            16.5, ['match', ['get', 'class'], ['motorway', 'trunk'], 13.5, 'primary', 11.0, 'secondary', 9.0, 5.4],
            19, ['match', ['get', 'class'], ['motorway', 'trunk'], 26.0, 'primary', 20.5, 'secondary', 16.5, 11.0],
          ],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 11.4, 0.55, 13.5, 0.88, 19, 0.94],
        },
      },
      {
        id: 'real-road-median',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 13.8,
        layout: { visibility: 'visible', 'line-cap': 'butt', 'line-join': 'round' },
        filter: ['in', 'class', 'motorway', 'trunk'],
        paint: {
          'line-color': '#d8b44c',
          'line-width': ['interpolate', ['linear'], ['zoom'], 13.8, 0.5, 16, 1.3, 19, 2.4],
          'line-opacity': 0.82,
        },
      },
      {
        id: 'real-road-lane-dashes',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 14.2,
        layout: { visibility: 'visible', 'line-cap': 'butt', 'line-join': 'round' },
        filter: ['in', 'class', 'primary', 'secondary', 'tertiary'],
        paint: {
          'line-color': '#f3f1ea',
          'line-width': ['interpolate', ['linear'], ['zoom'], 14.2, 0.45, 16.5, 0.9, 19, 1.6],
          'line-dasharray': [2.4, 2.8],
          'line-opacity': 0.7,
        },
      },
      {
        id: 'night-street-lamps',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 12.6,
        layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
        filter: ['in', 'class', 'tertiary', 'secondary', 'primary'],
        paint: {
          'line-color': '#ffdf9f',
          'line-width': ['interpolate', ['linear'], ['zoom'], 12.6, 1.6, 15, 2.4, 18, 3.6],
          'line-dasharray': [0.1, 10],
          'line-opacity': 0.42,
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
        maxzoom: 17.6,
        filter: ['!', ['has', 'hide_3d']],
        paint: {
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 6],
          'fill-extrusion-color': SATELLITE_BUILDING_COLORS as never,
          'fill-extrusion-vertical-gradient': true,
          'fill-extrusion-opacity': 0.42,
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
  private showcaseTarget: ShowcaseTarget = null;
  private showcaseOrbitDeg = 32;
  private showcasePitch = 73;
  private showcaseZoomOffset = 0;
  private showcaseDragging = false;
  private showcaseLastPointer = { x: 0, y: 0 };
  private showcasePauseUntil = 0;

  private world: GoaWorldData | null = null;
  private featuredLandmarks: GoaPlace[] = [];
  private audio = new CoastalAudio();

  // Three.js vehicle scene embedded natively inside MapLibre WebGL context!
  private threeScene = new THREE.Scene();
  private threeCamera = new THREE.Camera();
  private threeRenderer: THREE.WebGLRenderer | null = null;
  private envMapRT: THREE.WebGLRenderTarget | null = null;
  private hdriEnvRTs: Partial<Record<'day' | 'sunset', THREE.WebGLRenderTarget>> = {};
  private hdriLoading = new Set<'day' | 'sunset'>();
  private landmarks3D: GoaLandmarksController | null = null;
  private monuments3D: GoaMonumentsController | null = null;
  private waterAtmosphere3D: WaterAtmosphereController | null = null;
  private traffic3D: GoaTrafficController | null = null;
  private districts3D: GoaDistrictsController | null = null;
  private towns3D: GoaTownsController | null = null;
  private transitHubs3D: GoaTransitHubsController | null = null;
  private heroPlaces3D: GoaHeroPlacesController | null = null;
  private vehicleFx: VehicleFxSystem | null = null;
  private loadedFacadeTods = new Set<TimeOfDay>();
  private anchorOrigin = MercatorCoordinate.fromLngLat([73.83645, 15.502], 0);
  private anchorMeterUnit = this.anchorOrigin.meterInMercatorCoordinateUnits();
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private vehicleId: VehicleId = 'roadster';
  private rig: VehicleRig;

  // Vehicle state in world meters (exact Goa projection centered on Panaji)
  private pos = new THREE.Vector3(0, 0, 0);
  private altM = 8;
  private yaw = 0; // 0 = North (-Z in world), +PI/2 = East (+X in world)
  private speed = 0;
  private prevSpeed = 0;
  private bodyRoll = 0;
  private bodyPitch = 0;
  private roadSlopePitch = 0;
  private steerAngle = 0;
  private brakingActive = false;
  private gear = 1;
  private prevGear = 1;
  private rpm = 0.14;
  private shiftTimer = 0;
  private surface: RoadSurface = 'asphalt';
  private drifting = false;
  private jointDistAccum = 0;
  private skidAccum = 0;
  private smokeAccum = 0;
  private onBridgeActive = false;
  private currentBridgeName = '';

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
  private lastIntroTick = 0;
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
  private sunWorldVec = new THREE.Vector3(-65, 36, 42);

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
    this.sunWorldVec.set(...SKY_PRESETS.sunset.sunPos);
    this.sunLight.position.copy(this.sunWorldVec);
    this.threeScene.add(this.hemiLight, this.sunLight);

    this.rig = buildVehicle(this.vehicleId, () => {
      this.syncVehicleLights(this.brakingActive);
      this.map?.triggerRepaint();
    });
    this.threeScene.add(this.rig.root);
    this.syncVehicleLights(false);

    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    this.container.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    this.container.addEventListener('wheel', this.handleWheel, { passive: false });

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
    if (!this.started || e.repeat) return;
    if (e.code === 'KeyF') this.toggleFlightMode();
    if (e.code === 'KeyP') this.toggleAutopilot();
    if (e.code === 'KeyC') {
      this.exitShowcase(false);
      this.cycleCamera();
    }
    if (e.code === 'KeyV') this.cycleShowcase();
    if (e.code === 'KeyH') this.playHorn();
    if (e.code === 'KeyR') {
      this.exitShowcase(false);
      this.resetToNearestRoad();
    }
    if (e.code === 'Escape' && this.showcaseTarget) {
      this.exitShowcase(true);
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (!this.showcaseTarget || this.flightMode) return;
    this.showcaseDragging = true;
    this.showcaseLastPointer = { x: e.clientX, y: e.clientY };
    this.showcasePauseUntil = this.elapsed + 6.0;
    this.container.style.cursor = 'grabbing';
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.showcaseDragging || !this.showcaseTarget) return;
    const dx = e.clientX - this.showcaseLastPointer.x;
    const dy = e.clientY - this.showcaseLastPointer.y;
    this.showcaseLastPointer = { x: e.clientX, y: e.clientY };
    this.showcaseOrbitDeg = (this.showcaseOrbitDeg - dx * 0.38 + 360) % 360;
    this.showcasePitch = Math.max(32, Math.min(81, this.showcasePitch - dy * 0.25));
    this.showcasePauseUntil = this.elapsed + 6.0;
  };

  private handlePointerUp = (): void => {
    this.showcaseDragging = false;
    this.container.style.cursor = this.showcaseTarget && !this.flightMode ? 'grab' : '';
  };

  private handleWheel = (e: WheelEvent): void => {
    if (!this.showcaseTarget || this.flightMode) return;
    e.preventDefault();
    this.showcaseZoomOffset = Math.max(-1.4, Math.min(1.4, this.showcaseZoomOffset - e.deltaY * 0.0018));
    this.showcasePauseUntil = this.elapsed + 4.0;
  };

  private async init(): Promise<void> {
    try {
      this.emitHud();

      // Create MapLibre GL JS 6 real-world 3D map immediately so satellite tiles stream in parallel!
      const map = new MapLibreMap({
        container: this.container,
        style: buildRealGoaStyle(),
        center: [INITIAL_LNG, INITIAL_LAT],
        elevation: 14,
        zoom: 15.35,
        pitch: 67,
        bearing: -42,
        maxPitch: 82,
        centerClampedToGround: false,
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

      const elevFn = (lat: number, lon: number) => {
        const wp = world.latLonToWorld(lat, lon);
        return world.sampleHeight(wp.x, wp.z);
      };

      const mountIntoLandmarks = (obj: THREE.Object3D | null | undefined) => {
        if (this.landmarks3D && obj && !obj.parent) {
          this.landmarks3D.scene.add(obj);
        }
      };

      // Load real-life architectural 3D bridges + mount all world-space realism layers in 1 shared Mercator scene!
      loadGoaLandmarks3D(world.places, elevFn)
        .then((ctrl) => {
          if (this.disposed) {
            ctrl.dispose();
            return;
          }
          this.landmarks3D = ctrl;
          mountIntoLandmarks(this.waterAtmosphere3D?.group);
          mountIntoLandmarks(this.districts3D?.group);
          mountIntoLandmarks(this.towns3D?.group);
          mountIntoLandmarks(this.transitHubs3D?.group);
          mountIntoLandmarks(this.heroPlaces3D?.group);
          mountIntoLandmarks(this.monuments3D?.group);
          mountIntoLandmarks(this.traffic3D?.group);
          if (!this.vehicleFx) {
            this.vehicleFx = createVehicleFxSystem(ctrl.scene);
          }
          this.applyEnvironmentForTod();
          this.map?.triggerRepaint();

          // Start live Goa left-hand traffic AFTER landmarks3D so bridge deck sampling is exact from frame 1!
          loadGoaTraffic3D(elevFn, ctrl.sampleBridgeDeckHeight)
            .then((tCtrl) => {
              if (this.disposed) {
                tCtrl.dispose();
                return;
              }
              this.traffic3D = tCtrl;
              mountIntoLandmarks(tCtrl.group);
              this.map?.triggerRepaint();
            })
            .catch((err) => console.warn('3D traffic load error:', err));

          // Load crisp Panaji/Fontainhas/beach districts with bridge-deck avoidance
          loadGoaDistricts3D(elevFn, ctrl.sampleBridgeDeckHeight)
            .then((dCtrl) => {
              if (this.disposed) {
                dCtrl.dispose();
                return;
              }
              this.districts3D = dCtrl;
              mountIntoLandmarks(dCtrl.group);
              this.map?.triggerRepaint();
            })
            .catch((err) => console.warn('3D districts load error:', err));

          // Load all 10 Goa towns (8 distinct real-life architectural archetypes) with bridge-deck avoidance
          loadGoaTowns3D(elevFn, ctrl.sampleBridgeDeckHeight)
            .then((twCtrl) => {
              if (this.disposed) {
                twCtrl.dispose();
                return;
              }
              this.towns3D = twCtrl;
              mountIntoLandmarks(twCtrl.group);
              this.map?.triggerRepaint();
            })
            .catch((err) => console.warn('3D towns load error:', err));
        })
        .catch((err) => console.warn('3D landmarks load error:', err));

      loadGoaTransitHubs3D(elevFn)
        .then((hCtrl) => {
          if (this.disposed) {
            hCtrl.dispose();
            return;
          }
          this.transitHubs3D = hCtrl;
          mountIntoLandmarks(hCtrl.group);
          this.map?.triggerRepaint();
        })
        .catch((err) => console.warn('3D transit hubs load error:', err));

      loadGoaHeroPlaces3D(elevFn)
        .then((hpCtrl) => {
          if (this.disposed) {
            hpCtrl.dispose();
            return;
          }
          this.heroPlaces3D = hpCtrl;
          mountIntoLandmarks(hpCtrl.group);
          this.map?.triggerRepaint();
        })
        .catch((err) => console.warn('3D hero places load error:', err));

      loadGoaMonuments3D(world.places, elevFn)
        .then((mCtrl) => {
          if (this.disposed) {
            mCtrl.dispose();
            return;
          }
          this.monuments3D = mCtrl;
          mountIntoLandmarks(mCtrl.group);
          this.map?.triggerRepaint();
        })
        .catch((err) => console.warn('3D monuments load error:', err));

      loadGoaWaterAtmosphere3D(elevFn)
        .then((wCtrl) => {
          if (this.disposed) {
            wCtrl.dispose();
            return;
          }
          this.waterAtmosphere3D = wCtrl;
          mountIntoLandmarks(wCtrl.group);
          this.map?.triggerRepaint();
        })
        .catch((err) => console.warn('3D water/atmosphere load error:', err));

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

  private withPreservedGlState(fn: (renderer: THREE.WebGLRenderer) => void): void {
    const renderer = this.threeRenderer;
    if (!renderer) return;
    const gl = renderer.getContext();
    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const prevViewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
    const prevScissorTest = gl.getParameter(gl.SCISSOR_TEST) as boolean;
    const prevScissorBox = gl.getParameter(gl.SCISSOR_BOX) as Int32Array;
    try {
      fn(renderer);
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

  private applyEnvironmentForTod(): void {
    const p = SKY_PRESETS[this.timeOfDay];
    const targetRT = this.hdriEnvRTs[p.hdriKind] ?? this.envMapRT;
    if (this.threeRenderer) {
      this.threeRenderer.toneMappingExposure = p.exposure;
    }
    if (targetRT) {
      this.threeScene.environment = targetRT.texture;
      this.threeScene.environmentIntensity = p.envIntensityVehicle;
      if (this.landmarks3D) {
        this.landmarks3D.scene.environment = targetRT.texture;
        this.landmarks3D.scene.environmentIntensity = p.envIntensityLandmarks;
      }
    }
    if (!this.hdriEnvRTs[p.hdriKind] && this.threeRenderer) {
      this.loadSkyHdri(p.hdriKind);
    }
  }

  private loadSkyHdri(kind: 'day' | 'sunset'): void {
    if (this.hdriEnvRTs[kind] || this.hdriLoading.has(kind) || !this.threeRenderer) return;
    this.hdriLoading.add(kind);
    const url = kind === 'day' ? '/textures/goa_sky_1k.hdr' : '/textures/goa_sunset_1k.hdr';
    const loader = new RGBELoader();
    loader.load(
      url,
      (hdrTex) => {
        this.hdriLoading.delete(kind);
        if (this.disposed || !this.threeRenderer) {
          hdrTex.dispose();
          return;
        }
        try {
          hdrTex.mapping = THREE.EquirectangularReflectionMapping;
          this.withPreservedGlState((renderer) => {
            const pmrem = new THREE.PMREMGenerator(renderer);
            pmrem.compileEquirectangularShader();
            const rt = pmrem.fromEquirectangular(hdrTex);
            hdrTex.dispose();
            pmrem.dispose();
            this.hdriEnvRTs[kind] = rt;
          });
          this.applyEnvironmentForTod();
          this.map?.triggerRepaint();
        } catch (err) {
          hdrTex.dispose();
          console.warn(`HDRI PMREM failed (${url}), keeping RoomEnvironment fallback:`, err);
        }
      },
      undefined,
      (err) => {
        this.hdriLoading.delete(kind);
        console.warn(`Could not load HDRI sky (${url}), keeping RoomEnvironment fallback:`, err);
      },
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
    renderer.toneMappingExposure = SKY_PRESETS[this.timeOfDay].exposure;
    this.threeRenderer = renderer;

    // Instant zero-flicker RoomEnvironment fallback, then upgrade seamlessly to real coastal Goa HDRI!
    this.withPreservedGlState((r) => {
      try {
        const pmrem = new THREE.PMREMGenerator(r);
        pmrem.compileEquirectangularShader();
        const roomEnv = new RoomEnvironment();
        this.envMapRT = pmrem.fromScene(roomEnv, 0.04);
        roomEnv.dispose();
        pmrem.dispose();
      } catch (err) {
        console.warn('PMREM environment map skipped:', err);
      }
    });
    this.applyEnvironmentForTod();
  }

  private renderWithProjectionFix(scene: THREE.Scene): void {
    if (!this.threeRenderer) return;
    const gl = this.threeRenderer.getContext();
    this.threeRenderer.resetState();
    // MapLibre's Mercator frame (+X East, +Y South, +Z Up) maps right-handed Three.js
    // scenes (rotX(+PI/2): +X East, +Y Up, +Z North) with flipped screen-space triangle
    // winding (CW front faces) while keeping det(projMatrix) > 0 in left-handed NDC.
    // Swapping cullFace to FRONT restores proper outward culling for all FrontSide/BackSide meshes.
    gl.cullFace(gl.FRONT);
    try {
      this.threeRenderer.render(scene, this.threeCamera);
    } finally {
      gl.cullFace(gl.BACK);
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

        this.renderWithProjectionFix(lm.scene);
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
        const meterScale = merc.meterInMercatorCoordinateUnits() * 1.15;

        // Exact Mercator transform:
        // Three.js +Y = Up -> Mercator +Z; Three.js +Z = Forward -> Mercator -Y (North, yaw=0)
        // Bearing clockwise from North: yaw = +PI/2 -> East (+X)
        // Slope pitch tilts the whole chassis + tires along bridge ramps/hills, while
        // acceleration squat, brake dive, and cornering roll animate only `rig.bodyTilt`!
        this.transMat.makeTranslation(merc.x, merc.y, merc.z);
        this.scaleMat.makeScale(meterScale, meterScale, meterScale);
        this.rotYMat.makeRotationY(this.yaw);
        this.tiltMat.makeRotationX(this.roadSlopePitch);

        this.modelMatrix
          .copy(this.transMat)
          .multiply(this.scaleMat)
          .multiply(this.rotXMat)
          .multiply(this.rotYMat)
          .multiply(this.tiltMat);

        // Keep directional sun light anchored to true world compass direction regardless of car yaw (R_y^T * sunWorld)
        const cy = Math.cos(this.yaw);
        const sy = Math.sin(this.yaw);
        this.sunLight.position.set(
          this.sunWorldVec.x * cy - this.sunWorldVec.z * sy,
          this.sunWorldVec.y,
          this.sunWorldVec.x * sy + this.sunWorldVec.z * cy,
        );

        this.projMatrix.fromArray(options.defaultProjectionData.mainMatrix as ArrayLike<number>);
        this.threeCamera.matrixWorld.identity();
        this.threeCamera.matrixWorldInverse.identity();
        this.threeCamera.projectionMatrix.copy(this.projMatrix).multiply(this.modelMatrix);
        this.threeCamera.projectionMatrixInverse.copy(this.threeCamera.projectionMatrix).invert();

        this.rig.root.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) o.frustumCulled = false;
        });

        this.renderWithProjectionFix(this.threeScene);
      },
    };

    map.addLayer(landmarksLayer);
    map.addLayer(vehicleLayer);
  }

  private sampleSurfaceHeightFast(x: number, z: number): number {
    if (!this.world) return 0;
    const { lat, lon } = this.world.worldToLatLon(x, z);
    const realBridgeY = this.landmarks3D?.sampleBridgeDeckHeight(lat, lon) ?? null;
    const bridgeY = realBridgeY !== null ? realBridgeY : this.world.sampleBridgeHeight(x, z);
    const groundY = this.world.sampleHeight(x, z);
    if (bridgeY !== null && bridgeY > groundY - 0.5) return bridgeY + (realBridgeY !== null ? 0.08 : 0.5);
    return groundY + 0.25;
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
    // Allow true elevation-centered camera target in drive/intro/showcase modes; clamp to terrain in free-fly.
    map.setCenterClampedToGround(this.flightMode);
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

  private syncVehicleLights(braking: boolean): void {
    const tod = this.timeOfDay;
    const beamOp = tod === 'night' ? 0.28 : tod === 'sunset' ? 0.1 : tod === 'dawn' ? 0.08 : 0.0;
    const poolOp = tod === 'night' ? 0.36 : tod === 'sunset' ? 0.13 : tod === 'dawn' ? 0.1 : 0.0;
    const headEmissive = tod === 'night' ? 3.2 : tod === 'sunset' ? 1.95 : tod === 'dawn' ? 1.55 : 0.65;
    const tailBaseOp = tod === 'night' ? 0.22 : tod === 'sunset' ? 0.11 : tod === 'dawn' ? 0.09 : 0.0;
    const tailBrakeOp = tod === 'night' ? 0.68 : tod === 'sunset' ? 0.52 : tod === 'dawn' ? 0.48 : 0.36;
    const brakeEmissive = braking
      ? tod === 'night'
        ? 3.8
        : tod === 'sunset'
          ? 3.1
          : 2.7
      : tod === 'night'
        ? 1.35
        : tod === 'sunset'
          ? 0.85
          : 0.5;

    for (const m of this.rig.headlightMats) {
      m.emissiveIntensity = headEmissive;
    }
    this.rig.brakeLights.emissiveIntensity = brakeEmissive;
    if (this.rig.headlightBeams) {
      this.rig.headlightBeams.visible = beamOp > 0.005;
    }
    if (this.rig.headlightBeamMat) {
      this.rig.headlightBeamMat.opacity = beamOp;
    }
    if (this.rig.headlightPoolMat) {
      this.rig.headlightPoolMat.opacity = poolOp;
    }
    if (this.rig.headlightFlareMat) {
      this.rig.headlightFlareMat.opacity = tod === 'noon' ? 0.0 : tod === 'night' ? 0.72 : 0.42;
    }
    if (this.rig.taillightGlows) {
      const nextOp = braking ? tailBrakeOp : tailBaseOp;
      this.rig.taillightGlows.visible = nextOp > 0.005;
      if (this.rig.taillightGlowMat) {
        this.rig.taillightGlowMat.opacity = nextOp;
      }
    }
  }

  public playHorn(): void {
    this.audio.unlock();
    this.audio.playHorn(this.vehicleId);
    this.showToast(this.vehicleId === 'scooter' ? 'Beep beep!' : 'Honk!');
  }

  private latLonToAnchorLocal(lat: number, lon: number): { x: number; z: number } {
    const m = MercatorCoordinate.fromLngLat([lon, lat], 0);
    return {
      x: (m.x - this.anchorOrigin.x) / this.anchorMeterUnit,
      z: -(m.y - this.anchorOrigin.y) / this.anchorMeterUnit,
    };
  }

  private ensureFacadePatternsForTod(map: MapLibreMap, tod: TimeOfDay): void {
    if (!this.loadedFacadeTods.has(tod)) {
      for (const v of [0, 1, 2, 3, 4, 5] as const) {
        const id = getGoanFacadeImageId(tod, v);
        if (!map.hasImage(id)) {
          const img = createGoanFacadePattern(tod, v);
          map.addImage(id, img, { pixelRatio: 1 });
        }
      }
      this.loadedFacadeTods.add(tod);
    }
    if (map.getLayer('buildings-3d')) {
      try {
        const hExpr = ['abs', ['round', ['coalesce', ['to-number', ['get', 'render_height'], 6], 6]]];
        const expr = [
          'case',
          ['>=', hExpr, 20],
          [
            'match',
            ['%', hExpr, 2],
            0,
            getGoanFacadeImageId(tod, 4),
            getGoanFacadeImageId(tod, 1),
          ],
          [
            'match',
            ['%', hExpr, 6],
            0,
            getGoanFacadeImageId(tod, 0),
            1,
            getGoanFacadeImageId(tod, 1),
            2,
            getGoanFacadeImageId(tod, 2),
            3,
            getGoanFacadeImageId(tod, 3),
            4,
            getGoanFacadeImageId(tod, 5),
            getGoanFacadeImageId(tod, 4),
          ],
        ];
        map.setPaintProperty('buildings-3d', 'fill-extrusion-pattern', expr as never);
      } catch {
        // Fallback to flat Goan color palette if pattern expression rejected
      }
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

  public teleportLatLon(lat: number, lon: number, label?: string): void {
    if (!this.world) return;
    if (!this.started) this.startDriving();
    const wp = this.world.latLonToWorld(lat, lon);
    this.teleportTo(wp.x, wp.z, label);
  }

  public startDriving(): void {
    this.audio.unlock();
    this.started = true;
    this.flightMode = false;
    this.showcaseTarget = null;
    this.lastCamKey = '';
    this.configureInteractionForMode();
    if (this.map && this.world) {
      const camCenterX = this.pos.x + Math.sin(this.yaw) * 6;
      const camCenterZ = this.pos.z - Math.cos(this.yaw) * 6;
      const ll = this.world.worldToLatLon(camCenterX, camCenterZ);
      this.map.jumpTo({
        center: [ll.lon, ll.lat],
        elevation: this.altM + 0.65,
        zoom: 19.75,
        pitch: 74,
        bearing: (this.yaw * 180) / Math.PI,
        roll: 0,
      });
    }
    this.showToast('WASD drive · Shift boost · Space drift · C camera · V showcase · F explore');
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
    safeVis('real-road-footpath', mode === 'satellite');
    safeVis('real-road-sidewalk', mode === 'satellite');
    safeVis('real-road-shoulder', mode === 'satellite');
    safeVis('real-road-asphalt', mode === 'satellite');
    safeVis('real-road-median', mode === 'satellite');
    safeVis('real-road-lane-dashes', mode === 'satellite');
    safeVis('night-street-lamps', mode === 'satellite' && this.timeOfDay === 'night');
    safeVis('topo-base', mode === 'terrain');
    safeVis('hillshade-relief', true);
    safeVis('vector-land-bg', mode === 'streets');
    safeVis('vector-landuse-park', mode === 'streets');
    safeVis('vector-sand', mode === 'streets');
    safeVis('vector-water', mode === 'streets');
    safeVis('vector-roads-minor', mode === 'streets');
    safeVis('vector-roads-major', mode === 'streets');

    if (map.getLayer('hillshade-relief')) {
      map.setPaintProperty(
        'hillshade-relief',
        'hillshade-exaggeration',
        mode === 'satellite' ? 0.18 : 0.45,
      );
    }

    if (map.getLayer('buildings-3d')) {
      try {
        map.setLayerZoomRange('buildings-3d', 13.5, 17.6);
      } catch {
        // Ignore if style settling
      }
      map.setPaintProperty(
        'buildings-3d',
        'fill-extrusion-opacity',
        mode === 'satellite' ? 0.62 : mode === 'terrain' ? 0.82 : 0.92,
      );
      map.setPaintProperty(
        'buildings-3d',
        'fill-extrusion-color',
        mode === 'satellite'
          ? (SATELLITE_BUILDING_COLORS as never)
          : mode === 'terrain'
            ? '#dfd4c3'
            : '#e8e2d8',
      );
      this.ensureFacadePatternsForTod(map, this.timeOfDay);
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
    this.rig = buildVehicle(id, () => {
      this.syncVehicleLights(this.brakingActive);
      this.map?.triggerRepaint();
    });
    this.threeScene.add(this.rig.root);
    this.syncVehicleLights(this.brakingActive);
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
    this.sunWorldVec.set(...p.sunPos);
    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity;
    this.applyEnvironmentForTod();
    this.syncVehicleLights(this.brakingActive);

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
      try {
        map.setLight({
          anchor: 'map',
          color: p.lightColor,
          intensity: p.lightIntensity,
          position: p.lightPos,
        });
      } catch {
        // Ignore light errors if style still settling
      }
      if (map.getLayer('satellite-base')) {
        map.setPaintProperty('satellite-base', 'raster-brightness-min', p.satBrightnessMin);
        map.setPaintProperty('satellite-base', 'raster-brightness-max', p.satBrightnessMax);
        map.setPaintProperty('satellite-base', 'raster-saturation', p.satSaturation);
        map.setPaintProperty('satellite-base', 'raster-contrast', p.satContrast);
      }
      if (map.getLayer('hillshade-relief')) {
        map.setPaintProperty('hillshade-relief', 'hillshade-illumination-direction', p.hillshadeDir);
        map.setPaintProperty('hillshade-relief', 'hillshade-highlight-color', p.hillshadeHighlight);
        map.setPaintProperty('hillshade-relief', 'hillshade-shadow-color', p.hillshadeShadow);
      }
      if (map.getLayer('real-road-asphalt')) {
        const dark = tod === 'night';
        map.setPaintProperty('real-road-asphalt', 'line-color', [
          'match',
          ['get', 'class'],
          ['motorway', 'trunk'],
          dark ? '#181b23' : '#2e323a',
          ['primary', 'secondary'],
          dark ? '#1e222b' : '#353942',
          dark ? '#232833' : '#3e424b',
        ] as never);
      }
      if (map.getLayer('real-road-sidewalk')) {
        map.setPaintProperty(
          'real-road-sidewalk',
          'line-color',
          tod === 'night' ? '#252935' : tod === 'sunset' ? '#958473' : '#b6ae9f',
        );
      }
      if (map.getLayer('real-road-footpath')) {
        map.setPaintProperty(
          'real-road-footpath',
          'line-color',
          tod === 'night' ? '#20242e' : tod === 'sunset' ? '#86786a' : '#b8afa0',
        );
      }
      if (map.getLayer('night-street-lamps')) {
        map.setLayoutProperty(
          'night-street-lamps',
          'visibility',
          this.styleMode === 'satellite' && tod === 'night' ? 'visible' : 'none',
        );
      }
      this.ensureFacadePatternsForTod(map, tod);
      map.triggerRepaint();
    }
    this.emitHud();
  }

  public cycleCamera(): void {
    this.cameraMode =
      this.cameraMode === 'chase' ? 'hood' : this.cameraMode === 'hood' ? 'aerial' : 'chase';
    this.lastCamKey = '';
    this.emitHud();
  }

  public cycleShowcase(): void {
    if (!this.started || !this.map) return;
    if (this.flightMode) {
      this.flightMode = false;
      this.configureInteractionForMode();
    }
    const order: ShowcaseTarget[] = ['vehicle', 'atal-setu', 'new-zuari', null];
    const idx = order.indexOf(this.showcaseTarget);
    const next = order[(idx + 1) % order.length];
    this.showcaseTarget = next;
    this.showcaseZoomOffset = 0;
    this.showcasePauseUntil = 0;
    this.lastCamKey = '';
    this.container.style.cursor = next ? 'grab' : '';
    if (next === 'vehicle') {
      this.showcaseOrbitDeg = ((this.yaw * 180) / Math.PI + 148) % 360;
      this.showcasePitch = 73;
      this.rig.root.visible = true;
      this.showToast('Showcase: Vehicle 360° Orbit · Drag/scroll to inspect · V next · Esc/WASD exit');
    } else if (next === 'atal-setu') {
      this.showcaseOrbitDeg = -34;
      this.showcasePitch = ATAL_SETU_TARGET.pitch;
      this.rig.root.visible = true;
      this.showToast('Showcase: Atal Setu (3rd Mandovi Bridge) · Drag to inspect · V next');
    } else if (next === 'new-zuari') {
      this.showcaseOrbitDeg = 38;
      this.showcasePitch = NEW_ZUARI_TARGET.pitch;
      this.rig.root.visible = true;
      this.showToast('Showcase: New Zuari Bridge & Observatory · Drag to inspect · V exit');
    } else {
      this.showToast('Returned to Drive Camera');
    }
    this.emitHud();
  }

  private exitShowcase(announce: boolean): void {
    if (!this.showcaseTarget) return;
    this.showcaseTarget = null;
    this.showcaseDragging = false;
    this.container.style.cursor = '';
    this.lastCamKey = '';
    if (announce) this.showToast('Returned to Drive Camera');
  }

  public toggleFlightMode(): void {
    if (!this.flightMode && this.challenge && !this.challenge.finished) {
      this.showToast('Free-fly explore is disabled during route challenges');
      return;
    }
    this.exitShowcase(false);
    this.flightMode = !this.flightMode;
    this.autopilot = false;
    this.configureInteractionForMode();
    if (this.flightMode && this.map) {
      this.map.easeTo({ pitch: 58, zoom: Math.min(this.map.getZoom(), 14.8), roll: 0, duration: 550 });
      this.showToast('Free-Explore ON — drag, zoom & tilt anywhere in Goa');
    } else {
      this.lastCamKey = '';
      this.showToast('Drive Mode ON');
    }
    this.emitHud();
  }

  public toggleAutopilot(): void {
    if (!this.activeRoute || this.activeRoute.points.length < 2) {
      this.showToast('Pick a Goa destination first to start Auto-Cruise');
      return;
    }
    this.exitShowcase(false);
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
    if (this.challenge && !this.challenge.finished) {
      this.challenge = null;
      this.checkpointCoords = [];
      this.syncCheckpointLayer();
      this.showToast(`Teleported to ${label || 'pin'} — ranked challenge cancelled`);
    }
    this.exitShowcase(false);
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
    this.prevSpeed = 0;
    this.roadSlopePitch = 0;
    this.autopilot = false;
    this.lastCamKey = '';
    const ll = this.world.worldToLatLon(this.pos.x, this.pos.z);
    this.map?.jumpTo({
      center: [ll.lon, ll.lat],
      elevation: this.flightMode ? this.altM : this.cameraMode === 'hood' ? this.altM + 1.85 : this.altM + 0.6,
      zoom: this.flightMode ? 14.5 : this.cameraMode === 'aerial' ? 15.35 : 19.45,
      pitch: this.cameraMode === 'aerial' ? 52 : this.cameraMode === 'hood' ? 79.5 : 76.5,
      bearing: (this.yaw * 180) / Math.PI,
      roll: 0,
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
    this.prevSpeed = 0;
    this.roadSlopePitch = 0;
    this.currentNearestRoad = snap.name;
    this.altM = this.computeAltitudeM(this.pos.x, this.pos.z);
    this.lastCamKey = '';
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
    this.showcaseTarget = null;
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
    this.monuments3D?.update(this.elapsed, this.timeOfDay);
    const playerLl = this.world ? this.world.worldToLatLon(this.pos.x, this.pos.z) : { lat: INITIAL_LAT, lon: INITIAL_LNG };
    const localPlayer = this.latLonToAnchorLocal(playerLl.lat, playerLl.lon);
    const activeZoom = this.map?.getZoom() ?? 15.5;
    this.transitHubs3D?.update(this.elapsed, this.timeOfDay, playerLl.lat, playerLl.lon, activeZoom, this.styleMode === 'satellite');
    this.heroPlaces3D?.update(this.elapsed, this.timeOfDay, playerLl.lat, playerLl.lon, activeZoom, this.styleMode === 'satellite');
    this.waterAtmosphere3D?.update(this.elapsed, this.timeOfDay, localPlayer.x, localPlayer.z);
    this.districts3D?.update(this.elapsed, this.timeOfDay, localPlayer.x, localPlayer.z);
    this.towns3D?.update(this.elapsed, this.timeOfDay, false);
    this.traffic3D?.update(this.elapsed, this.timeOfDay, this.pos.x, this.pos.z);
    this.vehicleFx?.update(dt);

    if (this.map && this.mapLoaded) {
      if (!this.started) {
        // Gentle paced orbit framing Panaji, Mandovi casino boats & Atal Setu without choking software WebGL
        if (now - this.lastIntroTick >= 45) {
          this.lastIntroTick = now;
          this.map.setBearing((-42 + this.elapsed * 3.4) % 360);
        }
      } else if (this.showcaseTarget && !this.flightMode && this.world) {
        this.stepShowcase(dt);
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

  private stepShowcase(dt: number): void {
    if (!this.map || !this.world || !this.showcaseTarget) return;

    const driveInput =
      this.keys.has('KeyW') ||
      this.keys.has('KeyA') ||
      this.keys.has('KeyS') ||
      this.keys.has('KeyD') ||
      this.keys.has('ArrowUp') ||
      this.keys.has('ArrowDown') ||
      this.keys.has('ArrowLeft') ||
      this.keys.has('ArrowRight');
    if (driveInput) {
      this.exitShowcase(false);
      return;
    }

    // Smooth deceleration while orbiting if entered from motion
    this.speed *= Math.exp(-3.2 * dt);
    if (Math.abs(this.speed) < 0.8) {
      this.gear = 0;
      this.prevGear = 0;
      this.rpm = 0.06 + Math.sin(this.elapsed * 7) * 0.012;
    } else {
      this.rpm = Math.max(0.08, this.rpm * Math.exp(-3.0 * dt));
    }
    this.drifting = false;
    this.rig.bodyTilt.rotation.set(0, 0, 0);
    this.rig.root.visible = true;
    this.audio.updateEngine(0, false, false);
    this.brakingActive = false;
    this.syncVehicleLights(false);

    if (!this.showcaseDragging && this.elapsed >= this.showcasePauseUntil) {
      const rate = this.showcaseTarget === 'vehicle' ? 14 : 6.8;
      this.showcaseOrbitDeg = (this.showcaseOrbitDeg + rate * dt) % 360;
    }

    let lng = INITIAL_LNG;
    let lat = INITIAL_LAT;
    let elev = 20;
    let zoom = 16.5;

    if (this.showcaseTarget === 'vehicle') {
      const ll = this.world.worldToLatLon(this.pos.x, this.pos.z);
      lng = ll.lon;
      lat = ll.lat;
      elev = this.altM + 1.05;
      zoom = 19.75 + this.showcaseZoomOffset;
    } else if (this.showcaseTarget === 'atal-setu') {
      lng = ATAL_SETU_TARGET.lng;
      lat = ATAL_SETU_TARGET.lat;
      elev = ATAL_SETU_TARGET.altM;
      zoom = ATAL_SETU_TARGET.zoom + this.showcaseZoomOffset;
    } else if (this.showcaseTarget === 'new-zuari') {
      lng = NEW_ZUARI_TARGET.lng;
      lat = NEW_ZUARI_TARGET.lat;
      elev = NEW_ZUARI_TARGET.altM;
      zoom = NEW_ZUARI_TARGET.zoom + this.showcaseZoomOffset;
    }

    const key = `sc:${this.showcaseTarget},${lng.toFixed(6)},${lat.toFixed(6)},${elev.toFixed(1)},${zoom.toFixed(2)},${this.showcasePitch.toFixed(1)},${this.showcaseOrbitDeg.toFixed(2)}`;
    if (key !== this.lastCamKey) {
      this.lastCamKey = key;
      this.map.jumpTo({
        center: [lng, lat],
        elevation: elev,
        zoom,
        pitch: this.showcasePitch,
        bearing: this.showcaseOrbitDeg,
        roll: 0,
      });
    }
  }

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

    this.prevSpeed = this.speed;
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

    const speedFactor = Math.min(1, Math.abs(this.speed) / 11);
    const revSign = this.speed >= 0 ? 1 : -1;
    const steerRate =
      this.rig.turnRate * (braking ? 1.32 : 1.0) * (1 - Math.min(0.62, Math.abs(this.speed) / 92));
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
    this.onBridgeActive = bridgeY !== null;
    if (bridgeY !== null) {
      if (Math.hypot(nextLl.lat - 15.5026, nextLl.lon - 73.8371) < 0.009) this.currentBridgeName = 'atal';
      else if (Math.hypot(nextLl.lat - 15.4115, nextLl.lon - 73.9062) < 0.009) this.currentBridgeName = 'zuari';
      else this.currentBridgeName = 'other';
    } else {
      this.currentBridgeName = '';
    }

    // Detect road surface for physics drag, audio bed, dust plumes & HUD badge
    if (bridgeY !== null) {
      this.surface = 'bridge';
    } else if (
      nextLl.lat >= 15.4955 &&
      nextLl.lat <= 15.5005 &&
      nextLl.lon >= 73.8285 &&
      nextLl.lon <= 73.8345 &&
      this.currentNearestRoad.toLowerCase().includes('fontainhas')
    ) {
      this.surface = 'cobble';
    } else if (rawNext <= 3.6 && nextLl.lon < 73.812 && nextLl.lon > 73.72) {
      this.surface = 'sand';
    } else if (this.currentNearestRoad.length === 0 || this.currentNearestRoad === 'Off-Road') {
      this.surface = 'offroad';
    } else {
      this.surface = 'asphalt';
    }

    // Gentle traffic collision push-back against real moving Goa vehicles
    let resolvedX = cx;
    let resolvedZ = cz;
    if (this.traffic3D && !this.autopilot && Math.abs(this.speed) > 1.5) {
      const obs = this.traffic3D.getTrafficObstacles(cx, cz, 8);
      for (const o of obs) {
        const odx = cx - o.x;
        const odz = cz - o.z;
        const dist = Math.hypot(odx, odz);
        const minD = o.radius + (this.vehicleId === 'scooter' ? 0.9 : 1.75);
        if (dist > 0.01 && dist < minD) {
          const push = (minD - dist) * 0.55;
          resolvedX += (odx / dist) * push;
          resolvedZ += (odz / dist) * push;
          this.speed *= 0.52;
          this.bodyPitch += 0.025;
          this.audio.playJointThump(0.95);
          break;
        }
      }
    }

    const stepDist = Math.hypot(resolvedX - prevX, resolvedZ - prevZ);
    if (rawNext <= -1.8 && bridgeY === null) {
      this.speed *= -0.25;
    } else {
      if (this.surface === 'sand') this.speed *= Math.exp(-0.55 * dt);
      this.totalDistanceKm += stepDist / 1000;
      this.pos.x = resolvedX;
      this.pos.z = resolvedZ;
    }

    // Bridge expansion-joint rhythmic thump + subtle suspension jounce
    if (this.onBridgeActive && Math.abs(this.speed) > 6) {
      const interval = this.currentBridgeName === 'atal' ? 90 : this.currentBridgeName === 'zuari' ? 96 : 68;
      this.jointDistAccum += stepDist;
      if (this.jointDistAccum >= interval) {
        this.jointDistAccum -= interval;
        this.audio.playJointThump(Math.min(1, Math.abs(this.speed) / Math.max(1, this.rig.maxSpeed)));
        this.bodyPitch += 0.014;
      }
    }

    // Realistic 6-speed automatic gearbox + normalized RPM + upshift backfire pop!
    const spdAbs = Math.abs(this.speed);
    const speedFrac = Math.min(1.25, spdAbs / Math.max(1, this.rig.maxSpeed));
    const maxGears = this.vehicleId === 'scooter' ? 1 : 6;
    if (this.speed < -0.5) {
      this.gear = -1;
      this.rpm = Math.min(0.95, 0.22 + (spdAbs / 20) * 0.7);
    } else if (spdAbs < 0.8 && Math.abs(throttle) < 0.05) {
      this.gear = 0;
      this.rpm = 0.06 + Math.sin(this.elapsed * 7) * 0.012;
    } else {
      const gearFloat = Math.min(maxGears - 0.01, Math.max(0, speedFrac * maxGears * 0.92));
      this.gear = Math.max(1, Math.min(maxGears, Math.floor(gearFloat) + 1));
      const inGear = gearFloat - Math.floor(gearFloat);
      this.rpm = Math.max(
        0.18,
        Math.min(1.0, (boost && throttle > 0 ? 0.45 : 0.26) + inGear * 0.68 + (throttle > 0 ? 0.08 : -0.06)),
      );
    }
    if (this.gear > this.prevGear && this.gear >= 2 && this.prevGear >= 1 && throttle > 0.2) {
      this.shiftTimer = 0.12;
      this.audio.playShiftPop(this.vehicleId);
      if (this.vehicleFx && this.world) {
        const ll = this.world.worldToLatLon(this.pos.x, this.pos.z);
        const locP = this.latLonToAnchorLocal(ll.lat, ll.lon);
        const bx = -Math.sin(this.yaw) * 2.1;
        const bz = -Math.cos(this.yaw) * 2.1;
        this.vehicleFx.emitSmoke(locP.x + bx, this.altM + 0.35, locP.z + bz, bx * 2, 0.3, bz * 2, 'exhaust');
      }
    }
    this.prevGear = this.gear;
    if (this.shiftTimer > 0) this.shiftTimer = Math.max(0, this.shiftTimer - dt);

    // Drift state, fading skid decals & smoke/sand plumes via pooled VehicleFxSystem
    this.drifting =
      (braking && spdAbs > 10) ||
      (Math.abs(steerInput) > 0.65 && spdAbs > 38 && this.surface !== 'sand');
    const slipAmt = this.drifting
      ? Math.min(1, braking ? 0.9 : 0.48 + Math.abs(steerInput) * 0.3)
      : this.surface === 'sand' && spdAbs > 8
        ? 0.35
        : 0;

    if (this.vehicleFx && this.world && spdAbs > 5) {
      const rearDist = this.vehicleId === 'scooter' ? 0.55 : 1.45;
      const trackHalf = this.vehicleId === 'scooter' ? 0 : 0.85;
      const ll = this.world.worldToLatLon(this.pos.x, this.pos.z);
      const locP = this.latLonToAnchorLocal(ll.lat, ll.lon);
      // Anchor local space: yaw=0 -> North (+Z forward in anchor? Wait: -cos(yaw) in world -Z -> +Z North in anchor!)
      const fwdAX = Math.sin(this.yaw);
      const fwdAZ = Math.cos(this.yaw);
      const rightAX = Math.cos(this.yaw);
      const rightAZ = -Math.sin(this.yaw);
      const backX = locP.x - fwdAX * rearDist;
      const backZ = locP.z - fwdAZ * rearDist;

      if (this.drifting) {
        this.skidAccum += dt;
        if (this.skidAccum >= 0.045) {
          this.skidAccum = 0;
          const sides = trackHalf > 0 ? [-trackHalf, trackHalf] : [0];
          for (const s of sides) {
            this.vehicleFx.addSkidMark(
              backX + rightAX * s,
              this.altM + 0.05,
              backZ + rightAZ * s,
              this.yaw,
              this.vehicleId === 'scooter' ? 0.16 : 0.28,
              0.52,
            );
          }
        }
      }
      if (this.drifting || (this.surface === 'sand' && spdAbs > 10)) {
        this.smokeAccum += dt;
        if (this.smokeAccum >= 0.06) {
          this.smokeAccum = 0;
          const kind = this.surface === 'sand' ? 'sand' : 'tire';
          const s = trackHalf > 0 ? (Math.random() > 0.5 ? trackHalf : -trackHalf) : 0;
          this.vehicleFx.emitSmoke(
            backX + rightAX * s,
            this.altM + 0.16,
            backZ + rightAZ * s,
            -fwdAX * 1.4 + (Math.random() - 0.5) * 0.8,
            0.55 + Math.random() * 0.35,
            -fwdAZ * 1.4 + (Math.random() - 0.5) * 0.8,
            kind,
          );
        }
      }
    }

    const targetAlt = this.computeAltitudeM(this.pos.x, this.pos.z);
    this.altM += (targetAlt - this.altM) * Math.min(1, dt * 14);

    // Probe road slope pitch (+/-4m along heading) without extra MapLibre tile queries
    const fwdX = Math.sin(this.yaw) * 4;
    const fwdZ = -Math.cos(this.yaw) * 4;
    const aheadH = this.sampleSurfaceHeightFast(this.pos.x + fwdX, this.pos.z + fwdZ);
    const behindH = this.sampleSurfaceHeightFast(this.pos.x - fwdX, this.pos.z - fwdZ);
    // Negative rotX raises +Z nose uphill!
    const targetSlope = Math.max(-0.22, Math.min(0.22, -Math.atan2(aheadH - behindH, 8)));
    this.roadSlopePitch += (targetSlope - this.roadSlopePitch) * Math.min(1, dt * 8);

    // Realistic suspension squat/dive & cornering body roll on `rig.bodyTilt` (wheels stay planted!)
    const accelG = Math.max(-65, Math.min(65, (this.speed - this.prevSpeed) / Math.max(0.008, dt)));
    const targetSuspPitch = Math.max(-0.075, Math.min(0.085, -accelG * 0.001));
    this.bodyPitch += (targetSuspPitch - this.bodyPitch) * Math.min(1, dt * 9);

    const rollScale = this.vehicleId === 'scooter' ? -0.28 : this.vehicleId === 'suv' ? 0.11 : 0.075;
    const targetRoll = steerInput * Math.min(1, Math.abs(this.speed) / 48) * rollScale;
    this.bodyRoll += (targetRoll - this.bodyRoll) * Math.min(1, dt * 9);

    // Subtle idle engine breathing micro-vibration
    const idleMix = Math.max(0, 1 - Math.abs(this.speed) / 14);
    this.rig.bodyTilt.rotation.set(this.bodyPitch, 0, this.bodyRoll);
    this.rig.bodyTilt.position.y = Math.sin(this.elapsed * 34) * 0.006 * idleMix;

    this.steerAngle += (steerInput * 0.42 - this.steerAngle) * Math.min(1, dt * 13);
    this.brakingActive = braking || throttle < 0;
    this.syncVehicleLights(this.brakingActive);

    const wheelDelta = (this.speed * dt) / Math.max(0.2, this.rig.wheelRadius);
    for (let i = 0; i < this.rig.wheels.length; i++) {
      this.rig.wheels[i].rotation.x += wheelDelta * this.rig.wheelSpinSign;
    }
    for (let i = 0; i < this.rig.frontWheelSteer.length; i++) {
      this.rig.frontWheelSteer[i].rotation.y = this.rig.isRealGlb ? this.steerAngle : -this.steerAngle;
    }
    const coastalMix = Math.max(0, Math.min(1, 1 - Math.max(0, nextLl.lon - 73.79) / 0.08));
    this.audio.updateEngine(Math.abs(this.speed) / this.rig.maxSpeed, boost && throttle > 0, true, {
      vehicle: this.vehicleId,
      rpm: this.rpm,
      gear: this.gear,
      throttle: Math.max(0, throttle),
      slip: slipAmt,
      surface: this.surface,
      coastalMix,
    });

    // True 3D chase camera anchored to exact vehicle elevation (stays locked on Atal Setu / New Zuari / hills!)
    const speedRatio = Math.min(1, Math.abs(this.speed) / 82);
    const lookAheadM =
      this.cameraMode === 'hood'
        ? 24 + Math.min(16, Math.abs(this.speed) * 0.18)
        : this.cameraMode === 'aerial'
          ? 14
          : 6 + Math.min(10, Math.abs(this.speed) * 0.12);
    const camCenterX = this.pos.x + Math.sin(this.yaw) * lookAheadM;
    const camCenterZ = this.pos.z - Math.cos(this.yaw) * lookAheadM;
    const ll = this.world.worldToLatLon(camCenterX, camCenterZ);

    const zoom =
      this.cameraMode === 'hood'
        ? 20.1 - speedRatio * 0.3
        : this.cameraMode === 'aerial'
          ? 15.4
          : 19.75 - speedRatio * 0.65;
    const pitch =
      this.cameraMode === 'hood'
        ? 79.5
        : this.cameraMode === 'aerial'
          ? 52
          : 74 - speedRatio * 2.2;
    const camElev =
      this.cameraMode === 'hood'
        ? this.altM + 1.85
        : this.cameraMode === 'aerial'
          ? this.altM
          : this.altM + 0.65;
    const camRoll =
      this.cameraMode === 'aerial'
        ? 0
        : this.cameraMode === 'hood'
          ? Math.max(-0.9, Math.min(0.9, this.bodyRoll * 6.5))
          : Math.max(-1.35, Math.min(1.35, this.bodyRoll * 9.5));

    const bearing = (this.yaw * 180) / Math.PI;
    const camKey = `${ll.lon.toFixed(6)},${ll.lat.toFixed(6)},${camElev.toFixed(2)},${zoom.toFixed(3)},${pitch.toFixed(2)},${bearing.toFixed(2)},${camRoll.toFixed(2)},${this.roadSlopePitch.toFixed(3)},${this.bodyRoll.toFixed(3)},${this.bodyPitch.toFixed(3)}`;
    this.rig.root.visible = this.cameraMode !== 'hood';
    if (camKey !== this.lastCamKey) {
      this.lastCamKey = camKey;
      this.map.jumpTo({
        center: [ll.lon, ll.lat],
        elevation: camElev,
        zoom,
        pitch,
        bearing,
        roll: camRoll,
      });
    } else if (this.elapsed - this.lastAnimRepaint > (Math.abs(this.speed) < 0.25 && !this.brakingActive ? 1.5 : 0.35)) {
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

    // Live road name & off-road detection
    if (this.onBridgeActive) {
      this.currentNearestRoad =
        this.currentBridgeName === 'atal'
          ? 'Atal Setu Bridge'
          : this.currentBridgeName === 'zuari'
            ? 'New Zuari Bridge'
            : 'Goa Bridge';
    } else {
      const snap = findNearestRoadSnap(this.world, this.pos.x, this.pos.z);
      const snapDist = Math.hypot(snap.x - this.pos.x, snap.z - this.pos.z);
      this.currentNearestRoad = snapDist <= 42 ? snap.name || 'Goa Road' : 'Off-Road';
    }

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
    const deg = this.showcaseTarget
      ? ((this.showcaseOrbitDeg % 360) + 360) % 360
      : ((this.yaw * 180) / Math.PI + 360) % 360;

    this.onHud({
      ready: this.ready,
      started: this.started,
      loadingLabel: this.loadingLabel,
      loadingPct: this.loadingPct,
      speedKmh: Math.round(Math.abs(this.speed) * 3.6),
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
      gear: this.gear,
      rpm: this.rpm,
      surface: this.surface,
      drifting: this.drifting,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.container.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.container.removeEventListener('wheel', this.handleWheel);
    this.container.style.cursor = '';
    this.audio.dispose();
    this.vehicleFx?.dispose();
    this.vehicleFx = null;
    this.traffic3D?.dispose();
    this.traffic3D = null;
    this.heroPlaces3D?.dispose();
    this.heroPlaces3D = null;
    this.transitHubs3D?.dispose();
    this.transitHubs3D = null;
    this.towns3D?.dispose();
    this.towns3D = null;
    this.districts3D?.dispose();
    this.districts3D = null;
    this.waterAtmosphere3D?.dispose();
    this.waterAtmosphere3D = null;
    this.monuments3D?.dispose();
    this.monuments3D = null;
    this.landmarks3D?.dispose();
    this.landmarks3D = null;
    this.envMapRT?.dispose();
    this.envMapRT = null;
    Object.values(this.hdriEnvRTs).forEach((rt) => rt?.dispose());
    this.hdriEnvRTs = {};
    this.threeRenderer?.dispose();
    this.threeRenderer = null;
    this.map?.remove();
    this.map = null;
  }
}
