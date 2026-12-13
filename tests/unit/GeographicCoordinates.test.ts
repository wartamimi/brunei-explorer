import { describe, expect, it } from 'vitest';
import { GeoProjection, latLonToUTM, utmToLatLon } from '../../src/world/GeographicCoordinates';

// Reference values computed with pyproj 3.x (PROJ) EPSG:4326 -> EPSG:32650.
// These are arbitrary test points across Brunei's extent, NOT landmark coordinates.
const REFERENCE: { lat: number; lon: number; e: number; n: number }[] = [
  { lat: 4.9, lon: 115.0, e: 278213.3264112483, n: 541941.2086971799 },
  { lat: 4.6, lon: 114.2, e: 189304.09858943446, n: 509058.3846361155 },
  { lat: 4.4, lon: 115.3, e: 311358.8316023956, n: 486556.541613446 },
  { lat: 5.05, lon: 114.95, e: 272717.8421319361, n: 558549.2499693467 },
  { lat: 0.5, lon: 117.0, e: 500000.0, n: 55265.037142649104 },
];

describe('UTM zone 50N projection', () => {
  it.each(REFERENCE)('forward matches PROJ within 1 mm at ($lat, $lon)', ({ lat, lon, e, n }) => {
    const u = latLonToUTM({ lat, lon });
    expect(Math.abs(u.easting - e)).toBeLessThan(0.001);
    expect(Math.abs(u.northing - n)).toBeLessThan(0.001);
    expect(u.zone).toBe(50);
    expect(u.hemisphere).toBe('N');
  });

  it.each(REFERENCE)('inverse round-trips within 1e-9 deg at ($lat, $lon)', ({ lat, lon }) => {
    const back = utmToLatLon(latLonToUTM({ lat, lon }));
    expect(back.lat).toBeCloseTo(lat, 9);
    expect(back.lon).toBeCloseTo(lon, 9);
  });
});

describe('GeoProjection (local world coordinates)', () => {
  const proj = new GeoProjection({ lat: 4.9, lon: 115.0 });

  it('origin maps to (0, 0)', () => {
    const w = proj.toWorld({ lat: 4.9, lon: 115.0 });
    expect(w.x).toBeCloseTo(0, 6);
    expect(w.z).toBeCloseTo(0, 6);
  });

  it('north is -Z and east is +X', () => {
    const north = proj.toWorld({ lat: 4.91, lon: 115.0 });
    const east = proj.toWorld({ lat: 4.9, lon: 115.01 });
    expect(north.z).toBeLessThan(-1000);
    expect(Math.abs(north.x)).toBeLessThan(20); // slight grid convergence
    expect(east.x).toBeGreaterThan(1000);
  });

  it('round-trips world -> latlon -> world within 1 cm over 50 km', () => {
    for (const [x, z] of [
      [0, 0],
      [12345.6, -7890.1],
      [-50000, 30000],
    ] as const) {
      const ll = proj.toLatLon({ x, z });
      const w = proj.toWorld(ll);
      expect(Math.abs(w.x - x)).toBeLessThan(0.01);
      expect(Math.abs(w.z - z)).toBeLessThan(0.01);
    }
  });
});
