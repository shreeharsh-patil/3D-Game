"""Shared projection. Matches makeMercatorLocalizer() in src/game (MapLibre earth radius):
local metres around the anchor, x = east, z = south."""
import math
import numpy as np
W, S, E, N = 73.65, 14.87, 74.38, 15.82
LON0, LAT0 = 73.83645, 15.5020
R = 6371008.8
K = R * math.cos(math.radians(LAT0))
def merc(lat): return np.arcsinh(np.tan(np.radians(lat)))
M0 = float(merc(LAT0))
def to_local(lon, lat):
    return np.radians(np.asarray(lon, "f8") - LON0) * K, -(merc(np.asarray(lat, "f8")) - M0) * K
def to_lonlat(x, z):
    return LON0 + np.degrees(np.asarray(x) / K), np.degrees(np.arctan(np.sinh(M0 - np.asarray(z) / K)))
def tile_size(z): return 2 * math.pi * K / 2 ** z
def tile_origin(tx, ty, z):
    n = 2 ** z
    return ((tx / n) * 2 * math.pi - math.pi - math.radians(LON0)) * K, (M0 - (math.pi - (ty / n) * 2 * math.pi)) * K
def tile_of(x, zz, z):
    ox, oz = tile_origin(0, 0, z); s = tile_size(z)
    return np.floor((np.asarray(x) - ox) / s).astype(int), np.floor((np.asarray(zz) - oz) / s).astype(int)
