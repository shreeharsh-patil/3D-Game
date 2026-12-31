import { useEffect, useState } from 'react';
export interface Weather { temp: number; cloud: number; rain: number; wind: number; text: string }
const CODES: Array<[number, string]> = [[0, 'Clear sky'], [1, 'Mostly clear'], [2, 'Partly cloudy'], [3, 'Overcast'], [48, 'Fog'], [57, 'Drizzle'], [67, 'Rain'], [77, 'Snow'], [82, 'Showers'], [99, 'Thunderstorm']];
/** Panaji's weather right now from Open-Meteo, refreshed every 15 minutes. Null until known. */
export function useWeather(): Weather | null {
  const [w, set] = useState<Weather | null>(null);
  useEffect(() => {
    let off = false;
    const get = async () => {
      try {
        const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=15.5&longitude=73.83&current=temperature_2m,weather_code,cloud_cover,wind_speed_10m,precipitation&timezone=Asia%2FKolkata');
        if (!r.ok) return;
        const c = (await r.json()).current;
        if (!off && c && Number.isFinite(c.temperature_2m)) set({ temp: Math.round(c.temperature_2m), cloud: (c.cloud_cover ?? 0) / 100, rain: Math.min(1, (c.precipitation ?? 0) / 2.5), wind: Math.round(c.wind_speed_10m ?? 0), text: CODES.find(([k]) => c.weather_code <= k)?.[1] ?? 'Unknown' });
      } catch { /* the sky simply stays as chosen */ }
    };
    void get(); const t = window.setInterval(get, 900000);
    return () => { off = true; window.clearInterval(t); };
  }, []);
  return w;
}
