export interface GoaMeta {
  bounds: { latMin: number; latMax: number; lonMin: number; lonMax: number };
  origin: { lat: number; lon: number; mPerDegLat: number; mPerDegLon: number };
  world: { width: number; depth: number; xMin: number; xMax: number; zMin: number; zMax: number };
  dem: {
    width: number;
    height: number;
    scale: number;
    minElev: number;
    maxElev: number;
    file: string;
    texture: string;
    minimap: string;
  };
  source: string;
}

export interface MajorRoad {
  /** 0=motorway, 1=trunk, 2=primary, 3=secondary, 4=tertiary */
  c: number;
  /** 1 if bridge/viaduct */
  b: number;
  n: string;
  r: string;
  /** flattened [x0, z0, x1, z1, ...] in world meters */
  p: number[];
}

export interface MinorRoad {
  /** 5=unclassified, 6=residential/living_street */
  c: number;
  b: number;
  /** Float32Array [x0, z0, x1, z1, ...] */
  p: Float32Array;
}

export interface RiverPath {
  n: string;
  p: number[];
}

export interface GoaPlace {
  name: string;
  kind: string;
  lat: number;
  lon: number;
  x: number;
  z: number;
}

export type VehicleId = 'roadster' | 'scooter' | 'suv';
export type TimeOfDay = 'sunset' | 'noon' | 'dawn' | 'night';
export type CameraMode = 'chase' | 'hood' | 'aerial';
export type MapStyleMode = 'satellite' | 'terrain' | 'streets';
export type ActiveTab = 'live' | 'drive' | 'terrain';

export interface RouteChallenge {
  id: string;
  title: string;
  subtitle: string;
  fromQuery: string;
  toQuery: string;
  parTimeSec: number;
  checkpointsCount: number;
}

export interface ActiveRouteInfo {
  fromName: string;
  fromX: number;
  fromZ: number;
  toName: string;
  toX: number;
  toZ: number;
  points: Array<[number, number]>;
  distanceKm: number;
  roadSummary: string;
}

export interface ChallengeStatus {
  routeId: string;
  title: string;
  elapsedMs: number;
  checkpointIndex: number;
  totalCheckpoints: number;
  distanceKm: number;
  distanceRemainingKm: number;
  finished: boolean;
  avgSpeedKmh: number;
}

export type RoadSurface = 'asphalt' | 'bridge' | 'sand' | 'cobble' | 'offroad';

export interface GameHudState {
  ready: boolean;
  started: boolean;
  loadingLabel: string;
  loadingPct: number;
  speedKmh: number;
  headingDeg: number;
  elevationM: number;
  x: number;
  z: number;
  lat: number;
  lon: number;
  nearestRoad: string;
  nearestPlace: string;
  vehicle: VehicleId;
  timeOfDay: TimeOfDay;
  cameraMode: CameraMode;
  mapStyle: MapStyleMode;
  flightMode: boolean;
  autopilot: boolean;
  muted: boolean;
  totalDistanceKm: number;
  discoveredIds: string[];
  activeRoute: ActiveRouteInfo | null;
  challenge: ChallengeStatus | null;
  toast: string | null;
  fps: number;
  majorRoadCount: number;
  minorRoadCount: number;
  /** Optional transmission telemetry: -1 reverse, 0 neutral, 1..6 forward */
  gear?: number;
  /** Optional normalized engine RPM (0..1) */
  rpm?: number;
  /** Optional active road/terrain surface under wheels */
  surface?: RoadSurface;
  /** Optional flag when vehicle tires are slipping/drifting */
  drifting?: boolean;
}

export interface LeaderboardRun {
  id: string;
  ownerId: string;
  playerName: string;
  routeId: string;
  routeTitle: string;
  vehicle: VehicleId;
  timeMs: number;
  distanceKm: number;
  avgSpeedKmh: number;
  createdAt: number;
}

export interface SavedRouteRecord {
  id: string;
  ownerId: string;
  title: string;
  fromName: string;
  toName: string;
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
  distanceKm: number;
  createdAt: number;
}
