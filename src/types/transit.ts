export type TransitMode =
  | 'train'
  | 'bus'
  | 'ferry'
  | 'ship'
  | 'plane'
  | 'road'
  | 'emergency';

export type FollowCameraMode =
  | 'behind'
  | 'side'
  | 'front'
  | 'above'
  | 'circle'
  | 'cab';

export type ColorByMode = 'type' | 'delay';
export type UiAppearance = 'dark' | 'light';
export type LiveTimeMode = 'live' | 'day' | 'sunset' | 'dawn' | 'night';

export const TRANSIT_MODE_COLORS: Record<TransitMode, string> = {
  train: '#ffc917',     // Konkan / SWR iconic yellow
  bus: '#74e3cf',       // KTC / EV mint cyan
  ferry: '#ffffff',     // Goa RND crisp white
  ship: '#ff9f45',      // Mandovi / Mormugao amber
  plane: '#b8f574',     // GOI / GOX lime green
  road: '#8b9dff',      // NH-66 highway traffic periwinkle
  emergency: '#5b8cff', // Coast Guard dual yellow/blue
};

export const TRANSIT_MODE_LABELS: Record<TransitMode, string> = {
  train: 'Trains',
  bus: 'Buses',
  ferry: 'Ferries',
  ship: 'Ships',
  plane: 'Planes',
  road: 'Roads',
  emergency: 'Emergency',
};

export interface TransitStop {
  id: string;
  name: string;
  kind: 'rail' | 'bus' | 'ferry' | 'airport' | 'port';
  lat: number;
  lon: number;
  code?: string;
  platforms?: number;
}

export interface TransitRouteDef {
  id: string;
  code: string;
  name: string;
  mode: TransitMode;
  operator: string;
  color: string;
  path: Array<[number, number]>; // [lon, lat]
  stops: Array<{
    name: string;
    lat: number;
    lon: number;
    platform?: string;
    pathIndex?: number;
    fraction: number; // 0..1 along route path
  }>;
  cruiseKmh: number;
  frequencyMin: number;
  isLoop?: boolean;
  isShuttle?: boolean;
  vehicleVariant: string;
  specs: VehicleSpecs;
}

export interface VehicleSpecs {
  model: string;
  maker: string;
  built: string;
  lengthM: number;
  seats: number;
  topSpeedKmh: number;
  drive: string;
  cars?: number;
  description?: string;
}

export interface LiveStopTime {
  name: string;
  lat: number;
  lon: number;
  platform: string;
  scheduledTime: string; // HH:MM
  expectedTime: string;  // HH:MM
  delayMin: number;
  fraction: number;
  status: 'passed' | 'next' | 'upcoming';
}

export interface LiveVehicle {
  id: string;
  code: string;       // Badge text e.g. "VB-22229", "EV-1", "PJM-BTM", "6E-512"
  routeId: string;
  routeName: string;
  mode: TransitMode;
  operator: string;
  destination: string;
  origin: string;
  lat: number;
  lon: number;
  altM: number;
  headingDeg: number; // 0 = North, 90 = East
  pitchDeg: number;
  speedKmh: number;
  progress: number;   // 0..1 along route
  delayMin: number;   // 0 = on time, 1..4 = late, >=5 = very late
  color: string;
  variant: string;
  direction: 1 | -1;
  nextStopName: string;
  nextStopTime: string;
  nextPlatform: string;
  stops: LiveStopTime[];
  specs: VehicleSpecs;
  lengthM: number;
  sourceNote: string;
  alertText?: string;
}

export interface RentalHub {
  id: string;
  name: string;
  lat: number;
  lon: number;
  count: number;
  kind: 'scooter' | 'bike';
}

export interface TransitAlert {
  id: string;
  title: string;
  mode: TransitMode;
  severity: 'info' | 'warn' | 'major';
  area: string;
  summary: string;
  lat: number;
  lon: number;
  updatedAt: string;
}

export interface SearchEntry {
  id: string;
  kind: 'vehicle' | 'station' | 'route' | 'place';
  label: string;
  sublabel: string;
  mode?: TransitMode;
  lat: number;
  lon: number;
  vehicleId?: string;
  zoom?: number;
}

export interface TransitLayerPrefs {
  realistic: boolean;
  is3D: boolean;
  appearance: UiAppearance;
  timeMode: LiveTimeMode;
  rain: boolean;
  streetNames: boolean;
  trees: boolean;
  rentalHubs: boolean;
  landmarks: boolean;
  hideUi: boolean;
  tvMode: boolean;
  colorBy: ColorByMode;
  dragMode: 'move' | 'turn';
}

export interface LiveTransitSnapshot {
  totalVehicles: number;
  counts: Record<TransitMode, number>;
  trafficJamsKm: number;
  clockText: string;
  dataAgeSec: number;
  vehicles: LiveVehicle[];
  stations: TransitStop[];
  rentalHubs: RentalHub[];
  alerts: TransitAlert[];
  selectedVehicle: LiveVehicle | null;
  activeBearingDeg: number;
  activePitchDeg: number;
  activeZoom: number;
}

export interface GoaTransitRawFile {
  meta?: Record<string, unknown>;
  railLines?: Array<{ n?: string; operator?: string; color?: string; coords?: Array<[number, number]>; p?: Array<[number, number]> }>;
  stations?: Array<{ n?: string; name?: string; lat: number; lon: number; operator?: string; code?: string; kind?: string; platforms?: number }>;
  services?: Array<Record<string, unknown>>;
  ferryTerminals?: Array<{ n?: string; name?: string; lat: number; lon: number; code?: string }>;
  ferryRoutes?: Array<Record<string, unknown>>;
  busStops?: Array<{ n?: string; name?: string; lat: number; lon: number; code?: string }>;
  busRoutes?: Array<Record<string, unknown>>;
  airports?: Array<{ n?: string; name?: string; code?: string; lat: number; lon: number; heading?: number }>;
  flightRoutes?: Array<Record<string, unknown>>;
}

export const DEFAULT_TRANSIT_FILTERS: Record<TransitMode, boolean> = {
  train: true,
  bus: true,
  ferry: true,
  ship: true,
  plane: true,
  road: true,
  emergency: true,
};

export const DEFAULT_LAYER_PREFS: TransitLayerPrefs = {
  realistic: true,
  is3D: true,
  appearance: 'dark',
  timeMode: 'live',
  rain: false,
  streetNames: true,
  trees: true,
  rentalHubs: true,
  landmarks: true,
  hideUi: false,
  tvMode: false,
  colorBy: 'type',
  dragMode: 'move',
};
