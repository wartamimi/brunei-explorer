/**
 * Geographic coordinate utilities.
 *
 * Lat/lon (WGS84) is the source of truth for all real-world data. For gameplay we project
 * into UTM Zone 50N (EPSG:32650), which covers all of Brunei (approx. 114.0E - 115.4E),
 * then subtract a world origin so game coordinates stay small (float32 precision on GPUs).
 *
 * Game axes: +X = east, -Z = north, +Y = up (Three.js right-handed, Y-up).
 *
 * Formulas: Krüger series (Karney 2011, "Transverse Mercator with an accuracy of a few
 * nanometers"), 6th order. Verified in tests/unit/GeographicCoordinates.test.ts against
 * pyproj/PROJ output for EPSG:32650.
 */

export interface LatLon {
  lat: number;
  lon: number;
}

export interface UTMCoordinate {
  easting: number;
  northing: number;
  zone: number;
  hemisphere: 'N' | 'S';
}

export interface WorldXZ {
  x: number;
  z: number;
}

const WGS84_A = 6378137.0;
const WGS84_F = 1 / 298.257223563;
const K0 = 0.9996;
const FALSE_EASTING = 500000;

const n = WGS84_F / (2 - WGS84_F);
const n2 = n * n;
const n3 = n2 * n;
const n4 = n3 * n;
const n5 = n4 * n;
const n6 = n5 * n;
const A = (WGS84_A / (1 + n)) * (1 + n2 / 4 + n4 / 64 + n6 / 256);

const alpha = [
  n / 2 - (2 / 3) * n2 + (5 / 16) * n3 + (41 / 180) * n4 - (127 / 288) * n5 + (7891 / 37800) * n6,
  (13 / 48) * n2 - (3 / 5) * n3 + (557 / 1440) * n4 + (281 / 630) * n5 - (1983433 / 1935360) * n6,
  (61 / 240) * n3 - (103 / 140) * n4 + (15061 / 26880) * n5 + (167603 / 181440) * n6,
  (49561 / 161280) * n4 - (179 / 168) * n5 + (6601661 / 7257600) * n6,
  (34729 / 80640) * n5 - (3418889 / 1995840) * n6,
  (212378941 / 319334400) * n6,
];

const beta = [
  n / 2 - (2 / 3) * n2 + (37 / 96) * n3 - (1 / 360) * n4 - (81 / 512) * n5 + (96199 / 604800) * n6,
  (1 / 48) * n2 + (1 / 15) * n3 - (437 / 1440) * n4 + (46 / 105) * n5 - (1118711 / 3870720) * n6,
  (17 / 480) * n3 - (37 / 840) * n4 - (209 / 4480) * n5 + (5569 / 90720) * n6,
  (4397 / 161280) * n4 - (11 / 504) * n5 - (830251 / 7257600) * n6,
  (4583 / 161280) * n5 - (108847 / 3991680) * n6,
  (20648693 / 638668800) * n6,
];

const e = Math.sqrt(WGS84_F * (2 - WGS84_F));
const DEG = Math.PI / 180;

export const BRUNEI_UTM_ZONE = 50;

export function utmZoneCentralMeridian(zone: number): number {
  return (zone - 1) * 6 - 180 + 3;
}

export function latLonToUTM(p: LatLon, zone = BRUNEI_UTM_ZONE): UTMCoordinate {
  const phi = p.lat * DEG;
  const lambda = (p.lon - utmZoneCentralMeridian(zone)) * DEG;

  const tau = Math.tan(phi);
  const sigma = Math.sinh(e * Math.atanh((e * tau) / Math.sqrt(1 + tau * tau)));
  const tauP = tau * Math.sqrt(1 + sigma * sigma) - sigma * Math.sqrt(1 + tau * tau);

  const xiP = Math.atan2(tauP, Math.cos(lambda));
  const etaP = Math.asinh(Math.sin(lambda) / Math.sqrt(tauP * tauP + Math.cos(lambda) ** 2));

  let xi = xiP;
  let eta = etaP;
  for (let j = 1; j <= 6; j++) {
    const a = alpha[j - 1]!;
    xi += a * Math.sin(2 * j * xiP) * Math.cosh(2 * j * etaP);
    eta += a * Math.cos(2 * j * xiP) * Math.sinh(2 * j * etaP);
  }

  const easting = FALSE_EASTING + K0 * A * eta;
  let northing = K0 * A * xi;
  const hemisphere: 'N' | 'S' = p.lat >= 0 ? 'N' : 'S';
  if (hemisphere === 'S') northing += 10000000;
  return { easting, northing, zone, hemisphere };
}

export function utmToLatLon(u: UTMCoordinate): LatLon {
  const x = u.easting - FALSE_EASTING;
  const y = u.hemisphere === 'S' ? u.northing - 10000000 : u.northing;

  const eta = x / (K0 * A);
  const xi = y / (K0 * A);

  let xiP = xi;
  let etaP = eta;
  for (let j = 1; j <= 6; j++) {
    const b = beta[j - 1]!;
    xiP -= b * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    etaP -= b * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }

  const sinhEtaP = Math.sinh(etaP);
  const sinXiP = Math.sin(xiP);
  const cosXiP = Math.cos(xiP);
  const tauP = sinXiP / Math.sqrt(sinhEtaP * sinhEtaP + cosXiP * cosXiP);

  // Newton iteration for tau from tau'
  let tau = tauP;
  for (let i = 0; i < 6; i++) {
    const sigma = Math.sinh(e * Math.atanh((e * tau) / Math.sqrt(1 + tau * tau)));
    const tauIP = tau * Math.sqrt(1 + sigma * sigma) - sigma * Math.sqrt(1 + tau * tau);
    const dTau =
      ((tauP - tauIP) / Math.sqrt(1 + tauIP * tauIP)) *
      ((1 + (1 - e * e) * tau * tau) / ((1 - e * e) * Math.sqrt(1 + tau * tau)));
    tau += dTau;
    if (Math.abs(dTau) < 1e-12) break;
  }

  const lat = Math.atan(tau) / DEG;
  const lon = utmZoneCentralMeridian(u.zone) + Math.atan2(sinhEtaP, cosXiP) / DEG;
  return { lat, lon };
}

/**
 * Converts between geographic coordinates and local game-world metres around an origin.
 * Origin is configurable; Phase 3 will set it near Bandar Seri Begawan from verified data.
 */
export class GeoProjection {
  private readonly originUTM: UTMCoordinate;

  constructor(
    public readonly origin: LatLon,
    public readonly zone = BRUNEI_UTM_ZONE,
  ) {
    this.originUTM = latLonToUTM(origin, zone);
  }

  toWorld(p: LatLon): WorldXZ {
    const u = latLonToUTM(p, this.zone);
    return { x: u.easting - this.originUTM.easting, z: -(u.northing - this.originUTM.northing) };
  }

  toLatLon(w: WorldXZ): LatLon {
    return utmToLatLon({
      easting: this.originUTM.easting + w.x,
      northing: this.originUTM.northing - w.z,
      zone: this.zone,
      hemisphere: this.originUTM.hemisphere,
    });
  }
}
