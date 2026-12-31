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
import { loadGoaWorld, type GoaWorldData } from './goaData';
import { loadGoaLandmarks3D, type GoaLandmarksController } from './goaLandmarks3D';
import { loadGoaMonuments3D, type GoaMonumentsController } from './goaMonuments3D';
import { loadGoaWaterAtmosphere3D, type WaterAtmosphereController } from './goaWaterAtmosphere3D';
import { loadGoaDistricts3D, type GoaDistrictsController } from './goaDistricts3D';
import { loadGoaTowns3D, type GoaTownsController } from './goaTowns3D';
import { loadGoaTransitHubs3D, type GoaTransitHubsController } from './goaTransitHubs3D';
import { loadGoaHeroPlaces3D, type GoaHeroPlacesController } from './goaHeroPlaces3D';
import { createGoaLiveTileDetail3D, type GoaLiveTileDetailController } from './goaLiveTileDetail3D';
import { createGoanFacadePattern, getGoanFacadeImageId } from './goaBuildingTextures';
import { loadGoaTransitSim, type GoaTransitSim } from './goaTransitSim';
import { buildTransitModel, type TransitModelHandle } from './goaTransitModels3D';
import type { TimeOfDay } from '../types/goa';
import {
  DEFAULT_LAYER_PREFS,
  DEFAULT_TRANSIT_FILTERS,
  TRANSIT_MODE_COLORS,
  type FollowCameraMode,
  type LiveTimeMode,
  type LiveTransitSnapshot,
  type LiveVehicle,
  type SearchEntry,
  type TransitLayerPrefs,
  type TransitMode,
  type TransitStop,
} from '../types/transit';

setWorkerUrl('/workers/maplibre-gl-worker.mjs');

const ANCHOR_LNG = 73.83645;
const ANCHOR_LAT = 15.5020;
const TERRAIN_EXAGGERATION = 1.45;
const DEG2RAD = Math.PI / 180;
const MAX_ROAD_INSTANCES = 140;

const LANDING_VIEW = {
  lat: 15.5005,
  lon: 73.8330,
  zoom: 15.3,
  pitch: 60,
  bearing: -28,
};

const GOA_BOUNDS: [[number, number], [number, number]] = [
  [73.68, 14.89],
  [74.33, 15.77],
];

const WORLD_3D_MIN_ZOOM = 10.6;
const BRIDGE_3D_MIN_ZOOM = 10.0;
const WATER_3D_MIN_ZOOM = 10.2;

const DELAY_COLOR_OK = '#7fd8a8';
const DELAY_COLOR_LATE = '#ffc65c';
const DELAY_COLOR_VLATE = '#ff8a6b';

export interface ProjectedVehicleBadge {
  id: string;
  code: string;
  mode: TransitMode;
  color: string;
  x: number;
  y: number;
  selected: boolean;
  speedKmh: number;
  delayMin: number;
}

export interface ProjectedHubBadge {
  id: string;
  name: string;
  count: number;
  kind: 'scooter' | 'bike';
  x: number;
  y: number;
}

export interface ProjectedStationBadge {
  id: string;
  name: string;
  kind: TransitStop['kind'];
  x: number;
  y: number;
}

export interface ProjectedBadges {
  vehicles: ProjectedVehicleBadge[];
  hubs: ProjectedHubBadge[];
  stations: ProjectedStationBadge[];
}

export interface GoaLiveEngineOptions {
  container: HTMLElement;
  initialFilters?: Partial<Record<TransitMode, boolean>>;
  initialPrefs?: Partial<TransitLayerPrefs>;
  onSnapshot: (snapshot: LiveTransitSnapshot) => void;
  onProjectedBadges?: (badges: ProjectedBadges) => void;
  onReady?: () => void;
  onError?: (err: Error) => void;
}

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
  envIntensity: number;
  exposure: number;
  satBrightnessMin: number;
  satBrightnessMax: number;
  satSaturation: number;
  satContrast: number;
  lightColor: string;
  lightIntensity: number;
  lightPos: [number, number, number];
  nightFactor: number;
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
    envIntensity: 1.05,
    exposure: 1.05,
    satBrightnessMin: 0.02,
    satBrightnessMax: 0.96,
    satSaturation: 0.16,
    satContrast: 0.14,
    lightColor: '#ffd2a1',
    lightIntensity: 0.56,
    lightPos: [1.35, 255, 62],
    nightFactor: 0.55,
  },
  noon: {
    skyColor: '#2173bc',
    horizonColor: '#c7e7f7',
    fogColor: '#cbe4ef',
    atmosphereBlend: 0.54,
    sunColor: 0xfff8ea,
    sunIntensity: 2.75,
    sunPos: [-28, 86, 36],
    hemiSky: 0xd9efff,
    hemiGround: 0x455841,
    hemiIntensity: 1.2,
    hdriKind: 'day',
    envIntensity: 1.02,
    exposure: 1.03,
    satBrightnessMin: 0.01,
    satBrightnessMax: 1.0,
    satSaturation: 0.12,
    satContrast: 0.12,
    lightColor: '#fff9ed',
    lightIntensity: 0.44,
    lightPos: [1.15, 195, 28],
    nightFactor: 0.0,
  },
  dawn: {
    skyColor: '#2b4770',
    horizonColor: '#f5c2ae',
    fogColor: '#e5c6b9',
    atmosphereBlend: 0.72,
    sunColor: 0xffd9b5,
    sunIntensity: 2.05,
    sunPos: [68, 34, 24],
    hemiSky: 0xe6d2df,
    hemiGround: 0x2f3d34,
    hemiIntensity: 0.98,
    hdriKind: 'sunset',
    envIntensity: 0.96,
    exposure: 1.04,
    satBrightnessMin: 0.01,
    satBrightnessMax: 0.92,
    satSaturation: 0.02,
    satContrast: 0.1,
    lightColor: '#ffdfcc',
    lightIntensity: 0.5,
    lightPos: [1.35, 95, 58],
    nightFactor: 0.4,
  },
  night: {
    skyColor: '#0e1526',
    horizonColor: '#2c2235',
    fogColor: '#1e1c2c',
    atmosphereBlend: 0.78,
    sunColor: 0xaac4f2,
    sunIntensity: 0.95,
    sunPos: [-40, 58, 46],
    hemiSky: 0x354d75,
    hemiGround: 0x161420,
    hemiIntensity: 0.78,
    hdriKind: 'sunset',
    envIntensity: 0.44,
    exposure: 1.08,
    satBrightnessMin: 0.03,
    satBrightnessMax: 0.56,
    satSaturation: -0.18,
    satContrast: 0.24,
    lightColor: '#b5caf2',
    lightIntensity: 0.42,
    lightPos: [1.25, 230, 48],
    nightFactor: 1.0,
  },
};

const BUILDING_HEIGHT_EXPR = ['coalesce', ['to-number', ['get', 'render_height'], 6], 6];
const BUILDING_VARIANT_HASH_EXPR = ['%', ['abs', ['round', ['*', BUILDING_HEIGHT_EXPR, 7]]], 6];

const SATELLITE_BUILDING_COLORS = [
  'match',
  BUILDING_VARIANT_HASH_EXPR,
  0, '#d4983c', // Fontainhas Ochre / Mustard
  1, '#cf765c', // Terracotta Coral / Warm Ivory
  2, '#4a6e98', // Indigo Blue / Seafoam
  3, '#d6af7d', // Bazaar Shophouse sand
  4, '#8fa6b5', // Modern Glass & Concrete
  '#9ab5a3',    // Coastal Sage-Mint / Sand Villa
];

const VECTOR_BUILDING_COLORS_LIGHT = [
  'match',
  BUILDING_VARIANT_HASH_EXPR,
  0, '#e3dbcc', // warm parchment ivory
  1, '#dfd5c3', // muted coastal sandstone
  2, '#d6cfc2', // pale limestone
  3, '#e7dfd0', // cream plaster
  4, '#d9d4cb', // architectural concrete
  '#e0d8c8',    // soft sand
];

const VECTOR_BUILDING_COLORS_DARK = [
  'match',
  BUILDING_VARIANT_HASH_EXPR,
  0, '#323044', // twilight slate-plum
  1, '#393246', // muted warm dusk brick
  2, '#282c3f', // coastal indigo-slate
  3, '#342e3e', // dusk sandstone
  4, '#2d3242', // steel-slate tower
  '#2f3041',    // soft twilight block
];

const NIGHT_VECTOR_FACADE_ID = 'ovnl-night-facade-v1';

function createOvnlNightFacadeImage(variant: number): {
  width: number;
  height: number;
  data: Uint8ClampedArray;
} {
  const size = 128;
  const data = new Uint8ClampedArray(size * size * 4);
  const bases: Array<[number, number, number]> = [
    [42, 40, 56],
    [48, 42, 58],
    [36, 40, 56],
  ];
  const [br, bg, bb] = bases[variant % bases.length];
  let seed = 1337 + variant * 919;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let y = 0; y < size; y++) {
    const shade = 0.85 + 0.25 * (1 - y / size);
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      data[i] = Math.round(br * shade);
      data[i + 1] = Math.round(bg * shade);
      data[i + 2] = Math.round(bb * shade);
      data[i + 3] = 255;
    }
  }

  // Paint warm amber & cool soft interior window grids like OVNL dark mode
  const cellW = 16;
  const cellH = 16;
  for (let row = 0; row < size / cellH; row++) {
    const floorChance = row === 7 ? 0.55 : 0.3;
    for (let col = 0; col < size / cellW; col++) {
      if (rand() > floorChance) continue;
      const warm = rand() < 0.78;
      const bright = 0.72 + rand() * 0.28;
      const wr = Math.round((warm ? 255 : 210) * bright);
      const wg = Math.round((warm ? 204 : 226) * bright);
      const wb = Math.round((warm ? 118 : 255) * bright);
      const x0 = col * cellW + 4;
      const y0 = row * cellH + 5;
      for (let yy = y0; yy < y0 + 7; yy++) {
        for (let xx = x0; xx < x0 + 8; xx++) {
          const i = (yy * size + xx) * 4;
          data[i] = wr;
          data[i + 1] = wg;
          data[i + 2] = wb;
          data[i + 3] = 255;
        }
      }
    }
  }
  return { width: size, height: size, data };
}

const MODE_BADGE_PRIORITY: Record<TransitMode, number> = {
  train: 6,
  plane: 5,
  emergency: 4,
  ferry: 3,
  ship: 2,
  bus: 1,
  road: 0,
};

const STATION_KIND_PRIORITY: Record<TransitStop['kind'], number> = {
  airport: 5,
  rail: 4,
  port: 3,
  ferry: 2,
  bus: 1,
};

function makeMercatorLocalizer(anchorLng: number, anchorLat: number) {
  const origin = MercatorCoordinate.fromLngLat([anchorLng, anchorLat], 0);
  const meterUnit = origin.meterInMercatorCoordinateUnits();
  return {
    origin,
    meterUnit,
    toLocal(lon: number, lat: number): { x: number; z: number } {
      const m = MercatorCoordinate.fromLngLat([lon, lat], 0);
      return {
        x: (m.x - origin.x) / meterUnit,
        z: -(m.y - origin.y) / meterUnit,
      };
    },
  };
}

function resolveIstTime(): { tod: TimeOfDay; clockText: string } {
  const istMs = Date.now() + 5.5 * 3600_000;
  const d = new Date(istMs);
  const hh = d.getUTCHours();
  const mm = d.getUTCMinutes();
  const ss = d.getUTCSeconds();
  const dec = hh + mm / 60;
  let tod: TimeOfDay = 'night';
  if (dec >= 5.5 && dec < 7.75) tod = 'dawn';
  else if (dec >= 7.75 && dec < 17.0) tod = 'noon';
  else if (dec >= 17.0 && dec < 19.25) tod = 'sunset';
  const pad = (n: number) => String(n).padStart(2, '0');
  return { tod, clockText: `${pad(hh)}:${pad(mm)}:${pad(ss)} IST` };
}

function resolveTimeMode(mode: LiveTimeMode): TimeOfDay {
  if (mode === 'live') return resolveIstTime().tod;
  if (mode === 'day') return 'noon';
  return mode;
}

function getVehicleDisplayColor(v: LiveVehicle, colorBy: TransitLayerPrefs['colorBy']): string {
  if (colorBy === 'delay') {
    if (v.delayMin <= 0) return DELAY_COLOR_OK;
    if (v.delayMin <= 4) return DELAY_COLOR_LATE;
    return DELAY_COLOR_VLATE;
  }
  return v.color || TRANSIT_MODE_COLORS[v.mode];
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function shortestAngleDeltaDeg(from: number, to: number): number {
  let diff = ((to - from + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return diff;
}

function isBridgeFriendlyBusRoute(v: LiveVehicle): boolean {
  const s = `${v.routeId} ${v.routeName} ${v.code} ${v.destination} ${v.origin}`.toLowerCase();
  return (
    s.includes('atal') ||
    s.includes('zuari') ||
    s.includes('mandovi') ||
    s.includes('nh-66') ||
    s.includes('nh66') ||
    s.includes('ev-1') ||
    s.includes('ev-2') ||
    s.includes('ktc-101') ||
    s.includes('ktc-102') ||
    s.includes('ktc-103') ||
    s.includes('ktc-104') ||
    s.includes('ktc-111') ||
    s.includes('mapusa') ||
    s.includes('margao') ||
    s.includes('vasco') ||
    s.includes('porvorim') ||
    s.includes('mopa') ||
    s.includes('dabolim')
  );
}

function buildGoaLiveStyle(): StyleSpecification {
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
        paint: { 'background-color': '#1b1b26' },
      },
      // Vector base sits UNDER satellite-base so unloaded Esri tiles never show black voids
      {
        id: 'vector-landuse-park',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        layout: { visibility: 'visible' },
        filter: ['in', 'class', 'wood', 'grass', 'farmland'],
        paint: { 'fill-color': '#1d232b', 'fill-opacity': 0.92 },
      },
      {
        id: 'vector-sand',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        layout: { visibility: 'visible' },
        filter: ['==', 'class', 'sand'],
        paint: { 'fill-color': '#27242c' },
      },
      {
        id: 'vector-water',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'water',
        layout: { visibility: 'visible' },
        paint: { 'fill-color': '#1f283d' },
      },
      {
        id: 'vector-roads-minor',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        layout: { visibility: 'visible', 'line-cap': 'round', 'line-join': 'round' },
        filter: ['in', 'class', 'minor', 'service', 'tertiary'],
        paint: {
          'line-color': '#262838',
          'line-width': ['interpolate', ['linear'], ['zoom'], 10.5, 0.6, 14, 2.4, 18, 8.5],
        },
      },
      {
        id: 'vector-roads-major',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        layout: { visibility: 'visible', 'line-cap': 'round', 'line-join': 'round' },
        filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary'],
        paint: {
          'line-color': [
            'match',
            ['get', 'class'],
            ['motorway', 'trunk'],
            '#424660',
            'primary',
            '#363950',
            '#2e3144',
          ],
          'line-width': ['interpolate', ['linear'], ['zoom'], 9.5, 1.4, 14, 4.4, 18, 13],
        },
      },
      {
        id: 'satellite-base',
        type: 'raster',
        source: 'satellite',
        layout: { visibility: 'visible' },
        paint: {
          'raster-fade-duration': 90,
          'raster-brightness-min': 0.02,
          'raster-brightness-max': 0.96,
          'raster-saturation': 0.16,
          'raster-contrast': 0.14,
        },
      },
      // Google 3D-style modeled road stack on top of satellite imagery (terrain-draped)
      {
        id: 'real-road-footpath',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 14.5,
        layout: { visibility: 'visible', 'line-cap': 'round', 'line-join': 'round' },
        filter: ['in', 'class', 'track', 'path', 'pedestrian', 'service'],
        paint: {
          'line-color': '#c7beae',
          'line-width': ['interpolate', ['linear'], ['zoom'], 14.5, 1.2, 16.5, 3.0, 19, 6.5],
          'line-opacity': 0.58,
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
          'line-color': '#d2c9b8',
          'line-width': ['interpolate', ['linear'], ['zoom'], 13, 2.2, 15, 7.2, 17, 16.5, 19, 32],
          'line-opacity': 0.72,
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
          'line-color': '#20232a',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11.4, 2.6, 14, 7.8, 16.5, 16.5, 19, 34],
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
            '#343840',
            ['primary', 'secondary'],
            '#3a3e47',
            '#42464f',
          ],
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            11.4, ['match', ['get', 'class'], ['motorway', 'trunk'], 1.8, 'primary', 1.3, 0.7],
            14, ['match', ['get', 'class'], ['motorway', 'trunk'], 5.8, 'primary', 4.6, 'secondary', 3.8, 2.2],
            16.5, ['match', ['get', 'class'], ['motorway', 'trunk'], 13.5, 'primary', 11.0, 'secondary', 9.0, 5.4],
            19, ['match', ['get', 'class'], ['motorway', 'trunk'], 28.0, 'primary', 22.0, 'secondary', 18.0, 11.5],
          ],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 11.4, 0.55, 13.5, 0.86, 19, 0.9],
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
          'line-width': ['interpolate', ['linear'], ['zoom'], 13.8, 0.5, 16, 1.3, 19, 2.6],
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
          'line-width': ['interpolate', ['linear'], ['zoom'], 14.2, 0.45, 16.5, 0.95, 19, 1.8],
          'line-dasharray': [2.4, 2.8],
          'line-opacity': 0.72,
        },
      },
      // OVNL-style illuminated night road ribbons & warm streetlight pinpoints
      {
        id: 'night-road-glow',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
        filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary', 'tertiary'],
        paint: {
          'line-color': [
            'match',
            ['get', 'class'],
            ['motorway', 'trunk'],
            '#ffd7a6',
            'primary',
            '#d9c6ff',
            '#c8d4ff',
          ],
          'line-width': ['interpolate', ['linear'], ['zoom'], 9.5, 2.2, 14, 6.5, 18, 14],
          'line-blur': 3.5,
          'line-opacity': 0.14,
        },
      },
      {
        id: 'night-road-core',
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
            '#ffe2b4',
            '#cfd8f5',
          ],
          'line-width': ['interpolate', ['linear'], ['zoom'], 9.5, 0.7, 14, 1.4, 18, 2.8],
          'line-opacity': 0.24,
        },
      },
      {
        id: 'night-street-lamps',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 12.6,
        layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
        filter: ['in', 'class', 'minor', 'service', 'tertiary', 'secondary', 'primary'],
        paint: {
          'line-color': '#ffdf9f',
          'line-width': ['interpolate', ['linear'], ['zoom'], 12.6, 1.5, 15, 2.2, 18, 3.2],
          'line-dasharray': [0.1, 10],
          'line-opacity': 0.36,
        },
      },
      // Continuous Google-3D-style OSM buildings (no zoom-17.4 fade-out gap!)
      {
        id: 'buildings-3d-realistic',
        type: 'fill-extrusion',
        source: 'openmaptiles',
        'source-layer': 'building',
        minzoom: 12.8,
        maxzoom: 19.5,
        layout: { visibility: 'visible' },
        filter: ['!', ['has', 'hide_3d']],
        paint: {
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 6],
          'fill-extrusion-color': SATELLITE_BUILDING_COLORS as never,
          'fill-extrusion-vertical-gradient': true,
          'fill-extrusion-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            12.8, 0.35,
            14.0, 0.88,
            19.5, 0.95,
          ],
        },
      },
      {
        id: 'buildings-3d-vector',
        type: 'fill-extrusion',
        source: 'openmaptiles',
        'source-layer': 'building',
        minzoom: 12.2,
        maxzoom: 18.6,
        layout: { visibility: 'none' },
        filter: ['!', ['has', 'hide_3d']],
        paint: {
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 6],
          'fill-extrusion-color': VECTOR_BUILDING_COLORS_DARK as never,
          'fill-extrusion-vertical-gradient': true,
          'fill-extrusion-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            12.2, 0.74,
            13.4, 0.9,
            16.8, 0.84,
            18.4, 0.45,
          ],
        },
      },
      {
        id: 'road-labels',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'transportation_name',
        minzoom: 12.5,
        layout: {
          visibility: 'visible',
          'symbol-placement': 'line',
          'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': 11,
        },
        paint: {
          'text-color': '#ffffff',
          'text-halo-color': 'rgba(10, 22, 30, 0.88)',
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

interface ModelCacheEntry {
  handle: TransitModelHandle;
  mode: TransitMode;
  variant: string;
  colorHex: string;
}

export class GoaLiveEngine {
  private container: HTMLElement;
  private onSnapshot: (snapshot: LiveTransitSnapshot) => void;
  private onProjectedBadges?: (badges: ProjectedBadges) => void;
  private onReady?: () => void;
  private onError?: (err: Error) => void;

  private filters: Record<TransitMode, boolean>;
  private prefs: TransitLayerPrefs;
  private effectiveTod: TimeOfDay = 'sunset';
  private clockText = '';

  private map: MapLibreMap | null = null;
  private mapLoaded = false;

  private world: GoaWorldData | null = null;
  private sim: GoaTransitSim | null = null;

  private loc = makeMercatorLocalizer(ANCHOR_LNG, ANCHOR_LAT);
  private anchorOrigin = this.loc.origin;
  private anchorMeterUnit = this.loc.meterUnit;

  // Shared Three.js renderer inside MapLibre WebGL context
  private threeRenderer: THREE.WebGLRenderer | null = null;
  private envMapRT: THREE.WebGLRenderTarget | null = null;
  private hdriEnvRTs: Partial<Record<'day' | 'sunset', THREE.WebGLRenderTarget>> = {};
  private hdriLoading = new Set<'day' | 'sunset'>();
  private hdriAllowed = false;
  private hdriDeferTimer: number | null = null;
  private threeCamera = new THREE.Camera();
  private pendingTargetRegion: { lat: number; lon: number; zoom: number; expiresAtMs: number } | null = null;

  // Existing photoreal Goa 3D world assets (photoreal facades gated strictly to Realistic mode)
  private landmarks3D: GoaLandmarksController | null = null;
  private monuments3D: GoaMonumentsController | null = null;
  private waterAtmosphere3D: WaterAtmosphereController | null = null;
  private districts3D: GoaDistrictsController | null = null;
  private towns3D: GoaTownsController | null = null;
  private transitHubs3D: GoaTransitHubsController | null = null;
  private heroPlaces3D: GoaHeroPlacesController | null = null;
  private liveTileDetail3D: GoaLiveTileDetailController | null = null;
  private loadedFacadeTods = new Set<TimeOfDay>();
  private treeVisibilityGroups: THREE.Object3D[] = [];
  private treeObjectsScanned = false;

  // Live 3D transit scene (always visible in both Realistic & Vector modes)
  private transitScene = new THREE.Scene();
  private transitRoot = new THREE.Group();
  private transitSunLight: THREE.DirectionalLight;
  private transitHemiLight: THREE.HemisphereLight;
  private modelEntries = new Map<string, ModelCacheEntry>();
  private activeVehicleIds = new Set<string>();
  private selectedRing: THREE.Mesh;
  private selectedRingMat: THREE.MeshBasicMaterial;

  // Fast instanced road traffic cars/cabs
  private roadBodyInst: THREE.InstancedMesh;
  private roadCabinInst: THREE.InstancedMesh;
  private roadHeadInst: THREE.InstancedMesh;
  private roadTailInst: THREE.InstancedMesh;
  private roadHeadMat: THREE.MeshBasicMaterial;
  private roadTailMat: THREE.MeshBasicMaterial;
  private roadColorsDirty = true;

  // Preallocated matrix / projection scratch objects
  private transMat = new THREE.Matrix4();
  private scaleMat = new THREE.Matrix4();
  private rotXMat = new THREE.Matrix4().makeRotationX(Math.PI / 2);
  private modelMatrix = new THREE.Matrix4();
  private projMatrix = new THREE.Matrix4();
  private lastMainMatrix = new THREE.Matrix4();
  private hasMainMatrix = false;
  private tmpMat = new THREE.Matrix4();
  private tmpPos = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();
  private tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private tmpScale = new THREE.Vector3();
  private tmpVec4 = new THREE.Vector4();
  private tmpColor = new THREE.Color();
  private lastRoadColorHex: string[] = [];

  // Selection & ride-along follow camera state
  private selectedVehicleId: string | null = null;
  private followMode: FollowCameraMode = 'behind';
  private isFollowing = false;
  private orbitYawOffset = 0;
  private orbitPitchOffset = 0;
  private orbitZoomOffset = 0;
  private smoothCamLat = LANDING_VIEW.lat;
  private smoothCamLon = LANDING_VIEW.lon;
  private smoothCamAlt = 0;
  private smoothCamBearing = LANDING_VIEW.bearing;
  private smoothCamPitch = LANDING_VIEW.pitch;
  private smoothCamZoom = LANDING_VIEW.zoom;
  private followNeedsSnap = false;

  // Drag-to-orbit when dragMode === 'turn'
  private draggingTurn = false;
  private lastTurnPointer = { x: 0, y: 0 };

  // Lifecycle & timing
  private paused = false;
  private disposed = false;
  private rafId = 0;
  private lastFrameMs = 0;
  private elapsedSec = 0;
  private lastSnapshotEmitMs = 0;
  private lastBadgeEmitMs = 0;
  private lastIstCheckMs = 0;
  private lastFollowWriteMs = 0;
  private forceBadgeEmit = true;
  private forceSnapshotEmit = true;
  private readyEmitted = false;
  private lastVehicleScreenPositions: Array<{ id: string; x: number; y: number; altM: number }> = [];

  // Cached vehicle local altitudes so badges match exact 3D mesh height
  private vehicleAltCache = new Map<string, number>();

  constructor(options: GoaLiveEngineOptions) {
    this.container = options.container;
    this.onSnapshot = options.onSnapshot;
    this.onProjectedBadges = options.onProjectedBadges;
    this.onReady = options.onReady;
    this.onError = options.onError;

    this.filters = { ...DEFAULT_TRANSIT_FILTERS, ...(options.initialFilters ?? {}) };
    this.prefs = { ...DEFAULT_LAYER_PREFS, ...(options.initialPrefs ?? {}) };

    const ist = resolveIstTime();
    this.clockText = ist.clockText;
    this.effectiveTod = resolveTimeMode(this.prefs.timeMode);

    // Transit scene lighting
    const preset = SKY_PRESETS[this.effectiveTod];
    this.transitHemiLight = new THREE.HemisphereLight(
      preset.hemiSky,
      preset.hemiGround,
      preset.hemiIntensity,
    );
    this.transitSunLight = new THREE.DirectionalLight(preset.sunColor, preset.sunIntensity);
    this.transitSunLight.position.set(...preset.sunPos);
    this.transitScene.add(this.transitHemiLight, this.transitSunLight, this.transitRoot);

    // Subtle selection ground halo ring
    const ringGeo = new THREE.RingGeometry(0.76, 1.0, 40);
    ringGeo.rotateX(-Math.PI / 2);
    this.selectedRingMat = new THREE.MeshBasicMaterial({
      color: 0xffc917,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.selectedRing = new THREE.Mesh(ringGeo, this.selectedRingMat);
    this.selectedRing.visible = false;
    this.selectedRing.frustumCulled = false;
    this.selectedRing.renderOrder = 3;
    this.transitRoot.add(this.selectedRing);

    // Lightweight instanced meshes for road traffic mode
    const bodyGeo = new THREE.BoxGeometry(1.9, 0.85, 4.35);
    bodyGeo.translate(0, 0.62, 0);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.36,
      metalness: 0.35,
    });
    this.roadBodyInst = new THREE.InstancedMesh(bodyGeo, bodyMat, MAX_ROAD_INSTANCES);
    this.roadBodyInst.count = 0;
    this.roadBodyInst.frustumCulled = false;
    this.roadBodyInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const cabinGeo = new THREE.BoxGeometry(1.56, 0.62, 2.2);
    cabinGeo.translate(0, 1.28, -0.2);
    const cabinMat = new THREE.MeshStandardMaterial({
      color: 0x1a2430,
      roughness: 0.16,
      metalness: 0.65,
    });
    this.roadCabinInst = new THREE.InstancedMesh(cabinGeo, cabinMat, MAX_ROAD_INSTANCES);
    this.roadCabinInst.count = 0;
    this.roadCabinInst.frustumCulled = false;
    this.roadCabinInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const headGeo = new THREE.BoxGeometry(1.55, 0.22, 0.18);
    headGeo.translate(0, 0.72, 2.18);
    this.roadHeadMat = new THREE.MeshBasicMaterial({
      color: 0xfff3c4,
      transparent: true,
      opacity: 0.9,
    });
    this.roadHeadInst = new THREE.InstancedMesh(headGeo, this.roadHeadMat, MAX_ROAD_INSTANCES);
    this.roadHeadInst.count = 0;
    this.roadHeadInst.frustumCulled = false;
    this.roadHeadInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const tailGeo = new THREE.BoxGeometry(1.55, 0.2, 0.16);
    tailGeo.translate(0, 0.74, -2.18);
    this.roadTailMat = new THREE.MeshBasicMaterial({
      color: 0xff4c3b,
      transparent: true,
      opacity: 0.9,
    });
    this.roadTailInst = new THREE.InstancedMesh(tailGeo, this.roadTailMat, MAX_ROAD_INSTANCES);
    this.roadTailInst.count = 0;
    this.roadTailInst.frustumCulled = false;
    this.roadTailInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    this.transitRoot.add(
      this.roadBodyInst,
      this.roadCabinInst,
      this.roadHeadInst,
      this.roadTailInst,
    );

    // Drag-to-turn interaction listeners (used when prefs.dragMode === 'turn')
    this.container.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    this.container.addEventListener('wheel', this.handleWheel, { passive: false });

    this.init();
    this.lastFrameMs = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    if (this.prefs.dragMode !== 'turn') return;
    this.draggingTurn = true;
    this.lastTurnPointer = { x: e.clientX, y: e.clientY };
    this.container.style.cursor = 'grabbing';
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.draggingTurn || this.prefs.dragMode !== 'turn') return;
    const dx = e.clientX - this.lastTurnPointer.x;
    const dy = e.clientY - this.lastTurnPointer.y;
    this.lastTurnPointer = { x: e.clientX, y: e.clientY };
    if (this.isFollowing && this.selectedVehicleId) {
      this.orbitFollow(dx, dy);
    } else if (this.map) {
      const nextBearing = this.map.getBearing() + dx * 0.35;
      const nextPitch = clamp(this.map.getPitch() - dy * 0.25, 0, 82);
      this.map.jumpTo({ bearing: nextBearing, pitch: nextPitch });
    }
  };

  private handlePointerUp = (): void => {
    if (!this.draggingTurn) return;
    this.draggingTurn = false;
    this.container.style.cursor = this.prefs.dragMode === 'turn' ? 'grab' : '';
  };

  private handleWheel = (e: WheelEvent): void => {
    if (!this.isFollowing || !this.selectedVehicleId) return;
    e.preventDefault();
    this.orbitZoomOffset = clamp(this.orbitZoomOffset - e.deltaY * 0.0022, -4.5, 2.5);
  };

  private async init(): Promise<void> {
    try {
      const map = new MapLibreMap({
        container: this.container,
        style: buildGoaLiveStyle(),
        center: [LANDING_VIEW.lon, LANDING_VIEW.lat],
        elevation: 8,
        zoom: LANDING_VIEW.zoom,
        pitch: this.prefs.is3D ? LANDING_VIEW.pitch : 0,
        bearing: LANDING_VIEW.bearing,
        minZoom: 8.6,
        maxZoom: 19.2,
        maxPitch: 82,
        maxBounds: [
          [73.45, 14.70],
          [74.55, 15.95],
        ],
        renderWorldCopies: false,
        maxTileCacheSize: 640,
        refreshExpiredTiles: false,
        cancelPendingTileRequestsWhileZooming: true,
        fadeDuration: 120,
        centerClampedToGround: false,
        attributionControl: false,
        canvasContextAttributes: { antialias: true },
      } as MapOptions);
      this.map = map;

      map.on('style.load', () => {
        if (this.disposed) return;
        this.mapLoaded = true;
        this.addDynamicMapLayers(map);
        this.addThreeLayers(map);
        this.applyStyleAndTheme();
        this.syncCorridorLayers();
        this.syncSelectedRouteLayer();
        this.applyInteractionPrefs();
        this.forceBadgeEmit = true;
        map.triggerRepaint();
      });

      map.on('dragstart', (ev) => {
        this.pendingTargetRegion = null;
        // Releasing follow lock when the user manually drags in Move mode
        if (ev.originalEvent && this.prefs.dragMode === 'move' && this.isFollowing) {
          this.isFollowing = false;
        }
      });

      map.on('moveend', () => {
        if (this.disposed) return;
        this.pendingTargetRegion = null;
        const c = map.getCenter();
        this.pretriggerWorldRegion(c.lat, c.lng, map.getZoom(), false);
        this.forceBadgeEmit = true;
      });

      // Defer 1K HDRI loads until initial map tiles + transit settle
      map.once('idle', () => {
        if (this.disposed || this.hdriAllowed) return;
        this.scheduleHdriLoad(800);
      });
      this.scheduleHdriLoad(5500);

      map.on('click', (ev) => {
        if (this.disposed) return;
        const px = ev.point.x;
        const py = ev.point.y;
        let bestId: string | null = null;
        let bestDist = 26;
        for (const item of this.lastVehicleScreenPositions) {
          const d = Math.hypot(item.x - px, item.y - py);
          if (d < bestDist) {
            bestDist = d;
            bestId = item.id;
          }
        }
        if (bestId) {
          this.followVehicle(bestId);
        }
      });

      // Kick off transit simulation immediately so live vehicles appear ASAP
      const simPromise = loadGoaTransitSim()
        .then((sim) => {
          if (this.disposed) return null;
          this.sim = sim;
          this.sim.step(this.elapsedSec);
          this.syncCorridorLayers();
          this.readInitialTripHash();
          this.forceSnapshotEmit = true;
          this.forceBadgeEmit = true;
          this.map?.triggerRepaint();
          if (!this.readyEmitted) {
            this.readyEmitted = true;
            this.onReady?.();
          }
          return sim;
        })
        .catch((err) => {
          console.error('Goa transit simulation load error:', err);
          this.onError?.(err instanceof Error ? err : new Error(String(err)));
          return null;
        });

      // Load Goa terrain/places and all existing photoreal 3D assets in parallel
      loadGoaWorld()
        .then((world) => {
          if (this.disposed) return;
          this.world = world;

          const elevFn = (lat: number, lon: number) => {
            const wp = world.latLonToWorld(lat, lon);
            return world.sampleHeight(wp.x, wp.z);
          };

          const mountIntoLandmarks = (obj: THREE.Object3D | null | undefined) => {
            if (this.landmarks3D && obj && !obj.parent) {
              this.landmarks3D.scene.add(obj);
            }
          };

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
              mountIntoLandmarks(this.monuments3D?.group);
              mountIntoLandmarks(this.transitHubs3D?.group);
              mountIntoLandmarks(this.heroPlaces3D?.group);
              if (!this.liveTileDetail3D) {
                this.liveTileDetail3D = createGoaLiveTileDetail3D(elevFn);
              }
              mountIntoLandmarks(this.liveTileDetail3D.group);
              this.applyWorldVisibility();
              this.applyEnvironmentForTod();
              this.map?.triggerRepaint();

              loadGoaDistricts3D(elevFn, ctrl.sampleBridgeDeckHeight)
                .then((dCtrl) => {
                  if (this.disposed) {
                    dCtrl.dispose();
                    return;
                  }
                  this.districts3D = dCtrl;
                  this.treeObjectsScanned = false;
                  mountIntoLandmarks(dCtrl.group);
                  const c = this.map?.getCenter();
                  const z = this.map?.getZoom() ?? LANDING_VIEW.zoom;
                  const local = this.loc.toLocal(c?.lng ?? LANDING_VIEW.lon, c?.lat ?? LANDING_VIEW.lat);
                  if (this.prefs.is3D) {
                    dCtrl.update(this.elapsedSec, this.effectiveTod, local.x, local.z, z, !this.prefs.realistic);
                  }
                  this.applyWorldVisibility();
                  this.map?.triggerRepaint();
                })
                .catch((err) => console.warn('3D districts load error:', err));

              loadGoaTowns3D(elevFn, ctrl.sampleBridgeDeckHeight)
                .then((tCtrl) => {
                  if (this.disposed) {
                    tCtrl.dispose();
                    return;
                  }
                  this.towns3D = tCtrl;
                  this.treeObjectsScanned = false;
                  mountIntoLandmarks(tCtrl.group);
                  if (this.prefs.realistic && this.prefs.is3D) {
                    const c = this.map?.getCenter();
                    const z = this.map?.getZoom() ?? LANDING_VIEW.zoom;
                    const local = this.loc.toLocal(c?.lng ?? LANDING_VIEW.lon, c?.lat ?? LANDING_VIEW.lat);
                    tCtrl.update(this.elapsedSec, this.effectiveTod, false, local.x, local.z, z);
                  }
                  this.applyWorldVisibility();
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
              const c = this.map?.getCenter();
              const z = this.map?.getZoom() ?? LANDING_VIEW.zoom;
              if (this.prefs.is3D) {
                hCtrl.update(
                  this.elapsedSec,
                  this.effectiveTod,
                  c?.lat ?? LANDING_VIEW.lat,
                  c?.lng ?? LANDING_VIEW.lon,
                  z,
                  this.prefs.realistic,
                );
              }
              this.applyWorldVisibility();
              this.map?.triggerRepaint();
            })
            .catch((err) => console.warn('3D transit hubs load error:', err));

          loadGoaHeroPlaces3D(elevFn)
            .then((pCtrl) => {
              if (this.disposed) {
                pCtrl.dispose();
                return;
              }
              this.heroPlaces3D = pCtrl;
              mountIntoLandmarks(pCtrl.group);
              const c = this.map?.getCenter();
              const z = this.map?.getZoom() ?? LANDING_VIEW.zoom;
              if (this.prefs.is3D && this.prefs.landmarks) {
                pCtrl.update(
                  this.elapsedSec,
                  this.effectiveTod,
                  c?.lat ?? LANDING_VIEW.lat,
                  c?.lng ?? LANDING_VIEW.lon,
                  z,
                  this.prefs.realistic,
                );
              }
              this.applyWorldVisibility();
              this.map?.triggerRepaint();
            })
            .catch((err) => console.warn('3D hero places load error:', err));

          loadGoaMonuments3D(world.places, elevFn)
            .then((mCtrl) => {
              if (this.disposed) {
                mCtrl.dispose();
                return;
              }
              // Live transit simulation already renders animated Mandovi casino/cruise ships
              // (BIG-DADDY, DELTIN-R, DELTIN-J, MAJESTIC, SUNSET-1); hide static duplicates.
              mCtrl.setRiverVesselsVisible(false);
              this.monuments3D = mCtrl;
              this.treeObjectsScanned = false;
              mountIntoLandmarks(mCtrl.group);
              this.applyWorldVisibility();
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
              this.applyWorldVisibility();
              this.map?.triggerRepaint();
            })
            .catch((err) => console.warn('3D water/atmosphere load error:', err));
        })
        .catch((err) => console.warn('Goa DEM/places load error:', err));

      await simPromise;
    } catch (err) {
      console.error('GoaLiveEngine init error:', err);
      this.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private readInitialTripHash(): void {
    if (!this.sim || typeof window === 'undefined') return;
    const match = window.location.hash.match(/^#trip=([^&]+)/);
    if (!match) return;
    try {
      const id = decodeURIComponent(match[1]);
      if (this.sim.getVehicleById(id)) {
        this.followVehicle(id);
      }
    } catch {
      // Ignore malformed hash
    }
  }

  private writeTripHash(id: string | null): void {
    if (typeof window === 'undefined') return;
    try {
      const next = id
        ? `#trip=${encodeURIComponent(id)}`
        : `${window.location.pathname}${window.location.search}`;
      window.history.replaceState(null, '', next);
    } catch {
      // Ignore history errors in restricted sandboxes
    }
  }

  private addDynamicMapLayers(map: MapLibreMap): void {
    map.addSource('transit-corridors', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });

    // Subtle aviation flight corridors
    map.addLayer(
      {
        id: 'corridor-flight',
        type: 'line',
        source: 'transit-corridors',
        filter: ['==', ['get', 'mode'], 'plane'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#b8f574',
          'line-width': 1.2,
          'line-dasharray': [3, 5],
          'line-opacity': 0.24,
        },
      },
      map.getLayer('road-labels') ? 'road-labels' : undefined,
    );

    // KTC bus corridors
    map.addLayer(
      {
        id: 'corridor-bus',
        type: 'line',
        source: 'transit-corridors',
        filter: ['==', ['get', 'mode'], 'bus'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#74e3cf',
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.0, 14, 2.2, 17, 3.6],
          'line-opacity': 0.2,
        },
      },
      map.getLayer('road-labels') ? 'road-labels' : undefined,
    );

    // Goa River Navigation ferry crossings (refined nautical dashed line)
    map.addLayer(
      {
        id: 'corridor-ferry',
        type: 'line',
        source: 'transit-corridors',
        filter: ['==', ['get', 'mode'], 'ferry'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#cbe6ef',
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.0, 14, 1.6, 17, 2.2],
          'line-dasharray': [1.8, 3.0],
          'line-opacity': 0.44,
        },
      },
      map.getLayer('road-labels') ? 'road-labels' : undefined,
    );

    // Konkan / SWR rail lines (crisp dark casing + iconic yellow core)
    map.addLayer(
      {
        id: 'corridor-rail-casing',
        type: 'line',
        source: 'transit-corridors',
        filter: ['==', ['get', 'mode'], 'train'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#18181b',
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 3.2, 13, 5.2, 17, 7.6],
          'line-opacity': 0.75,
        },
      },
      map.getLayer('road-labels') ? 'road-labels' : undefined,
    );
    map.addLayer(
      {
        id: 'corridor-rail',
        type: 'line',
        source: 'transit-corridors',
        filter: ['==', ['get', 'mode'], 'train'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#ffc917',
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.8, 13, 3.0, 17, 4.4],
          'line-opacity': 0.94,
        },
      },
      map.getLayer('road-labels') ? 'road-labels' : undefined,
    );

    // Bright glowing selected vehicle route
    map.addSource('selected-route', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
    map.addLayer({
      id: 'selected-route-glow',
      type: 'line',
      source: 'selected-route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#ffc917'],
        'line-width': ['interpolate', ['linear'], ['zoom'], 9, 5, 14, 9, 17, 13],
        'line-opacity': 0.24,
        'line-blur': 4,
      },
    });
    map.addLayer({
      id: 'selected-route-core',
      type: 'line',
      source: 'selected-route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#ffc917'],
        'line-width': ['interpolate', ['linear'], ['zoom'], 9, 2.2, 14, 3.4, 17, 4.6],
        'line-opacity': 0.88,
      },
    });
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

  private ensureThreeRenderer(
    mlMap: MapLibreMap,
    gl: WebGLRenderingContext | WebGL2RenderingContext,
  ): void {
    if (this.threeRenderer) return;
    const renderer = new THREE.WebGLRenderer({
      canvas: mlMap.getCanvas(),
      context: gl,
      antialias: true,
    });
    renderer.autoClear = false;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = SKY_PRESETS[this.effectiveTod].exposure;
    this.threeRenderer = renderer;

    this.withPreservedGlState((r) => {
      try {
        const pmrem = new THREE.PMREMGenerator(r);
        pmrem.compileEquirectangularShader();
        const roomEnv = new RoomEnvironment();
        this.envMapRT = pmrem.fromScene(roomEnv, 0.04);
        roomEnv.dispose();
        pmrem.dispose();
      } catch (err) {
        console.warn('PMREM fallback skipped:', err);
      }
    });
    this.applyEnvironmentForTod();
  }

  private scheduleHdriLoad(delayMs: number): void {
    if (this.disposed || this.hdriAllowed) return;
    if (this.hdriDeferTimer !== null) {
      window.clearTimeout(this.hdriDeferTimer);
    }
    this.hdriDeferTimer = window.setTimeout(() => {
      this.hdriDeferTimer = null;
      if (this.disposed) return;
      if (this.map?.isZooming()) {
        this.scheduleHdriLoad(900);
        return;
      }
      this.hdriAllowed = true;
      this.applyEnvironmentForTod();
    }, delayMs);
  }

  private loadSkyHdri(kind: 'day' | 'sunset'): void {
    if (!this.hdriAllowed || this.hdriEnvRTs[kind] || this.hdriLoading.has(kind) || !this.threeRenderer) return;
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
          console.warn(`HDRI PMREM failed (${url}), using RoomEnvironment:`, err);
        }
      },
      undefined,
      (err) => {
        this.hdriLoading.delete(kind);
        console.warn(`HDRI sky unavailable (${url}), using RoomEnvironment:`, err);
      },
    );
  }

  private applyEnvironmentForTod(): void {
    const p = SKY_PRESETS[this.effectiveTod];
    const targetRT = this.hdriEnvRTs[p.hdriKind] ?? this.envMapRT;
    if (this.threeRenderer) {
      this.threeRenderer.toneMappingExposure = p.exposure;
    }
    if (targetRT) {
      this.transitScene.environment = targetRT.texture;
      this.transitScene.environmentIntensity = p.envIntensity;
      if (this.landmarks3D) {
        this.landmarks3D.scene.environment = targetRT.texture;
        this.landmarks3D.scene.environmentIntensity = p.envIntensity;
      }
    }
    if (this.hdriAllowed && !this.hdriEnvRTs[p.hdriKind] && this.threeRenderer) {
      this.loadSkyHdri(p.hdriKind);
    }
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
    const worldLayer: CustomLayerInterface = {
      id: 'goa-world-3d',
      type: 'custom',
      renderingMode: '3d',
      onAdd: (mlMap, gl) => {
        this.ensureThreeRenderer(mlMap, gl);
      },
      render: (_gl, options: CustomRenderMethodInput) => {
        this.projMatrix.fromArray(options.defaultProjectionData.mainMatrix as ArrayLike<number>);
        this.lastMainMatrix.copy(this.projMatrix);
        this.hasMainMatrix = true;

        if (!this.prefs.is3D || !this.threeRenderer || !this.landmarks3D) return;
        const zoom = this.map?.getZoom() ?? LANDING_VIEW.zoom;
        if (zoom < BRIDGE_3D_MIN_ZOOM) return;
        const lm = this.landmarks3D;
        const merc = MercatorCoordinate.fromLngLat([lm.lng, lm.lat], lm.altM);
        const meterScale = merc.meterInMercatorCoordinateUnits();
        this.transMat.makeTranslation(merc.x, merc.y, merc.z);
        this.scaleMat.makeScale(meterScale, meterScale, meterScale);
        this.modelMatrix.copy(this.transMat).multiply(this.scaleMat).multiply(this.rotXMat);

        this.threeCamera.matrixWorld.identity();
        this.threeCamera.matrixWorldInverse.identity();
        this.threeCamera.projectionMatrix.copy(this.projMatrix).multiply(this.modelMatrix);
        this.threeCamera.projectionMatrixInverse.copy(this.threeCamera.projectionMatrix).invert();

        this.renderWithProjectionFix(lm.scene);
      },
    };

    const transitLayer: CustomLayerInterface = {
      id: 'goa-transit-3d',
      type: 'custom',
      renderingMode: '3d',
      onAdd: (mlMap, gl) => {
        this.ensureThreeRenderer(mlMap, gl);
      },
      render: (_gl, options: CustomRenderMethodInput) => {
        this.projMatrix.fromArray(options.defaultProjectionData.mainMatrix as ArrayLike<number>);
        this.lastMainMatrix.copy(this.projMatrix);
        this.hasMainMatrix = true;

        if (!this.threeRenderer || !this.sim) return;
        const merc = this.anchorOrigin;
        const meterScale = this.anchorMeterUnit;
        this.transMat.makeTranslation(merc.x, merc.y, 0);
        this.scaleMat.makeScale(meterScale, meterScale, meterScale);
        this.modelMatrix.copy(this.transMat).multiply(this.scaleMat).multiply(this.rotXMat);

        this.threeCamera.matrixWorld.identity();
        this.threeCamera.matrixWorldInverse.identity();
        this.threeCamera.projectionMatrix.copy(this.projMatrix).multiply(this.modelMatrix);
        this.threeCamera.projectionMatrixInverse.copy(this.threeCamera.projectionMatrix).invert();

        this.renderWithProjectionFix(this.transitScene);
      },
    };

    map.addLayer(worldLayer);
    map.addLayer(transitLayer);
  }

  private ensureFacadePatternsForTod(map: MapLibreMap, tod: TimeOfDay): void {
    // Keep clean architectural Google-3D-style shaded colors on buildings-3d-realistic
    // (fill-extrusion-pattern stretches side-wall window stripes across flat roofs).
    if (map.getLayer('buildings-3d-realistic')) {
      try {
        map.setPaintProperty('buildings-3d-realistic', 'fill-extrusion-pattern', null as never);
      } catch {
        // Ignore unset pattern errors
      }
      const nightPalette = [
        'match',
        BUILDING_VARIANT_HASH_EXPR,
        0, '#3a3430',
        1, '#443531',
        2, '#28303e',
        3, '#3b342e',
        4, '#303742',
        '#2f3834',
      ];
      map.setPaintProperty(
        'buildings-3d-realistic',
        'fill-extrusion-color',
        (tod === 'night' ? nightPalette : SATELLITE_BUILDING_COLORS) as never,
      );
    }
    void this.loadedFacadeTods;
    void createGoanFacadePattern;
    void getGoanFacadeImageId;
  }

  private scanTreeGroupsIfNeeded(): void {
    if (this.treeObjectsScanned) return;
    if (!this.monuments3D && !this.districts3D && !this.towns3D) return;
    const found: THREE.Object3D[] = [];
    const scan = (root: THREE.Object3D | undefined) => {
      if (!root) return;
      root.traverse((obj) => {
        if (obj === root) return;
        const n = (obj.name || '').toLowerCase();
        if (n.includes('palm') || n.includes('tree') || n.includes('foliage') || n.includes('canopy')) {
          found.push(obj);
        }
      });
    };
    scan(this.monuments3D?.group);
    scan(this.districts3D?.group);
    scan(this.towns3D?.group);
    this.treeVisibilityGroups = found;
    this.treeObjectsScanned = true;
  }

  private applyWorldVisibility(): void {
    const showReal = this.prefs.realistic;
    const show3D = this.prefs.is3D;
    const zoom = this.map?.getZoom() ?? LANDING_VIEW.zoom;
    const showWorld = show3D && zoom >= WORLD_3D_MIN_ZOOM;
    const showBridges = show3D && zoom >= BRIDGE_3D_MIN_ZOOM;
    const showWater = showReal && show3D && zoom >= WATER_3D_MIN_ZOOM;

    if (this.landmarks3D) {
      this.landmarks3D.scene.visible = show3D && zoom >= BRIDGE_3D_MIN_ZOOM;
      const mountedGroups = new Set<THREE.Object3D | undefined>([
        this.waterAtmosphere3D?.group,
        this.districts3D?.group,
        this.monuments3D?.group,
        this.towns3D?.group,
        this.transitHubs3D?.group,
        this.heroPlaces3D?.group,
        this.liveTileDetail3D?.group,
      ]);
      for (const child of this.landmarks3D.scene.children) {
        if ((child as THREE.Light).isLight) continue;
        if (!mountedGroups.has(child)) {
          // Keep bridges/viaducts cleanly visible in both Realistic and Vector 3D modes
          child.visible = showBridges;
        }
      }
    }
    if (this.waterAtmosphere3D) {
      this.waterAtmosphere3D.group.visible = showWater;
    }
    if (this.districts3D) {
      // Hide photoreal facades in Vector mode so OVNL buildings-3d-vector never Z-fights
      this.districts3D.group.visible = showReal && showWorld;
    }
    if (this.towns3D) {
      // Hide photoreal town facades in Vector mode so OVNL buildings-3d-vector never Z-fights
      this.towns3D.group.visible = showReal && showWorld;
    }
    if (this.monuments3D) {
      this.monuments3D.group.visible = showReal && showWorld && this.prefs.landmarks;
    }
    if (this.transitHubs3D) {
      this.transitHubs3D.group.visible = showBridges;
    }
    if (this.heroPlaces3D) {
      this.heroPlaces3D.group.visible = showWorld && this.prefs.landmarks;
    }
    if (this.liveTileDetail3D) {
      this.liveTileDetail3D.group.visible = showReal && show3D && zoom >= 14.2;
    }
    this.scanTreeGroupsIfNeeded();
    for (const obj of this.treeVisibilityGroups) {
      obj.visible = this.prefs.trees;
    }
  }

  private pretriggerWorldRegion(
    lat: number,
    lon: number,
    targetZoom: number,
    rememberTarget = true,
  ): void {
    if (rememberTarget && this.prefs.is3D && targetZoom >= BRIDGE_3D_MIN_ZOOM) {
      this.pendingTargetRegion = {
        lat,
        lon,
        zoom: targetZoom,
        expiresAtMs: performance.now() + 1600,
      };
    }
    if (!this.prefs.is3D || targetZoom < BRIDGE_3D_MIN_ZOOM) return;
    const local = this.loc.toLocal(lon, lat);
    const isVector = !this.prefs.realistic;
    this.transitHubs3D?.update(
      this.elapsedSec,
      this.effectiveTod,
      lat,
      lon,
      targetZoom,
      this.prefs.realistic,
    );
    if (this.prefs.landmarks && targetZoom >= WORLD_3D_MIN_ZOOM) {
      this.heroPlaces3D?.update(
        this.elapsedSec,
        this.effectiveTod,
        lat,
        lon,
        targetZoom,
        this.prefs.realistic,
      );
    }
    if (this.prefs.realistic && targetZoom >= WATER_3D_MIN_ZOOM) {
      this.waterAtmosphere3D?.update(
        this.elapsedSec,
        this.effectiveTod,
        local.x,
        local.z,
        targetZoom,
      );
      if (targetZoom >= WORLD_3D_MIN_ZOOM) {
        this.districts3D?.update(
          this.elapsedSec,
          this.effectiveTod,
          local.x,
          local.z,
          targetZoom,
          isVector,
        );
        this.towns3D?.update(
          this.elapsedSec,
          this.effectiveTod,
          isVector,
          local.x,
          local.z,
          targetZoom,
        );
        if (this.prefs.landmarks) {
          this.monuments3D?.update(
            this.elapsedSec,
            this.effectiveTod,
            local.x,
            local.z,
            targetZoom,
          );
        }
      }
    }
  }

  private applyStyleAndTheme(): void {
    const map = this.map;
    if (!map || !this.mapLoaded) return;

    const realistic = this.prefs.realistic;
    const isLight = this.prefs.appearance === 'light';
    const tod = this.effectiveTod;
    const p = SKY_PRESETS[tod];
    const rainDim = this.prefs.rain ? 0.8 : 1.0;

    // Terrain on when Realistic + 3D, flattened crisp for Vector or 2D
    try {
      if (realistic && this.prefs.is3D) {
        map.setTerrain({ source: 'dem', exaggeration: TERRAIN_EXAGGERATION });
      } else {
        map.setTerrain(null);
      }
    } catch {
      // Ignore while style settles
    }

    const vis = (show: boolean) => (show ? 'visible' : 'none');
    const safeVis = (id: string, show: boolean) => {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis(show));
    };

    safeVis('satellite-base', realistic);
    safeVis('buildings-3d-realistic', realistic && this.prefs.is3D);

    // Google-3D-style modeled road stack on top of satellite imagery
    safeVis('real-road-footpath', realistic);
    safeVis('real-road-sidewalk', realistic);
    safeVis('real-road-shoulder', realistic);
    safeVis('real-road-asphalt', realistic);
    safeVis('real-road-median', realistic);
    safeVis('real-road-lane-dashes', realistic);
    if (realistic) {
      const asphaltColor = tod === 'night' ? '#1c1f29' : tod === 'sunset' ? '#30323c' : '#3a3e46';
      const sidewalkColor = tod === 'night' ? '#2c303d' : tod === 'sunset' ? '#9e8d7d' : '#d2c9b8';
      const footpathColor = tod === 'night' ? '#252834' : tod === 'sunset' ? '#8f8172' : '#c7beae';
      const dashColor = tod === 'night' ? '#a6aebc' : '#f3f1ea';
      if (map.getLayer('real-road-asphalt')) {
        map.setPaintProperty('real-road-asphalt', 'line-color', [
          'match',
          ['get', 'class'],
          ['motorway', 'trunk'],
          tod === 'night' ? '#181a24' : '#30343c',
          ['primary', 'secondary'],
          asphaltColor,
          tod === 'night' ? '#222532' : '#434750',
        ] as never);
      }
      if (map.getLayer('real-road-sidewalk')) {
        map.setPaintProperty('real-road-sidewalk', 'line-color', sidewalkColor);
      }
      if (map.getLayer('real-road-footpath')) {
        map.setPaintProperty('real-road-footpath', 'line-color', footpathColor);
      }
      if (map.getLayer('real-road-lane-dashes')) {
        map.setPaintProperty('real-road-lane-dashes', 'line-color', dashColor);
      }
    }

    // Keep vector land/water/roads always visible underneath satellite so tiles never show voids
    safeVis('vector-landuse-park', true);
    safeVis('vector-sand', true);
    safeVis('vector-water', true);
    safeVis('vector-roads-minor', true);
    safeVis('vector-roads-major', true);
    safeVis('buildings-3d-vector', !realistic && this.prefs.is3D);

    const showNightLights = tod === 'night' || (tod === 'sunset' && !isLight);
    safeVis('night-road-glow', showNightLights && (!isLight || realistic));
    safeVis('night-road-core', showNightLights && (!isLight || realistic));
    safeVis('night-street-lamps', tod === 'night' && (!isLight || realistic));
    if (map.getLayer('night-road-glow')) {
      map.setPaintProperty('night-road-glow', 'line-opacity', tod === 'night' ? (realistic ? 0.14 : 0.24) : 0.1);
    }
    if (map.getLayer('night-road-core')) {
      map.setPaintProperty('night-road-core', 'line-opacity', tod === 'night' ? (realistic ? 0.22 : 0.36) : 0.14);
    }
    if (map.getLayer('night-street-lamps')) {
      map.setPaintProperty('night-street-lamps', 'line-opacity', realistic ? 0.32 : 0.45);
    }

    safeVis('road-labels', this.prefs.streetNames);

    // Vector map colors (always styled cleanly as instant underlayer + OVNL Vector modes)
    const vecLightPalette = !realistic && isLight;
    if (map.getLayer('vector-landuse-park')) {
      map.setPaintProperty('vector-landuse-park', 'fill-color', vecLightPalette ? '#d6e2cb' : '#1d232b');
      map.setPaintProperty('vector-landuse-park', 'fill-opacity', this.prefs.trees ? 0.92 : 0.28);
    }
    if (map.getLayer('vector-sand')) {
      map.setPaintProperty('vector-sand', 'fill-color', vecLightPalette ? '#e9dfc8' : '#27242c');
    }
    if (map.getLayer('vector-water')) {
      map.setPaintProperty('vector-water', 'fill-color', vecLightPalette ? '#5b9ec9' : '#1f283d');
    }
    if (map.getLayer('vector-roads-minor')) {
      map.setPaintProperty('vector-roads-minor', 'line-color', vecLightPalette ? '#faf8f4' : '#262838');
    }
    if (map.getLayer('vector-roads-major')) {
      map.setPaintProperty(
        'vector-roads-major',
        'line-color',
        (vecLightPalette
          ? ['match', ['get', 'class'], ['motorway', 'trunk'], '#e2d7c2', 'primary', '#efe9dc', '#ffffff']
          : ['match', ['get', 'class'], ['motorway', 'trunk'], '#464964', 'primary', '#383b54', '#2e3146']) as never,
      );
    }
    if (map.getLayer('background')) {
      map.setPaintProperty(
        'background',
        'background-color',
        realistic ? (tod === 'night' ? '#131724' : '#1c2b36') : isLight ? '#ede9e1' : '#1b1b26',
      );
    }

    if (!realistic) {
      if (map.getLayer('buildings-3d-vector')) {
        if (!isLight) {
          for (const v of [0, 1, 2]) {
            const imgId = `${NIGHT_VECTOR_FACADE_ID}-${v}`;
            if (!map.hasImage(imgId)) {
              map.addImage(imgId, createOvnlNightFacadeImage(v), { pixelRatio: 1 });
            }
          }
          try {
            map.setPaintProperty('buildings-3d-vector', 'fill-extrusion-pattern', [
              'match',
              ['%', ['abs', ['round', BUILDING_HEIGHT_EXPR]], 3],
              0, `${NIGHT_VECTOR_FACADE_ID}-0`,
              1, `${NIGHT_VECTOR_FACADE_ID}-1`,
              `${NIGHT_VECTOR_FACADE_ID}-2`,
            ] as never);
          } catch {
            map.setPaintProperty('buildings-3d-vector', 'fill-extrusion-color', VECTOR_BUILDING_COLORS_DARK as never);
          }
        } else {
          try {
            map.setPaintProperty('buildings-3d-vector', 'fill-extrusion-pattern', null as never);
          } catch {
            // Ignore unset pattern errors
          }
          map.setPaintProperty('buildings-3d-vector', 'fill-extrusion-color', VECTOR_BUILDING_COLORS_LIGHT as never);
        }
      }
    } else {
      if (map.getLayer('satellite-base')) {
        map.setPaintProperty('satellite-base', 'raster-brightness-min', p.satBrightnessMin);
        map.setPaintProperty(
          'satellite-base',
          'raster-brightness-max',
          Math.max(0.42, p.satBrightnessMax * (this.prefs.rain ? 0.86 : 1.0)),
        );
        map.setPaintProperty(
          'satellite-base',
          'raster-saturation',
          p.satSaturation + (this.prefs.rain ? -0.14 : 0),
        );
        map.setPaintProperty('satellite-base', 'raster-contrast', p.satContrast);
      }
      this.ensureFacadePatternsForTod(map, tod);
    }

    // Road & Place label contrast
    const lightText = realistic || !isLight;
    if (map.getLayer('road-labels')) {
      map.setPaintProperty('road-labels', 'text-color', lightText ? '#f5f2eb' : '#353d4c');
      map.setPaintProperty(
        'road-labels',
        'text-halo-color',
        lightText ? 'rgba(12, 18, 24, 0.88)' : 'rgba(255, 255, 255, 0.92)',
      );
    }
    if (map.getLayer('place-labels')) {
      map.setPaintProperty('place-labels', 'text-color', lightText ? '#fff8ec' : '#121a2e');
      map.setPaintProperty(
        'place-labels',
        'text-halo-color',
        lightText ? 'rgba(10, 16, 22, 0.9)' : 'rgba(255, 255, 255, 0.94)',
      );
    }

    // Corridor opacity & visibility tuned cleanly for mode
    safeVis('corridor-rail', this.filters.train);
    safeVis('corridor-rail-casing', this.filters.train);
    safeVis('corridor-ferry', this.filters.ferry);
    safeVis('corridor-bus', this.filters.bus);
    safeVis('corridor-flight', this.filters.plane);
    if (map.getLayer('corridor-rail')) {
      map.setPaintProperty('corridor-rail', 'line-opacity', realistic ? 0.72 : 0.96);
    }
    if (map.getLayer('corridor-rail-casing')) {
      map.setPaintProperty(
        'corridor-rail-casing',
        'line-color',
        !realistic && isLight ? '#575148' : '#141418',
      );
    }
    if (map.getLayer('corridor-bus')) {
      map.setPaintProperty('corridor-bus', 'line-opacity', realistic ? 0.14 : isLight ? 0.36 : 0.24);
      map.setPaintProperty('corridor-bus', 'line-color', !realistic && isLight ? '#0f9482' : '#74e3cf');
    }
    if (map.getLayer('corridor-ferry')) {
      map.setPaintProperty('corridor-ferry', 'line-color', !realistic && isLight ? '#5f9eb8' : '#cbe6ef');
      map.setPaintProperty('corridor-ferry', 'line-opacity', realistic ? 0.38 : 0.62);
    }

    // Sky & atmospheric lighting
    try {
      map.setSky({
        'sky-color': !realistic ? (isLight ? '#d8e2e8' : '#161a20') : this.prefs.rain ? '#334252' : p.skyColor,
        'horizon-color': !realistic
          ? isLight
            ? '#ece8e1'
            : '#22262e'
          : this.prefs.rain
            ? '#647485'
            : p.horizonColor,
        'fog-color': !realistic
          ? isLight
            ? '#ece8e1'
            : '#1e2228'
          : this.prefs.rain
            ? '#5c6b7a'
            : p.fogColor,
        'atmosphere-blend': realistic ? (this.prefs.rain ? 0.86 : p.atmosphereBlend) : 0.35,
        'sky-horizon-blend': 0.55,
        'horizon-fog-blend': 0.6,
      });
    } catch {
      // Ignore sky settling errors
    }

    try {
      map.setLight({
        anchor: 'map',
        color: realistic ? p.lightColor : isLight ? '#ffffff' : '#dce4f0',
        intensity: realistic ? p.lightIntensity * rainDim : isLight ? 0.35 : 0.28,
        position: p.lightPos,
      });
    } catch {
      // Ignore light settling errors
    }

    // Three.js transit lighting
    this.transitSunLight.color.setHex(realistic ? p.sunColor : isLight ? 0xfffdf8 : 0xdde7f7);
    this.transitSunLight.intensity = (realistic ? p.sunIntensity : isLight ? 2.2 : 1.55) * rainDim;
    this.transitSunLight.position.set(...p.sunPos);
    this.transitHemiLight.color.setHex(realistic ? p.hemiSky : isLight ? 0xffffff : 0x8ea4be);
    this.transitHemiLight.groundColor.setHex(realistic ? p.hemiGround : isLight ? 0xd2ccc2 : 0x262930);
    this.transitHemiLight.intensity = realistic ? p.hemiIntensity : isLight ? 1.15 : 0.88;

    // Balance shared landmarks3D scene lights cleanly for OVNL matte Vector vs Realistic modes
    if (this.landmarks3D) {
      let dirIdx = 0;
      for (const child of this.landmarks3D.scene.children) {
        if ((child as THREE.HemisphereLight).isHemisphereLight) {
          const hl = child as THREE.HemisphereLight;
          if (realistic) {
            hl.color.setHex(p.hemiSky);
            hl.groundColor.setHex(p.hemiGround);
            hl.intensity = tod === 'night' ? 0.72 : 1.35;
          } else {
            hl.color.setHex(isLight ? 0xffffff : 0xaabed6);
            hl.groundColor.setHex(isLight ? 0xd8d1c6 : 0x242830);
            hl.intensity = isLight ? 1.3 : tod === 'night' ? 0.62 : 0.95;
          }
        } else if ((child as THREE.DirectionalLight).isDirectionalLight) {
          const dl = child as THREE.DirectionalLight;
          if (dirIdx === 0) {
            dl.color.setHex(realistic ? p.sunColor : isLight ? 0xfff9f0 : 0xd9e4f2);
            dl.intensity = (realistic ? p.sunIntensity : isLight ? 1.85 : tod === 'night' ? 0.75 : 1.25) * rainDim;
          } else {
            dl.color.setHex(realistic ? 0xcbe4ff : isLight ? 0xebe6de : 0x6f84a0);
            dl.intensity = realistic ? (tod === 'night' ? 0.45 : 1.0) : isLight ? 0.75 : 0.52;
          }
          dirIdx++;
        }
      }
    }

    const headOp = tod === 'night' || tod === 'sunset' || this.prefs.rain ? 0.96 : 0.6;
    this.roadHeadMat.opacity = headOp;
    this.roadTailMat.opacity = tod === 'noon' && !this.prefs.rain ? 0.65 : 0.95;

    this.applyWorldVisibility();
    this.applyEnvironmentForTod();
    if (this.prefs.is3D) {
      const c = this.map?.getCenter();
      const z = this.map?.getZoom() ?? LANDING_VIEW.zoom;
      const lat = c?.lat ?? LANDING_VIEW.lat;
      const lon = c?.lng ?? LANDING_VIEW.lon;
      const local = this.loc.toLocal(lon, lat);
      this.districts3D?.update(this.elapsedSec, this.effectiveTod, local.x, local.z, z, !realistic);
      this.towns3D?.update(this.elapsedSec, this.effectiveTod, !realistic, local.x, local.z, z);
      this.transitHubs3D?.update(this.elapsedSec, this.effectiveTod, lat, lon, z, realistic);
      if (this.prefs.landmarks) {
        this.heroPlaces3D?.update(this.elapsedSec, this.effectiveTod, lat, lon, z, realistic);
      }
    }
    this.roadColorsDirty = true;
    this.forceBadgeEmit = true;
    map.triggerRepaint();
  }

  private applyInteractionPrefs(): void {
    const map = this.map;
    if (!map) return;
    if (this.prefs.dragMode === 'turn') {
      map.dragPan.disable();
      map.dragRotate.disable();
      this.container.style.cursor = 'grab';
    } else {
      map.dragPan.enable();
      map.dragRotate.enable();
      this.container.style.cursor = '';
    }
  }

  private syncCorridorLayers(): void {
    const map = this.map;
    if (!map || !this.mapLoaded || !this.sim) return;
    const src = map.getSource('transit-corridors') as GeoJSONSource | undefined;
    if (!src) return;

    const features = this.sim.routes
      .filter((r) => r.path.length >= 2 && (r.mode === 'train' || r.mode === 'ferry' || r.mode === 'bus' || r.mode === 'plane'))
      .map((r) => ({
        type: 'Feature' as const,
        properties: { id: r.id, mode: r.mode, color: r.color },
        geometry: { type: 'LineString' as const, coordinates: r.path },
      }));

    src.setData({ type: 'FeatureCollection', features });
  }

  private syncSelectedRouteLayer(): void {
    const map = this.map;
    if (!map || !this.mapLoaded) return;
    const src = map.getSource('selected-route') as GeoJSONSource | undefined;
    if (!src) return;

    const v = this.selectedVehicleId && this.sim ? this.sim.getVehicleById(this.selectedVehicleId) : undefined;
    const route = v && this.sim ? this.sim.getRouteById(v.routeId) : undefined;
    if (!v || !route || route.path.length < 2) {
      src.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    src.setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            color: getVehicleDisplayColor(v, this.prefs.colorBy),
            id: route.id,
          },
          geometry: { type: 'LineString', coordinates: route.path },
        },
      ],
    });
  }

  private sampleTerrainM(lat: number, lon: number): number {
    if (!this.world) return 0;
    const wp = this.world.latLonToWorld(lat, lon);
    return Math.max(0, this.world.sampleHeight(wp.x, wp.z));
  }

  private computeVehicleHeightM(v: LiveVehicle): number {
    if (!this.prefs.realistic || !this.prefs.is3D) {
      if (v.mode === 'plane') return Math.max(20, Math.min(1800, v.altM * 0.65));
      if (v.mode === 'emergency') return Math.max(26, Math.min(340, v.altM * 0.85));
      if (v.mode === 'ferry' || v.mode === 'ship') return 0.25;
      return 0.5;
    }

    if (v.mode === 'ferry' || v.mode === 'ship') return 0.24;
    if (v.mode === 'plane') return Math.max(6, v.altM);
    if (v.mode === 'emergency') return Math.max(14, v.altM);

    const terrY = this.sampleTerrainM(v.lat, v.lon);
    const bridgeY = this.landmarks3D?.sampleBridgeDeckHeight(v.lat, v.lon) ?? null;

    if (v.mode === 'train') {
      if (bridgeY !== null && bridgeY >= terrY - 1) return bridgeY + 0.2;
      // Keep Dudhsagar / Western Ghats viaduct elevated smoothly across gorge terrain
      const isDudhsagar = v.lat >= 15.29 && v.lat <= 15.335 && v.lon >= 74.29 && v.lon <= 74.34;
      if (isDudhsagar) return Math.max(terrY + 0.8, v.altM > 10 ? v.altM : terrY + 6.5);
      // Keep Konkan/SWR estuary rail bridges above Mandovi/Zuari water
      if (terrY < 2.2) return Math.max(8.5, v.altM);
      return Math.max(terrY + 0.35, v.altM > terrY ? Math.min(v.altM, terrY + 12) : terrY + 0.35);
    }

    // Buses and road traffic: snap smoothly to Atal Setu / New Zuari / Mandovi / Siolim / Colvale bridge decks
    if (bridgeY !== null && bridgeY >= terrY - 0.5) {
      const elevDelta = bridgeY - terrY;
      const shouldSnap =
        terrY <= 1.8 ||
        elevDelta <= 9.5 ||
        v.mode === 'road' ||
        isBridgeFriendlyBusRoute(v);
      if (shouldSnap) return bridgeY + 0.08;
    }
    return terrY + 0.14;
  }

  private getZoomScaleFactor(mode: TransitMode, zoom: number): number {
    const zDelta = Math.max(0, 14.9 - zoom);
    switch (mode) {
      case 'train':
        return clamp(Math.pow(2, zDelta * 0.44), 1.0, 3.2);
      case 'ship':
        return clamp(Math.pow(2, zDelta * 0.36), 1.0, 2.5);
      case 'ferry':
        return clamp(Math.pow(2, zDelta * 0.48), 1.0, 3.6);
      case 'plane':
        return clamp(Math.pow(2, zDelta * 0.46), 1.0, 3.4);
      case 'emergency':
        return clamp(Math.pow(2, zDelta * 0.54), 1.0, 4.8);
      case 'bus':
        return clamp(Math.pow(2, zDelta * 0.54), 1.0, 4.8);
      case 'road':
        return clamp(Math.pow(2, zDelta * 0.52), 1.15, 4.4);
    }
  }

  private syncTransitMeshes(vehicles: LiveVehicle[], nightFactor: number): void {
    const zoom = this.map?.getZoom() ?? LANDING_VIEW.zoom;
    const seen = this.activeVehicleIds;
    seen.clear();

    let roadCount = 0;
    let selectedPos: { x: number; y: number; z: number; scale: number; color: string; len: number } | null = null;
    const colorBy = this.prefs.colorBy;

    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      const visible = this.filters[v.mode];
      const altM = this.computeVehicleHeightM(v);
      this.vehicleAltCache.set(v.id, altM);

      const colorHex = getVehicleDisplayColor(v, colorBy);
      const local = this.loc.toLocal(v.lon, v.lat);
      const scale = this.getZoomScaleFactor(v.mode, zoom);

      if (v.mode === 'road') {
        if (!visible || roadCount >= MAX_ROAD_INSTANCES) continue;
        this.tmpPos.set(local.x, altM, local.z);
        this.tmpEuler.set(-v.pitchDeg * DEG2RAD, v.headingDeg * DEG2RAD, 0, 'YXZ');
        this.tmpQuat.setFromEuler(this.tmpEuler);
        this.tmpScale.set(scale, scale, scale);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);

        this.roadBodyInst.setMatrixAt(roadCount, this.tmpMat);
        this.roadCabinInst.setMatrixAt(roadCount, this.tmpMat);
        this.roadHeadInst.setMatrixAt(roadCount, this.tmpMat);
        this.roadTailInst.setMatrixAt(roadCount, this.tmpMat);

        if (this.roadColorsDirty || this.lastRoadColorHex[roadCount] !== colorHex) {
          this.tmpColor.set(colorHex);
          this.roadBodyInst.setColorAt(roadCount, this.tmpColor);
          this.lastRoadColorHex[roadCount] = colorHex;
          this.roadColorsDirty = true;
        }

        if (v.id === this.selectedVehicleId) {
          selectedPos = { x: local.x, y: altM, z: local.z, scale, color: colorHex, len: 4.5 };
        }
        roadCount++;
        continue;
      }

      seen.add(v.id);
      let entry = this.modelEntries.get(v.id);
      if (!entry || entry.mode !== v.mode || entry.variant !== v.variant) {
        if (entry) {
          this.transitRoot.remove(entry.handle.group);
          entry.handle.dispose();
        }
        const handle = buildTransitModel(v.mode, v.variant, colorHex, false);
        handle.group.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            obj.frustumCulled = false;
          }
        });
        this.transitRoot.add(handle.group);
        entry = { handle, mode: v.mode, variant: v.variant, colorHex };
        this.modelEntries.set(v.id, entry);
      } else if (entry.colorHex !== colorHex) {
        entry.handle.setAccentColor(colorHex);
        entry.colorHex = colorHex;
      }

      entry.handle.group.visible = visible;
      if (!visible) continue;

      entry.handle.group.position.set(local.x, altM, local.z);
      entry.handle.group.rotation.set(-v.pitchDeg * DEG2RAD, v.headingDeg * DEG2RAD, 0, 'YXZ');
      entry.handle.group.scale.setScalar(scale);
      entry.handle.update(this.elapsedSec, v.speedKmh, nightFactor);

      if (v.id === this.selectedVehicleId) {
        selectedPos = {
          x: local.x,
          y: altM,
          z: local.z,
          scale,
          color: colorHex,
          len: Math.max(8, v.lengthM || 14),
        };
      }
    }

    // Finalize instanced road vehicles
    this.roadBodyInst.count = roadCount;
    this.roadCabinInst.count = roadCount;
    this.roadHeadInst.count = roadCount;
    this.roadTailInst.count = roadCount;
    this.roadBodyInst.instanceMatrix.needsUpdate = true;
    this.roadCabinInst.instanceMatrix.needsUpdate = true;
    this.roadHeadInst.instanceMatrix.needsUpdate = true;
    this.roadTailInst.instanceMatrix.needsUpdate = true;
    if (this.roadColorsDirty && this.roadBodyInst.instanceColor) {
      this.roadBodyInst.instanceColor.needsUpdate = true;
      this.roadColorsDirty = false;
    }

    // Clean up any stale cached model entries
    for (const [id, entry] of this.modelEntries.entries()) {
      if (!seen.has(id)) {
        this.transitRoot.remove(entry.handle.group);
        entry.handle.dispose();
        this.modelEntries.delete(id);
      }
    }

    // Update pulsing ground halo ring around selected vehicle
    if (selectedPos) {
      const pulse = 1.0 + Math.sin(this.elapsedSec * 3.4) * 0.08;
      const radius = clamp(selectedPos.len * 0.42, 6, 48) * selectedPos.scale * pulse;
      this.selectedRing.visible = true;
      this.selectedRing.position.set(selectedPos.x, selectedPos.y + 0.16, selectedPos.z);
      this.selectedRing.scale.setScalar(radius);
      this.selectedRingMat.color.set(selectedPos.color);
      this.selectedRingMat.opacity = 0.62 + Math.sin(this.elapsedSec * 3.4) * 0.18;
    } else {
      this.selectedRing.visible = false;
    }
  }

  private updateFollowCamera(dt: number): void {
    const map = this.map;
    if (!map || !this.isFollowing || !this.selectedVehicleId || !this.sim) return;
    const v = this.sim.getVehicleById(this.selectedVehicleId);
    if (!v) return;

    const altM = this.vehicleAltCache.get(v.id) ?? this.computeVehicleHeightM(v);
    let targetLat = v.lat;
    let targetLon = v.lon;
    let targetAlt = altM;
    let baseZoom =
      v.mode === 'train'
        ? 15.8
        : v.mode === 'ship'
          ? 15.4
          : v.mode === 'plane'
            ? 14.3
            : v.mode === 'emergency'
              ? 15.1
              : 16.5;

    let targetBearing = v.headingDeg + this.orbitYawOffset;
    let targetPitch = 62;

    switch (this.followMode) {
      case 'behind':
        targetBearing = v.headingDeg + this.orbitYawOffset;
        targetPitch = 62 + this.orbitPitchOffset;
        break;
      case 'front':
        targetBearing = v.headingDeg + 180 + this.orbitYawOffset;
        targetPitch = 64 + this.orbitPitchOffset;
        break;
      case 'side':
        targetBearing = v.headingDeg + 90 + this.orbitYawOffset;
        targetPitch = 65 + this.orbitPitchOffset;
        break;
      case 'above':
        targetBearing = this.orbitYawOffset;
        targetPitch = 16 + this.orbitPitchOffset;
        baseZoom -= 1.1;
        break;
      case 'circle':
        targetBearing = v.headingDeg + this.elapsedSec * 14 + this.orbitYawOffset;
        targetPitch = 62 + this.orbitPitchOffset;
        break;
      case 'cab': {
        const aheadM = v.mode === 'plane' ? 160 : v.mode === 'train' ? 75 : 42;
        const rad = v.headingDeg * DEG2RAD;
        targetLat = v.lat + (Math.cos(rad) * aheadM) / 110650;
        targetLon = v.lon + (Math.sin(rad) * aheadM) / 107272;
        targetAlt = altM + (v.mode === 'train' ? 3.5 : v.mode === 'bus' ? 2.4 : v.mode === 'plane' ? 4 : 3.2);
        targetBearing = v.headingDeg + this.orbitYawOffset;
        targetPitch = 79 + this.orbitPitchOffset;
        baseZoom += 1.25;
        break;
      }
    }

    targetPitch = this.prefs.is3D ? clamp(targetPitch, 8, 82) : 0;
    const targetZoom = clamp(baseZoom + this.orbitZoomOffset, 10.2, 18.8);

    const alpha = this.followNeedsSnap ? 1.0 : 1 - Math.exp(-Math.max(0.001, dt) * 6.5);
    this.smoothCamLat += (targetLat - this.smoothCamLat) * alpha;
    this.smoothCamLon += (targetLon - this.smoothCamLon) * alpha;
    this.smoothCamAlt += (targetAlt - this.smoothCamAlt) * alpha;
    this.smoothCamBearing += shortestAngleDeltaDeg(this.smoothCamBearing, targetBearing) * alpha;
    this.smoothCamPitch += (targetPitch - this.smoothCamPitch) * alpha;
    this.smoothCamZoom += (targetZoom - this.smoothCamZoom) * alpha;
    this.followNeedsSnap = false;

    const now = performance.now();
    if (now - this.lastFollowWriteMs >= 16) {
      this.lastFollowWriteMs = now;
      const isDesktop = typeof window !== 'undefined' && window.innerWidth > 760;
      map.jumpTo({
        center: [this.smoothCamLon, this.smoothCamLat],
        elevation: this.prefs.realistic && this.prefs.is3D ? this.smoothCamAlt : 0,
        zoom: this.smoothCamZoom,
        pitch: this.smoothCamPitch,
        bearing: this.smoothCamBearing,
        padding: isDesktop ? { left: 320, top: 0, right: 0, bottom: 0 } : { left: 0, top: 0, right: 0, bottom: 180 },
      } as Parameters<MapLibreMap['jumpTo']>[0]);
    }
  }

  private projectToScreen(lon: number, lat: number, altM: number): { x: number; y: number } | null {
    const map = this.map;
    if (!map) return null;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w <= 0 || h <= 0) return null;

    if (this.hasMainMatrix) {
      const m = MercatorCoordinate.fromLngLat([lon, lat], altM);
      this.tmpVec4.set(m.x, m.y, m.z, 1).applyMatrix4(this.lastMainMatrix);
      if (this.tmpVec4.w <= 1e-6) return null;
      const ndcX = this.tmpVec4.x / this.tmpVec4.w;
      const ndcY = this.tmpVec4.y / this.tmpVec4.w;
      const ndcZ = this.tmpVec4.z / this.tmpVec4.w;
      if (ndcZ < -1 || ndcZ > 1) return null;
      const x = (ndcX * 0.5 + 0.5) * w;
      const y = (-ndcY * 0.5 + 0.5) * h;
      if (x < -56 || x > w + 56 || y < -48 || y > h + 48) return null;
      return { x, y };
    }

    const pt = map.project([lon, lat]);
    if (pt.x < -56 || pt.x > w + 56 || pt.y < -48 || pt.y > h + 48) return null;
    return { x: pt.x, y: pt.y };
  }

  private emitProjectedBadges(nowMs: number): void {
    const map = this.map;
    const sim = this.sim;
    if (!map || !sim) return;
    if (!this.forceBadgeEmit && nowMs - this.lastBadgeEmitMs < 33) return;
    this.lastBadgeEmitMs = nowMs;
    this.forceBadgeEmit = false;

    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const zoom = map.getZoom();

    const vehicles = sim.getVehicles();
    const candidates: Array<{ v: LiveVehicle; x: number; y: number; altM: number; prio: number; dist: number }> = [];
    const hitList: Array<{ id: string; x: number; y: number; altM: number }> = [];

    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      if (!this.filters[v.mode]) continue;
      const altM = this.vehicleAltCache.get(v.id) ?? 0;
      const liftM =
        v.mode === 'train'
          ? 8
          : v.mode === 'ship'
            ? 20
            : v.mode === 'ferry'
              ? 12
              : v.mode === 'plane'
                ? 14
                : v.mode === 'emergency'
                  ? 10
                  : 5.5;
      const p = this.projectToScreen(v.lon, v.lat, altM + liftM);
      if (!p) continue;
      hitList.push({ id: v.id, x: p.x, y: p.y, altM });
      if (v.mode === 'road' && v.id !== this.selectedVehicleId) continue;

      const selectedBoost = v.id === this.selectedVehicleId ? 1000 : 0;
      candidates.push({
        v,
        x: p.x,
        y: p.y,
        altM,
        prio: selectedBoost + MODE_BADGE_PRIORITY[v.mode],
        dist: Math.hypot(p.x - cx, p.y - cy),
      });
    }
    this.lastVehicleScreenPositions = hitList;

    if (!this.onProjectedBadges) return;

    candidates.sort((a, b) => (b.prio !== a.prio ? b.prio - a.prio : a.dist - b.dist));

    const maxVehicles = zoom < 10.5 ? 20 : zoom < 12.2 ? 30 : zoom < 14 ? 42 : 54;
    const placedBoxes: Array<{ x: number; y: number; hw: number; hh: number }> = [];
    const seenCodes = new Map<string, Array<{ x: number; y: number }>>();
    const outVehicles: ProjectedVehicleBadge[] = [];

    const overlaps = (x: number, y: number, hw: number, hh: number): boolean => {
      for (let i = 0; i < placedBoxes.length; i++) {
        const b = placedBoxes[i];
        if (Math.abs(x - b.x) < hw + b.hw && Math.abs(y - b.y) < hh + b.hh) return true;
      }
      return false;
    };

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const isSelected = c.v.id === this.selectedVehicleId;
      if (!isSelected && outVehicles.length >= maxVehicles) break;
      const hw = Math.max(30, c.v.code.length * 4.2 + 14);
      const hh = 14;
      if (!isSelected) {
        if (overlaps(c.x, c.y, hw, hh)) continue;
        // Avoid displaying duplicate twin shuttle badges right beside each other (e.g. two PJM-BTM / OG-DVR)
        const prevSame = seenCodes.get(c.v.code);
        if (prevSame && prevSame.some((pt) => Math.hypot(pt.x - c.x, pt.y - c.y) < 160)) {
          continue;
        }
      }
      placedBoxes.push({ x: c.x, y: c.y, hw, hh });
      const list = seenCodes.get(c.v.code);
      if (list) list.push({ x: c.x, y: c.y });
      else seenCodes.set(c.v.code, [{ x: c.x, y: c.y }]);
      outVehicles.push({
        id: c.v.id,
        code: c.v.code,
        mode: c.v.mode,
        color: getVehicleDisplayColor(c.v, this.prefs.colorBy),
        x: Math.round(c.x * 10) / 10,
        y: Math.round(c.y * 10) / 10,
        selected: isSelected,
        speedKmh: Math.round(c.v.speedKmh),
        delayMin: c.v.delayMin,
      });
    }

    // Yellow circular scooter/bike rental hubs
    const outHubs: ProjectedHubBadge[] = [];
    if (this.prefs.rentalHubs && zoom >= 10.4) {
      for (let i = 0; i < sim.rentalHubs.length; i++) {
        const hub = sim.rentalHubs[i];
        const altM = this.prefs.realistic && this.prefs.is3D ? this.sampleTerrainM(hub.lat, hub.lon) + 6 : 2;
        const p = this.projectToScreen(hub.lon, hub.lat, altM);
        if (!p) continue;
        if (overlaps(p.x, p.y, 18, 16)) continue;
        placedBoxes.push({ x: p.x, y: p.y, hw: 18, hh: 16 });
        outHubs.push({
          id: hub.id,
          name: hub.name,
          count: hub.count,
          kind: hub.kind,
          x: Math.round(p.x * 10) / 10,
          y: Math.round(p.y * 10) / 10,
        });
      }
    }

    // Station / jetty / airport pins (decluttered beneath vehicle badges)
    const outStations: ProjectedStationBadge[] = [];
    if (zoom >= 10.8) {
      const stCandidates = sim.stations
        .map((st) => {
          const altM = this.prefs.realistic && this.prefs.is3D ? this.sampleTerrainM(st.lat, st.lon) + 4 : 1;
          const p = this.projectToScreen(st.lon, st.lat, altM);
          if (!p) return null;
          return {
            st,
            x: p.x,
            y: p.y,
            prio: STATION_KIND_PRIORITY[st.kind],
            dist: Math.hypot(p.x - cx, p.y - cy),
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .sort((a, b) => (b.prio !== a.prio ? b.prio - a.prio : a.dist - b.dist));

      const maxStations = zoom >= 13.5 ? 28 : 18;
      for (let i = 0; i < stCandidates.length; i++) {
        if (outStations.length >= maxStations) break;
        const s = stCandidates[i];
        if (zoom < 12.2 && s.st.kind === 'bus') continue;
        if (overlaps(s.x, s.y, 44, 14)) continue;
        placedBoxes.push({ x: s.x, y: s.y, hw: 44, hh: 14 });
        outStations.push({
          id: s.st.id,
          name: s.st.name,
          kind: s.st.kind,
          x: Math.round(s.x * 10) / 10,
          y: Math.round(s.y * 10) / 10,
        });
      }
    }

    this.onProjectedBadges({ vehicles: outVehicles, hubs: outHubs, stations: outStations });
  }

  private emitSnapshot(nowMs: number): void {
    const sim = this.sim;
    const map = this.map;
    if (!sim || !map) return;
    if (!this.forceSnapshotEmit && nowMs - this.lastSnapshotEmitMs < 250) return;
    this.lastSnapshotEmitMs = nowMs;
    this.forceSnapshotEmit = false;

    const vehicles = sim.getVehicles();
    const counts = sim.getCounts();
    const selected = this.selectedVehicleId ? sim.getVehicleById(this.selectedVehicleId) ?? null : null;

    this.onSnapshot({
      totalVehicles: vehicles.length,
      counts,
      trafficJamsKm: sim.getTrafficJamsKm(),
      clockText: this.clockText,
      dataAgeSec: 0,
      vehicles,
      stations: sim.stations,
      rentalHubs: sim.rentalHubs,
      alerts: sim.alerts,
      selectedVehicle: selected,
      activeBearingDeg: map.getBearing(),
      activePitchDeg: map.getPitch(),
      activeZoom: map.getZoom(),
    });
  }

  private loop = (nowMs: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    if (this.paused) return;

    const dt = Math.min(0.1, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;
    this.elapsedSec += dt;

    // Update live IST clock & auto-transition lighting when timeMode === 'live'
    if (nowMs - this.lastIstCheckMs >= 1000) {
      this.lastIstCheckMs = nowMs;
      const ist = resolveIstTime();
      this.clockText = ist.clockText;
      if (this.prefs.timeMode === 'live' && ist.tod !== this.effectiveTod) {
        this.effectiveTod = ist.tod;
        this.applyStyleAndTheme();
      }
    }

    const nightFactor = SKY_PRESETS[this.effectiveTod].nightFactor;

    if (this.sim) {
      this.sim.step(this.elapsedSec);
      this.syncTransitMeshes(this.sim.getVehicles(), nightFactor);
      this.updateFollowCamera(dt);
    }

    // Animate zoom-gated Goa 3D world layers and pre-warm destination region during flyTo
    if (this.prefs.is3D) {
      const activeZoom = this.map?.getZoom() ?? LANDING_VIEW.zoom;
      const center = this.map?.getCenter();
      this.applyWorldVisibility();

      if (this.pendingTargetRegion && nowMs > this.pendingTargetRegion.expiresAtMs) {
        this.pendingTargetRegion = null;
      }
      const focusLat = this.pendingTargetRegion?.lat ?? center?.lat ?? LANDING_VIEW.lat;
      const focusLon = this.pendingTargetRegion?.lon ?? center?.lng ?? LANDING_VIEW.lon;
      const focusZoom = Math.max(activeZoom, this.pendingTargetRegion?.zoom ?? activeZoom);
      const focusLocal = this.loc.toLocal(focusLon, focusLat);

      if (this.landmarks3D?.scene.visible && activeZoom >= BRIDGE_3D_MIN_ZOOM) {
        this.landmarks3D.update(this.elapsedSec, this.effectiveTod);
      }
      if (focusZoom >= BRIDGE_3D_MIN_ZOOM) {
        this.transitHubs3D?.update(
          this.elapsedSec,
          this.effectiveTod,
          focusLat,
          focusLon,
          focusZoom,
          this.prefs.realistic,
        );
      }
      if (this.prefs.landmarks && focusZoom >= WORLD_3D_MIN_ZOOM) {
        this.heroPlaces3D?.update(
          this.elapsedSec,
          this.effectiveTod,
          focusLat,
          focusLon,
          focusZoom,
          this.prefs.realistic,
        );
      }
      if (this.prefs.realistic) {
        if (this.waterAtmosphere3D?.group.visible || focusZoom >= WATER_3D_MIN_ZOOM) {
          this.waterAtmosphere3D?.update(
            this.elapsedSec,
            this.effectiveTod,
            focusLocal.x,
            focusLocal.z,
            focusZoom,
          );
        }
        if (focusZoom >= WORLD_3D_MIN_ZOOM) {
          if (this.prefs.landmarks) {
            this.monuments3D?.update(
              this.elapsedSec,
              this.effectiveTod,
              focusLocal.x,
              focusLocal.z,
              focusZoom,
            );
          }
          this.districts3D?.update(
            this.elapsedSec,
            this.effectiveTod,
            focusLocal.x,
            focusLocal.z,
            focusZoom,
            false,
          );
          this.towns3D?.update(
            this.elapsedSec,
            this.effectiveTod,
            false,
            focusLocal.x,
            focusLocal.z,
            focusZoom,
          );
          if (this.map && this.liveTileDetail3D) {
            this.liveTileDetail3D.update(
              this.map,
              this.effectiveTod,
              focusLat,
              focusLon,
              activeZoom,
              true,
              this.prefs.trees,
            );
          }
        }
      }
    }

    this.map?.triggerRepaint();
    this.emitProjectedBadges(nowMs);
    this.emitSnapshot(nowMs);
  };

  /* ------------------------------------------------------------------------ */
  /*  Public API (aligned with GoaLiveView / OVNL UI components)              */
  /* ------------------------------------------------------------------------ */

  public setFilters(filters: Record<TransitMode, boolean>): void {
    this.filters = { ...filters };
    this.applyStyleAndTheme();
    this.forceBadgeEmit = true;
    this.forceSnapshotEmit = true;
    this.map?.triggerRepaint();
  }

  public setLayerPrefs(patch: Partial<TransitLayerPrefs>): void {
    const prev = this.prefs;
    this.prefs = { ...this.prefs, ...patch };

    if (patch.timeMode !== undefined && patch.timeMode !== prev.timeMode) {
      this.effectiveTod = resolveTimeMode(this.prefs.timeMode);
    }
    if (patch.dragMode !== undefined && patch.dragMode !== prev.dragMode) {
      this.applyInteractionPrefs();
    }
    if (patch.colorBy !== undefined && patch.colorBy !== prev.colorBy) {
      this.roadColorsDirty = true;
      this.syncSelectedRouteLayer();
    }
    if (patch.is3D !== undefined && patch.is3D !== prev.is3D) {
      this.set3D(patch.is3D);
    } else {
      this.applyStyleAndTheme();
    }
    if (patch.realistic === false && prev.realistic && !this.isFollowing && this.map) {
      this.map.jumpTo({ elevation: 0 } as Parameters<MapLibreMap['jumpTo']>[0]);
    }
    this.forceBadgeEmit = true;
    this.forceSnapshotEmit = true;
  }

  public followVehicle(id: string | null): void {
    this.selectedVehicleId = id;
    this.orbitYawOffset = 0;
    this.orbitPitchOffset = 0;
    this.orbitZoomOffset = 0;
    this.writeTripHash(id);

    if (id && this.sim) {
      const v = this.sim.getVehicleById(id);
      if (v) {
        this.isFollowing = true;
        this.followNeedsSnap = true;
        this.smoothCamLat = v.lat;
        this.smoothCamLon = v.lon;
        this.smoothCamAlt = this.vehicleAltCache.get(v.id) ?? this.computeVehicleHeightM(v);
        this.smoothCamBearing = this.map?.getBearing() ?? LANDING_VIEW.bearing;
        this.smoothCamPitch = this.map?.getPitch() ?? LANDING_VIEW.pitch;
        this.smoothCamZoom = this.map?.getZoom() ?? LANDING_VIEW.zoom;
        this.pretriggerWorldRegion(v.lat, v.lon, Math.max(this.smoothCamZoom, 14.5));
        // Ensure vehicle mode is visible if user clicked it from search
        if (!this.filters[v.mode]) {
          this.filters[v.mode] = true;
          this.applyStyleAndTheme();
        }
      }
    } else {
      this.isFollowing = false;
      this.map?.easeTo({ padding: { left: 0, top: 0, right: 0, bottom: 0 }, duration: 280 });
    }

    this.syncSelectedRouteLayer();
    this.forceBadgeEmit = true;
    this.forceSnapshotEmit = true;
    this.map?.triggerRepaint();
  }

  public setFollowCamera(mode: FollowCameraMode): void {
    this.followMode = mode;
    this.orbitYawOffset = 0;
    this.orbitPitchOffset = 0;
    this.orbitZoomOffset = 0;
    if (this.selectedVehicleId) {
      this.isFollowing = true;
    }
    this.forceSnapshotEmit = true;
  }

  public orbitFollow(dx: number, dy: number): void {
    this.orbitYawOffset = (this.orbitYawOffset + dx * 0.35 + 360) % 360;
    this.orbitPitchOffset = clamp(this.orbitPitchOffset - dy * 0.25, -40, 22);
  }

  public panBy(dx: number, dy: number): void {
    this.isFollowing = false;
    this.map?.panBy([dx, dy], { duration: 180 });
    this.forceBadgeEmit = true;
  }

  public tiltBy(delta: number): void {
    const map = this.map;
    if (!map) return;
    if (this.isFollowing) {
      this.orbitPitchOffset = clamp(this.orbitPitchOffset + delta, -45, 22);
      return;
    }
    map.easeTo({ pitch: clamp(map.getPitch() + delta, 0, 82), duration: 220 });
    this.forceBadgeEmit = true;
  }

  public rotateBy(delta: number): void {
    const map = this.map;
    if (!map) return;
    if (this.isFollowing) {
      this.orbitYawOffset = (this.orbitYawOffset + delta + 360) % 360;
      return;
    }
    map.easeTo({ bearing: map.getBearing() + delta, duration: 220 });
    this.forceBadgeEmit = true;
  }

  public resetNorth(): void {
    if (this.isFollowing) {
      this.orbitYawOffset = 0;
      return;
    }
    this.map?.easeTo({ bearing: 0, duration: 380 });
    this.forceBadgeEmit = true;
  }

  public zoomBy(delta: number): void {
    const map = this.map;
    if (!map) return;
    if (this.isFollowing) {
      this.orbitZoomOffset = clamp(this.orbitZoomOffset + delta, -4.5, 2.5);
      return;
    }
    map.easeTo({ zoom: clamp(map.getZoom() + delta, 8.6, 19.2), duration: 220 });
    this.forceBadgeEmit = true;
  }

  public fitWholeGoa(): void {
    const map = this.map;
    if (!map) return;
    this.isFollowing = false;
    this.pendingTargetRegion = null;
    map.fitBounds(GOA_BOUNDS, {
      padding: 52,
      pitch: this.prefs.is3D ? 42 : 0,
      bearing: 0,
      duration: 900,
    });
    this.forceBadgeEmit = true;
    this.forceSnapshotEmit = true;
  }

  public flyTo(lat: number, lon: number, zoom = 15.0, pitch?: number, bearing?: number): void {
    const map = this.map;
    if (!map) return;
    this.isFollowing = false;
    const clampedZoom = clamp(zoom, 8.6, 19.2);
    this.pretriggerWorldRegion(lat, lon, clampedZoom, true);
    map.flyTo({
      center: [lon, lat],
      zoom: clampedZoom,
      pitch: pitch !== undefined ? clamp(pitch, 0, 82) : this.prefs.is3D ? 60 : 0,
      bearing: bearing !== undefined ? bearing : map.getBearing(),
      duration: 950,
    });
    this.forceBadgeEmit = true;
    this.forceSnapshotEmit = true;
  }

  public set3D(is3D: boolean): void {
    this.prefs = { ...this.prefs, is3D };
    const map = this.map;
    if (!map) return;
    this.applyStyleAndTheme();
    if (!this.isFollowing) {
      map.easeTo({ pitch: is3D ? 60 : 0, duration: 480 });
    }
    this.forceBadgeEmit = true;
    this.forceSnapshotEmit = true;
  }

  public getSearchEntries(): SearchEntry[] {
    const simEntries = this.sim?.getSearchEntries() ?? [];
    const byLabel = new Map<string, SearchEntry>();
    for (const e of simEntries) {
      byLabel.set(e.label.trim().toLowerCase(), e);
    }

    const prioritizedHubs: SearchEntry[] = [];
    const hubEntries = this.transitHubs3D?.getHubSearchEntries() ?? [];
    for (let i = 0; i < hubEntries.length; i++) {
      const h = hubEntries[i];
      const key = h.name.trim().toLowerCase();
      const existing = byLabel.get(key);
      if (existing) {
        if (existing.zoom === undefined) existing.zoom = h.zoom;
        continue;
      }
      const mode: TransitMode =
        h.kind === 'airport'
          ? 'plane'
          : h.kind === 'rail'
            ? 'train'
            : h.kind === 'bus'
              ? 'bus'
              : 'ferry';
      const sublabel =
        h.kind === 'airport'
          ? 'Airport · 3D Hub'
          : h.kind === 'rail'
            ? 'Railway Station · 3D Hub'
            : h.kind === 'bus'
              ? 'KTC Bus Terminal · 3D Hub'
              : 'Ferry Wharf · 3D Hub';
      const entry: SearchEntry = {
        id: `hub3d-${i}-${key.replace(/[^a-z0-9]+/g, '-')}`,
        kind: 'station',
        label: h.name,
        sublabel,
        mode,
        lat: h.lat,
        lon: h.lon,
        zoom: h.zoom,
      };
      prioritizedHubs.push(entry);
      byLabel.set(key, entry);
    }

    const prioritizedPlaces: SearchEntry[] = [];
    const placeEntries = this.heroPlaces3D?.getPlaceSearchEntries() ?? [];
    for (let i = 0; i < placeEntries.length; i++) {
      const p = placeEntries[i];
      const key = p.name.trim().toLowerCase();
      const existing = byLabel.get(key);
      if (existing) {
        if (existing.zoom === undefined) existing.zoom = p.zoom;
        continue;
      }
      const entry: SearchEntry = {
        id: `place3d-${i}-${key.replace(/[^a-z0-9]+/g, '-')}`,
        kind: 'place',
        label: p.name,
        sublabel: 'Goa 3D Landmark',
        lat: p.lat,
        lon: p.lon,
        zoom: p.zoom,
      };
      prioritizedPlaces.push(entry);
      byLabel.set(key, entry);
    }

    return [...prioritizedHubs, ...prioritizedPlaces, ...simEntries];
  }

  public rideRandom(mode?: TransitMode): string | null {
    if (!this.sim) return null;
    const all = this.sim.getVehicles();
    const pool = all.filter((v) =>
      mode ? v.mode === mode : v.mode !== 'road' && this.filters[v.mode],
    );
    const fallback = pool.length > 0 ? pool : all.filter((v) => v.mode !== 'road');
    if (fallback.length === 0) return null;
    const chosen = fallback[Math.floor(Math.random() * fallback.length)];
    this.followVehicle(chosen.id);
    return chosen.id;
  }

  public resize(): void {
    this.map?.resize();
    this.forceBadgeEmit = true;
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) {
      this.lastFrameMs = performance.now();
      this.map?.resize();
      this.forceBadgeEmit = true;
      this.forceSnapshotEmit = true;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    if (this.hdriDeferTimer !== null) {
      window.clearTimeout(this.hdriDeferTimer);
      this.hdriDeferTimer = null;
    }

    this.container.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.container.removeEventListener('wheel', this.handleWheel);

    for (const entry of this.modelEntries.values()) {
      this.transitRoot.remove(entry.handle.group);
      entry.handle.dispose();
    }
    this.modelEntries.clear();

    this.roadBodyInst.geometry.dispose();
    (this.roadBodyInst.material as THREE.Material).dispose();
    this.roadCabinInst.geometry.dispose();
    (this.roadCabinInst.material as THREE.Material).dispose();
    this.roadHeadInst.geometry.dispose();
    this.roadHeadMat.dispose();
    this.roadTailInst.geometry.dispose();
    this.roadTailMat.dispose();
    this.selectedRing.geometry.dispose();
    this.selectedRingMat.dispose();

    this.liveTileDetail3D?.dispose();
    this.heroPlaces3D?.dispose();
    this.transitHubs3D?.dispose();
    this.towns3D?.dispose();
    this.districts3D?.dispose();
    this.waterAtmosphere3D?.dispose();
    this.monuments3D?.dispose();
    this.landmarks3D?.dispose();

    this.envMapRT?.dispose();
    this.hdriEnvRTs.day?.dispose();
    this.hdriEnvRTs.sunset?.dispose();
    this.threeRenderer?.dispose();

    this.map?.remove();
    this.map = null;
  }
}
