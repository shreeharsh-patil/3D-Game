import React, { useEffect, useRef, useState } from 'react';
import { APIProvider, Map as GoogleMap, useMap } from '@vis.gl/react-google-maps';
import {
  Map as MapLibreMap,
  setWorkerUrl,
  type GeoJSONSource,
  type MapOptions,
  type StyleSpecification,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  Layers,
  RotateCcw,
  Mountain,
  Compass,
  Car,
  X,
} from 'lucide-react';

setWorkerUrl('/workers/maplibre-gl-worker.mjs');

const GOA_CENTER = { lat: 15.35, lng: 73.98 };
const GOA_PANAJI = { lat: 15.4989, lng: 73.8278 };

type MapMode = 'terrain' | 'hybrid' | 'roadmap';

interface AtlasPlace {
  name: string;
  kind: string;
  lat: number;
  lon: number;
}

const HIGHLIGHT_SPOTS: Array<AtlasPlace & { elevLabel: string; note: string }> = [
  { name: 'Dudhsagar Falls', kind: 'Waterfall', lat: 15.3144, lon: 74.3143, elevLabel: '310 m', note: 'Four-tiered Western Ghats cascade & railway viaduct' },
  { name: 'Sonsogor Peak', kind: 'Peak', lat: 15.5245, lon: 74.2896, elevLabel: '1,166 m', note: 'Highest point in Goa inside Mhadei Wildlife Sanctuary' },
  { name: 'Fort Aguada', kind: 'Fort', lat: 15.4926, lon: 73.7736, elevLabel: '54 m', note: '17th-century Portuguese bastion & lighthouse headland' },
  { name: 'Atal Setu Bridge', kind: 'Bridge', lat: 15.5026, lon: 73.8371, elevLabel: '36 m', note: 'Cable-stayed 3rd Mandovi crossing linking Panaji & Porvorim' },
  { name: 'New Zuari Bridge', kind: 'Bridge', lat: 15.4115, lon: 73.9062, elevLabel: '56 m', note: 'India’s second-longest cable-stayed bridge & observatory towers' },
  { name: 'Cabo de Rama Fort', kind: 'Fort', lat: 15.0885, lon: 73.9212, elevLabel: '42 m', note: 'Dramatic cliffside bastion over South Goa’s Arabian Sea' },
  { name: 'Palolem Beach', kind: 'Beach', lat: 15.01, lon: 74.0232, elevLabel: '4 m', note: 'Crescent bay in Canacona framed by forested headlands' },
  { name: 'Basilica of Bom Jesus', kind: 'Heritage', lat: 15.5009, lon: 73.9116, elevLabel: '14 m', note: 'UNESCO World Heritage Baroque church in Old Goa' },
  { name: 'Terekhol Fort', kind: 'Fort', lat: 15.7243, lon: 73.6869, elevLabel: '38 m', note: 'Northernmost headland guarding the Tiracol estuary' },
];

export interface GoogleMapsTerrainTabProps {
  onDriveAt?: (lat: number, lon: number, label: string) => void;
}

function buildFallbackAtlasStyle(): StyleSpecification {
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      'dem-terrain': {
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
      topo: {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 16,
        attribution: 'Terrain © Esri, USGS, OpenStreetMap',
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
        attribution: '© OpenStreetMap · OpenFreeMap',
      },
    },
    terrain: {
      source: 'dem-terrain',
      exaggeration: 1.55,
    },
    layers: [
      {
        id: 'atlas-bg',
        type: 'background',
        paint: { 'background-color': '#102636' },
      },
      {
        id: 'atlas-topo',
        type: 'raster',
        source: 'topo',
        layout: { visibility: 'visible' },
        paint: {
          'raster-brightness-max': 0.96,
          'raster-contrast': 0.12,
        },
      },
      {
        id: 'atlas-satellite',
        type: 'raster',
        source: 'satellite',
        layout: { visibility: 'none' },
        paint: {
          'raster-saturation': 0.1,
          'raster-contrast': 0.12,
        },
      },
      {
        id: 'atlas-vector-land',
        type: 'background',
        layout: { visibility: 'none' },
        paint: { 'background-color': '#ece7dc' },
      },
      {
        id: 'atlas-vector-park',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        layout: { visibility: 'none' },
        filter: ['in', 'class', 'wood', 'grass', 'farmland'],
        paint: { 'fill-color': '#c9dfba', 'fill-opacity': 0.85 },
      },
      {
        id: 'atlas-vector-water',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'water',
        layout: { visibility: 'none' },
        paint: { 'fill-color': '#5aa4c8' },
      },
      {
        id: 'atlas-hillshade',
        type: 'hillshade',
        source: 'dem-hillshade',
        paint: {
          'hillshade-exaggeration': 0.45,
          'hillshade-shadow-color': '#182b3a',
          'hillshade-highlight-color': '#fff4dc',
          'hillshade-illumination-direction': 315,
        },
      },
      {
        id: 'atlas-roads',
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
            '#eab254',
            'primary',
            '#f2d38a',
            '#ffffff',
          ],
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 12, 2.2, 16, 6.5],
        },
      },
      {
        id: 'atlas-place-labels',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        minzoom: 9,
        filter: ['in', 'class', 'city', 'town', 'village'],
        layout: {
          visibility: 'none',
          'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['match', ['get', 'class'], 'city', 15, 'town', 12.5, 10.5],
        },
        paint: {
          'text-color': '#102433',
          'text-halo-color': 'rgba(255,255,255,0.9)',
          'text-halo-width': 1.8,
        },
      },
    ],
  };
}

const OpenTerrainAtlas: React.FC<{ onDriveAt?: (lat: number, lon: number, label: string) => void }> = ({
  onDriveAt,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [mapTypeId, setMapTypeId] = useState<MapMode>('terrain');
  const [is3D, setIs3D] = useState(true);
  const [cursorReadout, setCursorReadout] = useState<{ lat: number; lon: number; elevM: number } | null>(null);
  const [selectedSpot, setSelectedSpot] = useState<(typeof HIGHLIGHT_SPOTS)[number] | null>(null);

  useEffect(() => {
    const el = hostRef.current;
    if (!el || mapRef.current) return;

    const map = new MapLibreMap({
      container: el,
      style: buildFallbackAtlasStyle(),
      center: [GOA_CENTER.lng, GOA_CENTER.lat],
      zoom: 9.65,
      pitch: 44,
      bearing: -10,
      minZoom: 8.5,
      maxZoom: 16.5,
      maxPitch: 75,
      maxBounds: [
        [73.35, 14.65],
        [74.65, 16.0],
      ],
      attributionControl: { compact: true },
    } as MapOptions);
    mapRef.current = map;

    map.on('style.load', () => {
      map.addSource('atlas-spots', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: HIGHLIGHT_SPOTS.map((spot) => ({
            type: 'Feature',
            properties: {
              name: spot.name,
              kind: spot.kind,
              elevLabel: spot.elevLabel,
              note: spot.note,
            },
            geometry: { type: 'Point', coordinates: [spot.lon, spot.lat] },
          })),
        },
      });
      map.addLayer({
        id: 'atlas-spots-ring',
        type: 'circle',
        source: 'atlas-spots',
        paint: {
          'circle-radius': 8,
          'circle-color': [
            'match',
            ['get', 'kind'],
            'Peak', '#f59e0b',
            'Waterfall', '#38bdf8',
            'Bridge', '#e65a3c',
            'Fort', '#c084fc',
            '#14b8a6',
          ],
          'circle-stroke-width': 2.2,
          'circle-stroke-color': '#ffffff',
        },
      });
      map.addLayer({
        id: 'atlas-spots-label',
        type: 'symbol',
        source: 'atlas-spots',
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Bold'],
          'text-size': 11.5,
          'text-offset': [0, 1.35],
          'text-anchor': 'top',
          'text-allow-overlap': false,
        },
        paint: {
          'text-color': '#fff8ec',
          'text-halo-color': 'rgba(8, 18, 28, 0.92)',
          'text-halo-width': 1.8,
        },
      });

      map.on('click', 'atlas-spots-ring', (ev) => {
        const feat = ev.features?.[0];
        if (!feat) return;
        const name = String(feat.properties?.name || '');
        const match = HIGHLIGHT_SPOTS.find((s) => s.name === name);
        if (match) {
          setSelectedSpot(match);
          map.flyTo({ center: [match.lon, match.lat], zoom: 13.4, pitch: 58, duration: 900 });
        }
      });
      map.on('mouseenter', 'atlas-spots-ring', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'atlas-spots-ring', () => {
        map.getCanvas().style.cursor = '';
      });
      map.setSky({
        'sky-color': '#2b6cb0',
        'horizon-color': '#c7e0ef',
        'fog-color': '#cfe3ef',
        'atmosphere-blend': 0.55,
      });
    });

    map.on('mousemove', (ev) => {
      const q = map.queryTerrainElevation(ev.lngLat);
      setCursorReadout({
        lat: ev.lngLat.lat,
        lon: ev.lngLat.lng,
        elevM: typeof q === 'number' && Number.isFinite(q) ? Math.max(0, Math.round(q)) : 0,
      });
    });

    // Hydrate extra OSM Goa places silently in background if desired
    fetch('/data/goa-places.json')
      .then((r) => (r.ok ? r.json() : []))
      .then((places: AtlasPlace[]) => {
        if (!Array.isArray(places) || places.length === 0 || !map.getSource('atlas-spots')) return;
        const existing = new Set(HIGHLIGHT_SPOTS.map((s) => s.name.toLowerCase()));
        const extra = places
          .filter((p) => p && !existing.has(p.name.toLowerCase()) && (p.kind === 'beach' || p.kind === 'town' || p.kind === 'peak'))
          .slice(0, 24);
        if (!map.getSource('atlas-minor-places') && extra.length > 0) {
          map.addSource('atlas-minor-places', {
            type: 'geojson',
            data: {
              type: 'FeatureCollection',
              features: extra.map((p) => ({
                type: 'Feature',
                properties: { name: p.name },
                geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
              })),
            },
          });
          map.addLayer(
            {
              id: 'atlas-minor-dots',
              type: 'circle',
              source: 'atlas-minor-places',
              minzoom: 10.6,
              paint: {
                'circle-radius': 4,
                'circle-color': '#f7f3eb',
                'circle-opacity': 0.85,
                'circle-stroke-width': 1.2,
                'circle-stroke-color': '#0b1922',
              },
            },
            map.getLayer('atlas-spots-ring') ? 'atlas-spots-ring' : undefined,
          );
        }
        (map.getSource('atlas-spots') as GeoJSONSource | undefined)?.setData({
          type: 'FeatureCollection',
          features: HIGHLIGHT_SPOTS.map((spot) => ({
            type: 'Feature',
            properties: {
              name: spot.name,
              kind: spot.kind,
              elevLabel: spot.elevLabel,
              note: spot.note,
            },
            geometry: { type: 'Point', coordinates: [spot.lon, spot.lat] },
          })),
        });
      })
      .catch(() => {
        // Optional enrichment only.
      });

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    const vis = (show: boolean) => (show ? 'visible' : 'none');
    const safe = (id: string, show: boolean) => {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis(show));
    };
    safe('atlas-topo', mapTypeId === 'terrain');
    safe('atlas-satellite', mapTypeId === 'hybrid');
    safe('atlas-vector-land', mapTypeId === 'roadmap');
    safe('atlas-vector-park', mapTypeId === 'roadmap');
    safe('atlas-vector-water', mapTypeId === 'roadmap');
    safe('atlas-roads', mapTypeId === 'roadmap');
    safe('atlas-place-labels', mapTypeId === 'roadmap');
    if (map.getLayer('atlas-hillshade')) {
      map.setPaintProperty(
        'atlas-hillshade',
        'hillshade-exaggeration',
        mapTypeId === 'terrain' ? 0.45 : mapTypeId === 'hybrid' ? 0.25 : 0.35,
      );
    }
    if (map.getLayer('atlas-spots-label')) {
      map.setPaintProperty('atlas-spots-label', 'text-color', mapTypeId === 'roadmap' ? '#0f172a' : '#fff8ec');
      map.setPaintProperty(
        'atlas-spots-label',
        'text-halo-color',
        mapTypeId === 'roadmap' ? 'rgba(255,255,255,0.94)' : 'rgba(8,18,28,0.92)',
      );
    }
  }, [mapTypeId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    try {
      map.setTerrain(is3D ? { source: 'dem-terrain', exaggeration: 1.55 } : null);
      map.easeTo({ pitch: is3D ? 52 : 0, duration: 450 });
    } catch {
      // Ignore while style settles.
    }
  }, [is3D]);

  return (
    <div className="gmaps-container terrain-atlas-shell">
      <div ref={hostRef} className="terrain-atlas-map" />

      <div className="gmaps-toolbar glass-panel">
        <div className="gmaps-label">
          <Layers size={15} />
          <span>Goa 3D Terrain Atlas</span>
        </div>
        <div className="gmaps-modes">
          {(['terrain', 'hybrid', 'roadmap'] as MapMode[]).map((mode) => (
            <button
              key={mode}
              id={`gmaps-mode-${mode}`}
              className={`pill-btn ${mapTypeId === mode ? 'active' : ''}`}
              onClick={() => setMapTypeId(mode)}
            >
              {mode === 'terrain' ? 'Terrain' : mode === 'hybrid' ? 'Satellite' : 'Roads'}
            </button>
          ))}
        </div>
        <button
          id="atlas-toggle-3d"
          className={`pill-btn ${is3D ? 'active' : ''}`}
          onClick={() => setIs3D((v) => !v)}
          title="Toggle 3D elevation relief"
        >
          <Mountain size={13} /> {is3D ? '3D Relief' : '2D Flat'}
        </button>
        <button
          id="gmaps-reset-btn"
          className="pill-btn"
          onClick={() => {
            setSelectedSpot(null);
            mapRef.current?.flyTo({
              center: [GOA_CENTER.lng, GOA_CENTER.lat],
              zoom: 9.65,
              pitch: is3D ? 44 : 0,
              bearing: -10,
              duration: 700,
            });
          }}
          title="Recenter on all of Goa"
        >
          <RotateCcw size={13} /> Goa View
        </button>
      </div>

      {cursorReadout && (
        <div className="terrain-atlas-readout glass-panel" aria-live="polite">
          <Compass size={13} />
          <span>
            {cursorReadout.lat.toFixed(4)}°N, {cursorReadout.lon.toFixed(4)}°E
          </span>
          <strong>{cursorReadout.elevM} m</strong>
        </div>
      )}

      {selectedSpot && (
        <div className="terrain-atlas-card glass-panel">
          <div className="terrain-atlas-card-head">
            <div>
              <span className="terrain-atlas-badge">
                {selectedSpot.kind} · {selectedSpot.elevLabel}
              </span>
              <h3>{selectedSpot.name}</h3>
            </div>
            <button
              className="icon-btn"
              onClick={() => setSelectedSpot(null)}
              aria-label="Close landmark card"
            >
              <X size={14} />
            </button>
          </div>
          <p>{selectedSpot.note}</p>
          {onDriveAt && (
            <button
              className="mini-btn solid terrain-atlas-cta"
              onClick={() => onDriveAt(selectedSpot.lat, selectedSpot.lon, selectedSpot.name)}
            >
              <Car size={13} /> Drive Here
            </button>
          )}
        </div>
      )}
    </div>
  );
};

function MapCameraResetter({ resetTick }: { resetTick: number }) {
  const map = useMap();
  useEffect(() => {
    if (!map || resetTick === 0) return;
    map.setCenter(GOA_PANAJI);
    map.setZoom(10);
  }, [map, resetTick]);
  return null;
}

export const GoogleMapsTerrainTab: React.FC<GoogleMapsTerrainTabProps> = ({ onDriveAt }) => {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
  const [mapTypeId, setMapTypeId] = useState<MapMode>('terrain');
  const [authError, setAuthError] = useState<boolean>(false);
  const [resetTick, setResetTick] = useState(0);

  useEffect(() => {
    const win = window as unknown as { gm_authFailure?: () => void };
    win.gm_authFailure = () => setAuthError(true);
    return () => {
      win.gm_authFailure = undefined;
    };
  }, []);

  if (!apiKey || authError) {
    return <OpenTerrainAtlas onDriveAt={onDriveAt} />;
  }

  return (
    <div className="gmaps-container">
      <APIProvider apiKey={apiKey} language="en" region="IN">
        <GoogleMap
          defaultCenter={GOA_PANAJI}
          defaultZoom={10}
          mapTypeId={mapTypeId}
          internalUsageAttributionIds={['gmp_git_agentskills_v1']}
          gestureHandling="greedy"
          streetViewControl={true}
          mapTypeControl={false}
          fullscreenControl={false}
          style={{ width: '100%', height: '100%' }}
        >
          <MapCameraResetter resetTick={resetTick} />
        </GoogleMap>
      </APIProvider>

      <div className="gmaps-toolbar glass-panel">
        <div className="gmaps-label">
          <Layers size={15} />
          <span>Goa Terrain Atlas</span>
        </div>
        <div className="gmaps-modes">
          {(['terrain', 'hybrid', 'roadmap'] as MapMode[]).map((mode) => (
            <button
              key={mode}
              id={`gmaps-mode-${mode}`}
              className={`pill-btn ${mapTypeId === mode ? 'active' : ''}`}
              onClick={() => setMapTypeId(mode)}
            >
              {mode === 'terrain' ? 'Terrain' : mode === 'hybrid' ? 'Satellite' : 'Roads'}
            </button>
          ))}
        </div>
        <button
          id="gmaps-reset-btn"
          className="pill-btn"
          onClick={() => setResetTick((t) => t + 1)}
          title="Recenter on Goa"
        >
          <RotateCcw size={13} /> Goa View
        </button>
      </div>
    </div>
  );
};
