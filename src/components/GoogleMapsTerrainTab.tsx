// Source: Google Maps Platform Code Assist
import React, { useEffect, useState } from 'react';
import { APIProvider, Map as GoogleMap, useMap } from '@vis.gl/react-google-maps';
import { Layers, RotateCcw, AlertTriangle } from 'lucide-react';

const GOA_CENTER = { lat: 15.4989, lng: 73.8278 };

type MapMode = 'terrain' | 'hybrid' | 'roadmap';

function MapCameraResetter({ resetTick }: { resetTick: number }) {
  const map = useMap();
  useEffect(() => {
    if (!map || resetTick === 0) return;
    map.setCenter(GOA_CENTER);
    map.setZoom(10);
  }, [map, resetTick]);
  return null;
}

export const GoogleMapsTerrainTab: React.FC = () => {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
  const [mapTypeId, setMapTypeId] = useState<MapMode>('terrain');
  const [authError, setAuthError] = useState<string | null>(null);
  const [resetTick, setResetTick] = useState(0);

  useEffect(() => {
    const win = window as unknown as { gm_authFailure?: () => void };
    win.gm_authFailure = () => {
      setAuthError(
        'Google Maps authentication failed. Check API key referrer restrictions and daily quota limits.',
      );
    };
    return () => {
      win.gm_authFailure = undefined;
    };
  }, []);

  if (!apiKey || authError) {
    return (
      <div className="gmaps-error-wrap">
        <div className="gmaps-error-card glass-panel" role="alert">
          <AlertTriangle size={24} />
          <h2>Google Maps Terrain Unavailable</h2>
          <p>
            {authError ??
              'Missing VITE_GOOGLE_MAPS_API_KEY. Configure a restricted Maps JavaScript API Client Key in your environment.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="gmaps-container">
      <APIProvider apiKey={apiKey} language="en" region="IN">
        <GoogleMap
          defaultCenter={GOA_CENTER}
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
