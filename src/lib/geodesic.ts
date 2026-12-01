import type { GeoBounds, GeoPoint } from './types.ts';

const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;

/**
 * Computes spherical geodesic polygon area in square kilometers using Girard's / spherical excess approximation
 * suitable for local to regional Earth observation AOIs.
 */
export function calculatePolygonAreaKm2(ring: GeoPoint[]): number {
  if (!ring || ring.length < 3) return 0;

  // Ensure closed ring
  const pts = [...ring];
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (Math.abs(first.lat - last.lat) > 1e-9 || Math.abs(first.lng - last.lng) > 1e-9) {
    pts.push(first);
  }

  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const lon1 = p1.lng * DEG_TO_RAD;
    const lon2 = p2.lng * DEG_TO_RAD;
    const lat1 = p1.lat * DEG_TO_RAD;
    const lat2 = p2.lat * DEG_TO_RAD;
    total += (lon2 - lon1) * (2 + Math.sin(lat1) + Math.sin(lat2));
  }

  const area = Math.abs((total * EARTH_RADIUS_KM * EARTH_RADIUS_KM) / 2);
  return Math.round(area * 1000) / 1000;
}

export function getBoundsFromPolygon(ring: GeoPoint[]): GeoBounds {
  if (!ring || ring.length === 0) {
    return { north: 0, south: 0, east: 0, west: 0 };
  }
  let north = -90;
  let south = 90;
  let east = -180;
  let west = 180;
  for (const pt of ring) {
    if (pt.lat > north) north = pt.lat;
    if (pt.lat < south) south = pt.lat;
    if (pt.lng > east) east = pt.lng;
    if (pt.lng < west) west = pt.lng;
  }
  return { north, south, east, west };
}

export function createBoundingBoxRing(center: GeoPoint, halfSpanKm: number): GeoPoint[] {
  const latDelta = (halfSpanKm / 111.32);
  const cosLat = Math.max(0.15, Math.cos(center.lat * DEG_TO_RAD));
  const lngDelta = halfSpanKm / (111.32 * cosLat);

  return [
    { lat: clampLat(center.lat + latDelta), lng: wrapLng(center.lng - lngDelta) },
    { lat: clampLat(center.lat + latDelta), lng: wrapLng(center.lng + lngDelta) },
    { lat: clampLat(center.lat - latDelta), lng: wrapLng(center.lng + lngDelta) },
    { lat: clampLat(center.lat - latDelta), lng: wrapLng(center.lng - lngDelta) },
  ];
}

export function clampLat(lat: number): number {
  return Math.max(-85, Math.min(85, lat));
}

export function wrapLng(lng: number): number {
  if (lng > 180) return ((lng + 180) % 360) - 180;
  if (lng < -180) return ((lng - 180) % 360) + 180;
  return lng;
}

export function pointInPolygon(point: GeoPoint, ring: GeoPoint[]): boolean {
  if (ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].lng;
    const yi = ring[i].lat;
    const xj = ring[j].lng;
    const yj = ring[j].lat;

    const intersect =
      yi > point.lat !== yj > point.lat &&
      point.lng < ((xj - xi) * (point.lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Parses coordinate strings such as:
 *  "16.8302, 75.7100"
 *  "35.6762° N, 139.6503° E"
 *  "-3.4653 -62.2159"
 */
export function parseCoordinateInput(input: string): GeoPoint | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const cardinalMatch = trimmed.match(
    /^(-?\d+(?:\.\d+)?)\s*°?\s*([NS])?\s*[,\s;]+\s*(-?\d+(?:\.\d+)?)\s*°?\s*([EW])?$/i
  );
  if (!cardinalMatch) return null;

  let lat = Number.parseFloat(cardinalMatch[1]);
  const ns = cardinalMatch[2]?.toUpperCase();
  let lng = Number.parseFloat(cardinalMatch[3]);
  const ew = cardinalMatch[4]?.toUpperCase();

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (ns === 'S') lat = -Math.abs(lat);
  if (ns === 'N') lat = Math.abs(lat);
  if (ew === 'W') lng = -Math.abs(lng);
  if (ew === 'E') lng = Math.abs(lng);

  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

export function formatCoordinates(pt: GeoPoint): string {
  const latDir = pt.lat >= 0 ? 'N' : 'S';
  const lngDir = pt.lng >= 0 ? 'E' : 'W';
  return `${Math.abs(pt.lat).toFixed(4)}° ${latDir}, ${Math.abs(pt.lng).toFixed(4)}° ${lngDir}`;
}
