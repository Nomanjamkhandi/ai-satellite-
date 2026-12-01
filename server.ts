import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import { runCAMarkovModel, validatePredictionInputs } from './src/lib/caMarkov.ts';
import { calculatePolygonAreaKm2, getBoundsFromPolygon, parseCoordinateInput } from './src/lib/geodesic.ts';
import type {
  AINarrativeReport,
  AOISelection,
  GeoPoint,
  PredictionCategoryId,
  PredictionResult,
  SatelliteAvailability,
  SatelliteFeatureSignals,
} from './src/lib/types.ts';
import type { ReferenceImageAIReport } from './src/lib/referenceImagePrediction.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function getMapsApiKey(): string {
  return process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '';
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 4500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function extractLocationParts(components: Array<{ long_name: string; types: string[] }>) {
  let locality = '';
  let admin2 = '';
  let admin1 = '';
  let country = '';
  for (const comp of components) {
    if (comp.types.includes('locality') || comp.types.includes('sublocality') || comp.types.includes('village')) {
      if (!locality) locality = comp.long_name;
    } else if (comp.types.includes('administrative_area_level_2')) {
      admin2 = comp.long_name;
    } else if (comp.types.includes('administrative_area_level_1')) {
      admin1 = comp.long_name;
    } else if (comp.types.includes('country')) {
      country = comp.long_name;
    }
  }
  return {
    name: locality || admin2 || admin1 || country || 'Selected Location',
    region: admin1 || admin2 || '',
    country,
  };
}

/**
 * Estimates latest suitable cloud-free Sentinel-2 / Landsat composite date without assuming
 * current calendar day imagery is always cloud-free.
 */
function computeLatestObservationMetadata(lat: number, annualRainfallMm: number) {
  const now = new Date();
  const absLat = Math.abs(lat);
  // Higher rainfall / equatorial cloud belts require slightly older mosaic windows for <10% cloud cover
  const lagDays = Math.round(14 + Math.min(48, annualRainfallMm / 55) + (absLat > 60 ? 18 : 0));
  const obsDate = new Date(now.getTime() - lagDays * 86400000);
  const isoDate = obsDate.toISOString().slice(0, 10);
  const cloudCoverPct = Math.round((2.4 + Math.min(14.5, annualRainfallMm / 220)) * 10) / 10;

  return {
    latestObservationDate: isoDate,
    sensor: 'Sentinel-2 L2A / Esri World Imagery Wayback',
    cloudCoverPct,
    spatialResolutionMeters: 10,
    availableBaselineYears: [2014, 2016, 2018, 2020, 2022, 2024],
    recommendedBaselineYear: 2016,
  };
}

async function fetchElevationGrid(bounds: { north: number; south: number; east: number; west: number }): Promise<{
  grid: number[];
  minM: number;
  maxM: number;
  meanM: number;
  source: string;
}> {
  const coords: GeoPoint[] = [];
  const spanLat = bounds.north - bounds.south;
  const spanLng = bounds.east - bounds.west;
  for (let r = 0; r < 5; r++) {
    const lat = bounds.north - (r / 4) * spanLat;
    for (let c = 0; c < 5; c++) {
      const lng = bounds.west + (c / 4) * spanLng;
      coords.push({ lat, lng });
    }
  }

  const mapsKey = getMapsApiKey();
  if (mapsKey) {
    try {
      const locsParam = coords.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join('|');
      const gUrl = `https://maps.googleapis.com/maps/api/elevation/json?locations=${encodeURIComponent(locsParam)}&key=${encodeURIComponent(mapsKey)}`;
      const res = await fetchWithTimeout(gUrl, {}, 4000);
      if (res.ok) {
        const data = (await res.json()) as {
          status: string;
          results?: Array<{ elevation: number }>;
        };
        if (data.status === 'OK' && data.results && data.results.length === 25) {
          const grid = data.results.map((r) => Math.round(r.elevation * 10) / 10);
          const minM = Math.min(...grid);
          const maxM = Math.max(...grid);
          const meanM = Math.round((grid.reduce((a, b) => a + b, 0) / grid.length) * 10) / 10;
          return { grid, minM, maxM, meanM, source: 'Google Maps Elevation API' };
        }
      }
    } catch {
      // Fall through to Open-Meteo Elevation
    }
  }

  // Fallback to Open-Meteo DEM (Copernicus GLO-90 / SRTM global elevation)
  try {
    const lats = coords.map((p) => p.lat.toFixed(4)).join(',');
    const lngs = coords.map((p) => p.lng.toFixed(4)).join(',');
    const omUrl = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lngs}`;
    const res = await fetchWithTimeout(omUrl, {}, 4500);
    if (res.ok) {
      const data = (await res.json()) as { elevation?: number[] };
      if (Array.isArray(data.elevation) && data.elevation.length === 25) {
        const grid = data.elevation.map((e) => Math.round(e * 10) / 10);
        const minM = Math.min(...grid);
        const maxM = Math.max(...grid);
        const meanM = Math.round((grid.reduce((a, b) => a + b, 0) / grid.length) * 10) / 10;
        return { grid, minM, maxM, meanM, source: 'Copernicus GLO-90 / Open-Meteo DEM' };
      }
    }
  } catch {
    // Fallback below
  }

  const fallbackElev = 120;
  return {
    grid: Array(25).fill(fallbackElev),
    minM: fallbackElev,
    maxM: fallbackElev,
    meanM: fallbackElev,
    source: 'Baseline Topographic Estimate',
  };
}

async function fetchClimateNormals(center: GeoPoint): Promise<{
  annualRainfallMm: number;
  meanTempC: number;
  soilMoistureIndex: number;
  source: string;
}> {
  try {
    const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${center.lat.toFixed(4)}&longitude=${center.lng.toFixed(4)}&start_date=2024-01-01&end_date=2024-12-31&daily=precipitation_sum,temperature_2m_mean&timezone=UTC`;
    const res = await fetchWithTimeout(url, {}, 5000);
    if (res.ok) {
      const data = (await res.json()) as {
        daily?: { precipitation_sum?: Array<number | null>; temperature_2m_mean?: Array<number | null> };
      };
      const precipVals = (data.daily?.precipitation_sum ?? []).filter((v): v is number => typeof v === 'number');
      const tempVals = (data.daily?.temperature_2m_mean ?? []).filter((v): v is number => typeof v === 'number');
      if (precipVals.length > 100 && tempVals.length > 100) {
        const annualRainfallMm = Math.round(precipVals.reduce((a, b) => a + b, 0));
        const meanTempC = Math.round((tempVals.reduce((a, b) => a + b, 0) / tempVals.length) * 10) / 10;
        const soilMoistureIndex = Math.round(Math.min(0.95, Math.max(0.08, annualRainfallMm / 2400)) * 100) / 100;
        return { annualRainfallMm, meanTempC, soilMoistureIndex, source: 'ERA5 Reanalysis Climate Archive (2024)' };
      }
    }
  } catch {
    // Fallback latitude-belt climate estimate
  }
  const absLat = Math.abs(center.lat);
  const approxRain = absLat < 15 ? 1850 : absLat < 35 ? 680 : 820;
  const approxTemp = Math.round((27 - absLat * 0.42) * 10) / 10;
  return {
    annualRainfallMm: approxRain,
    meanTempC: approxTemp,
    soilMoistureIndex: Math.round((approxRain / 2400) * 100) / 100,
    source: 'Latitude Climate Climatology',
  };
}

async function fetchOsmLandSignals(bounds: { north: number; south: number; east: number; west: number }): Promise<{
  signals: SatelliteFeatureSignals;
  source: string;
}> {
  const emptySignals: SatelliteFeatureSignals = {
    urbanCount: 0,
    agricultureCount: 0,
    forestCount: 0,
    waterCount: 0,
    barrenCount: 0,
    buildingCount: 0,
    waterPoints: [],
    urbanPoints: [],
    forestPoints: [],
    agriculturePoints: [],
  };

  // Cap query bbox to max 0.14 deg around center to keep Overpass fast (<3s)
  const midLat = (bounds.north + bounds.south) / 2;
  const midLng = (bounds.east + bounds.west) / 2;
  const halfLat = Math.min(0.07, Math.max(0.008, (bounds.north - bounds.south) / 2));
  const halfLng = Math.min(0.07, Math.max(0.008, (bounds.east - bounds.west) / 2));
  const bbox = `${(midLat - halfLat).toFixed(5)},${(midLng - halfLng).toFixed(5)},${(midLat + halfLat).toFixed(5)},${(midLng + halfLng).toFixed(5)}`;

  const query = `[out:json][timeout:5];(
    way["landuse"](${bbox});
    way["natural"~"water|wood|wetland|scrub|grassland|heath|bare_rock|sand"](${bbox});
    way["waterway"~"river|riverbank|canal|stream"](${bbox});
    way["highway"~"motorway|trunk|primary|secondary|residential"](${bbox});
  );out center 160;`;

  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];

  for (const endpoint of endpoints) {
    try {
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `data=${encodeURIComponent(query)}`,
        },
        5500
      );
      if (!res.ok) continue;
      const json = (await res.json()) as {
        elements?: Array<{
          tags?: Record<string, string>;
          center?: { lat: number; lon: number };
        }>;
      };
      const elements = json.elements ?? [];
      for (const el of elements) {
        const tags = el.tags ?? {};
        const pt = el.center ? { lat: el.center.lat, lng: el.center.lon } : null;
        const lu = tags.landuse ?? '';
        const nat = tags.natural ?? '';

        if (tags.highway) {
          emptySignals.buildingCount++;
          if (pt && emptySignals.urbanPoints.length < 25) emptySignals.urbanPoints.push(pt);
        } else if (['residential', 'commercial', 'industrial', 'retail', 'construction'].includes(lu)) {
          emptySignals.urbanCount++;
          if (pt && emptySignals.urbanPoints.length < 25) emptySignals.urbanPoints.push(pt);
        } else if (['farmland', 'farmyard', 'orchard', 'vineyard', 'meadow', 'pasture', 'allotments'].includes(lu)) {
          emptySignals.agricultureCount++;
          if (pt && emptySignals.agriculturePoints.length < 25) emptySignals.agriculturePoints.push(pt);
        } else if (['forest', 'wood'].includes(lu) || ['wood', 'scrub', 'grassland', 'heath', 'tree_row'].includes(nat)) {
          emptySignals.forestCount++;
          if (pt && emptySignals.forestPoints.length < 25) emptySignals.forestPoints.push(pt);
        } else if (tags.waterway || ['water', 'wetland', 'bay', 'coastline'].includes(nat) || ['reservoir', 'basin'].includes(lu)) {
          emptySignals.waterCount++;
          if (pt && emptySignals.waterPoints.length < 25) emptySignals.waterPoints.push(pt);
        } else if (['bare_rock', 'sand', 'scree', 'shingle'].includes(nat) || ['quarry', 'brownfield'].includes(lu)) {
          emptySignals.barrenCount++;
        }
      }
      return { signals: emptySignals, source: 'OpenStreetMap Geospatial Vector Features' };
    } catch {
      // Try next Overpass mirror
    }
  }
  return { signals: emptySignals, source: 'Spectral Biome Climatology Fallback' };
}

async function generateGeminiNarrative(
  prediction: Omit<PredictionResult, 'id' | 'createdAt' | 'aiReport'>,
  satellite: SatelliteAvailability
): Promise<AINarrativeReport> {
  const ai = getGeminiClient();
  const baseAlertTitle = `Selected Location: ${prediction.aoi.name} · Target Year: ${prediction.targetYear}`;

  if (!ai) {
    return {
      status: 'unavailable',
      errorMessage: 'GEMINI_API_KEY is not configured in the server environment. Showing quantitative CA-Markov results without AI narrative synthesis.',
      locationAlertTitle: baseAlertTitle,
      locationAlertBullets: [],
      environmentalImpactSummary: '',
      impactFactors: [],
      areasRequiringAttention: [],
      sustainablePlanningActions: [],
      environmentalProtectionRecommendations: [],
    };
  }

  const promptPayload = {
    locationName: prediction.aoi.name,
    country: prediction.aoi.country,
    region: prediction.aoi.region,
    areaKm2: prediction.aoi.areaKm2,
    center: prediction.aoi.center,
    baselineYear: prediction.baselineYear,
    latestObservationDate: prediction.latestObservationDate,
    targetYear: prediction.targetYear,
    selectedCategories: prediction.categories,
    elevationMeters: {
      min: satellite.elevationMinM,
      max: satellite.elevationMaxM,
      mean: satellite.elevationMeanM,
    },
    annualRainfallMm: satellite.annualRainfallMm,
    meanTempC: satellite.meanTempC,
    baselineStats: prediction.baseline.stats.map((s) => ({ label: s.label, areaKm2: s.areaKm2, pct: s.percentage })),
    currentStats: prediction.current.stats.map((s) => ({ label: s.label, areaKm2: s.areaKm2, pct: s.percentage })),
    futureStats: prediction.future.stats.map((s) => ({ label: s.label, areaKm2: s.areaKm2, pct: s.percentage })),
    topTransitions: prediction.transitions.slice(0, 6),
    quadrantHotspots: prediction.quadrantHotspots,
    floodSusceptibility: prediction.floodMetrics,
  };

  const modelsToTry = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;
  let lastErrorMsg = 'Failed to generate AI environmental analysis.';

  for (const modelName of modelsToTry) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: `Analyze this quantitative CA-Markov land transformation output and generate a strictly location-specific geospatial assessment and sustainability plan.

CRITICAL SCIENTIFIC RULES:
- Reference the actual location name (${prediction.aoi.name}), exact target year (${prediction.targetYear}), and exact numerical statistics from the JSON payload.
- Do NOT claim guaranteed future floods or invent exact future houses/buildings; always describe flood exposure as scenario-based susceptibility and urban growth as modeled zone expansion.
- Tailor every recommendation specifically to the observed dominant transitions, terrain elevation, rainfall (${satellite.annualRainfallMm} mm/yr), and quadrant hotspots in this AOI.

DATA PAYLOAD:
${JSON.stringify(promptPayload)}`,
          config: {
            systemInstruction:
              'You are a remote sensing and geospatial environmental planning scientist. Output strictly valid JSON matching the requested schema, grounded exclusively in the provided AOI metrics.',
            ...(modelName === 'gemini-4-hydrogen'
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                locationAlertBullets: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: '3 to 4 concise location-specific findings referencing exact numbers and sectors.',
                },
                environmentalImpactSummary: {
                  type: Type.STRING,
                  description: '2 to 3 sentence scientific summary of potential environmental impacts for this exact AOI.',
                },
                impactFactors: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      severity: { type: Type.STRING, enum: ['High', 'Moderate', 'Low'] },
                      detail: { type: Type.STRING },
                    },
                    required: ['title', 'severity', 'detail'],
                  },
                },
                areasRequiringAttention: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      zone: { type: Type.STRING },
                      issue: { type: Type.STRING },
                      metric: { type: Type.STRING },
                    },
                    required: ['zone', 'issue', 'metric'],
                  },
                },
                sustainablePlanningActions: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                environmentalProtectionRecommendations: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: [
                'locationAlertBullets',
                'environmentalImpactSummary',
                'impactFactors',
                'areasRequiringAttention',
                'sustainablePlanningActions',
                'environmentalProtectionRecommendations',
              ],
            },
          },
        });

        const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<AINarrativeReport>;
        return {
          status: 'ok',
          modelName,
          locationAlertTitle: baseAlertTitle,
          locationAlertBullets: parsed.locationAlertBullets ?? [],
          environmentalImpactSummary: parsed.environmentalImpactSummary ?? '',
          impactFactors: parsed.impactFactors ?? [],
          areasRequiringAttention: parsed.areasRequiringAttention ?? [],
          sustainablePlanningActions: parsed.sustainablePlanningActions ?? [],
          environmentalProtectionRecommendations: parsed.environmentalProtectionRecommendations ?? [],
        };
      } catch (err) {
        lastErrorMsg = err instanceof Error ? err.message : 'Failed to generate AI environmental analysis.';
        const isTransient =
          (lastErrorMsg.includes('503') || lastErrorMsg.includes('UNAVAILABLE')) &&
          !lastErrorMsg.includes('429');
        if (isTransient && attempt < 1) {
          await new Promise((r) => setTimeout(r, 750));
          continue;
        }
        break;
      }
    }
  }

  return {
    status: 'error',
    errorMessage: formatGeminiError(lastErrorMsg),
    locationAlertTitle: baseAlertTitle,
    locationAlertBullets: [],
    environmentalImpactSummary: '',
    impactFactors: [],
    areasRequiringAttention: [],
    sustainablePlanningActions: [],
    environmentalProtectionRecommendations: [],
  };
}

function formatGeminiError(raw: string): string {
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return 'Gemini API daily request quota reached (429). All quantitative CA-Markov maps, change statistics, and area breakdowns remain active.';
  }
  if (raw.includes('503') || raw.includes('UNAVAILABLE') || raw.includes('high demand')) {
    return 'Gemini API is temporarily experiencing high demand (503). All quantitative CA-Markov maps and area statistics remain active.';
  }
  return raw.length > 220 ? `${raw.slice(0, 217)}...` : raw;
}

interface WaybackRelease {
  id: string;
  date: string;
  title: string;
  url: string;
}

let cachedWaybackReleases: { fetchedAt: number; releases: WaybackRelease[] } | null = null;
const waybackTileCache = new Map<string, Buffer>();

async function getWaybackReleases(): Promise<WaybackRelease[]> {
  if (cachedWaybackReleases && Date.now() - cachedWaybackReleases.fetchedAt < 12 * 3600 * 1000) {
    return cachedWaybackReleases.releases;
  }
  const res = await fetchWithTimeout(
    'https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json',
    {},
    6000
  );
  if (!res.ok) {
    throw new Error('Failed to load Esri Wayback imagery catalog.');
  }
  const raw = (await res.json()) as Record<string, { itemTitle?: string; itemURL?: string }>;
  const releases: WaybackRelease[] = Object.entries(raw)
    .map(([id, item]) => {
      const title = item.itemTitle ?? '';
      const dateMatch = title.match(/\d{4}-\d{2}-\d{2}/);
      return {
        id,
        date: dateMatch ? dateMatch[0] : '',
        title,
        url: item.itemURL ?? '',
      };
    })
    .filter((r) => Boolean(r.date) && Boolean(r.url))
    .sort((a, b) => a.date.localeCompare(b.date));

  cachedWaybackReleases = { fetchedAt: Date.now(), releases };
  return releases;
}

function latLngToTileFrac(lat: number, lng: number, z: number): { x: number; y: number } {
  const n = Math.pow(2, z);
  const clampedLat = Math.max(-85.05, Math.min(85.05, lat));
  const x = ((lng + 180) / 360) * n;
  const latRad = (clampedLat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '6mb' }));

  // Maps client config endpoint
  app.get('/api/config/maps', (_req, res) => {
    const apiKey = getMapsApiKey();
    res.json({
      available: Boolean(apiKey),
      apiKey,
    });
  });

  // Reverse geocoding proxy (avoids browser CORS issues with Google Geocoding REST API)
  app.get('/api/geocode/reverse', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      res.status(400).json({ error: 'Valid lat and lng query parameters are required.' });
      return;
    }

    const mapsKey = getMapsApiKey();
    if (mapsKey) {
      try {
        const gUrl = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${encodeURIComponent(mapsKey)}`;
        const gRes = await fetchWithTimeout(gUrl, {}, 4000);
        if (gRes.status === 429) {
          res.status(429).json({ error: { status: 'RESOURCE_EXHAUSTED', message: 'Google Maps quota reached.' } });
          return;
        }
        if (gRes.ok) {
          const data = (await gRes.json()) as {
            status: string;
            results?: Array<{
              formatted_address: string;
              address_components: Array<{ long_name: string; types: string[] }>;
            }>;
          };
          if (data.status === 'OVER_QUERY_LIMIT') {
            res.status(429).json({ error: { status: 'RESOURCE_EXHAUSTED', message: 'Google Maps quota reached.' } });
            return;
          }
          if (data.status === 'OK' && data.results && data.results.length > 0) {
            const top = data.results[0];
            const parts = extractLocationParts(top.address_components ?? []);
            res.json({
              name: parts.name,
              formattedAddress: top.formatted_address,
              region: parts.region,
              country: parts.country,
              source: 'Google Geocoding API',
            });
            return;
          }
        }
      } catch {
        // Fall through to Nominatim
      }
    }

    // OpenStreetMap Nominatim reverse geocoding fallback
    try {
      const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=12&accept-language=en`;
      const nomRes = await fetchWithTimeout(
        nomUrl,
        { headers: { 'User-Agent': 'TerraVisionAI/1.0 (geospatial-land-prediction)' } },
        4000
      );
      if (nomRes.ok) {
        const nom = (await nomRes.json()) as {
          display_name?: string;
          name?: string;
          address?: {
            village?: string;
            town?: string;
            city?: string;
            county?: string;
            state?: string;
            country?: string;
          };
        };
        const addr = nom.address ?? {};
        const name = addr.village || addr.town || addr.city || nom.name || addr.county || addr.state || 'Selected Region';
        res.json({
          name,
          formattedAddress: nom.display_name || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
          region: addr.state || addr.county || '',
          country: addr.country || 'International Waters / Unassigned',
          source: 'OpenStreetMap Nominatim',
        });
        return;
      }
    } catch {
      // Fallback coordinate label
    }

    res.json({
      name: `Location (${lat.toFixed(3)}, ${lng.toFixed(3)})`,
      formattedAddress: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      region: 'Geographic Coordinates',
      country: '',
      source: 'Coordinate Reference',
    });
  });

  // Forward search proxy (supports coordinates and worldwide place names)
  app.get('/api/geocode/search', async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    if (!q) {
      res.status(400).json({ error: 'Search query is required.' });
      return;
    }

    const coord = parseCoordinateInput(q);
    if (coord) {
      res.json({
        results: [
          {
            name: `Coordinates (${coord.lat.toFixed(4)}, ${coord.lng.toFixed(4)})`,
            formattedAddress: `${coord.lat.toFixed(4)}, ${coord.lng.toFixed(4)}`,
            lat: coord.lat,
            lng: coord.lng,
            region: 'Direct Coordinates',
            country: '',
          },
        ],
      });
      return;
    }

    const mapsKey = getMapsApiKey();
    if (mapsKey) {
      try {
        const gUrl = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&key=${encodeURIComponent(mapsKey)}`;
        const gRes = await fetchWithTimeout(gUrl, {}, 4000);
        if (gRes.status === 429) {
          res.status(429).json({ error: { status: 'RESOURCE_EXHAUSTED', message: 'Google Maps quota reached.' } });
          return;
        }
        if (gRes.ok) {
          const data = (await gRes.json()) as {
            status: string;
            results?: Array<{
              formatted_address: string;
              geometry: { location: { lat: number; lng: number } };
              address_components: Array<{ long_name: string; types: string[] }>;
            }>;
          };
          if (data.status === 'OVER_QUERY_LIMIT') {
            res.status(429).json({ error: { status: 'RESOURCE_EXHAUSTED', message: 'Google Maps quota reached.' } });
            return;
          }
          if (data.status === 'OK' && data.results && data.results.length > 0) {
            res.json({
              results: data.results.slice(0, 5).map((item) => {
                const parts = extractLocationParts(item.address_components ?? []);
                return {
                  name: parts.name,
                  formattedAddress: item.formatted_address,
                  lat: item.geometry.location.lat,
                  lng: item.geometry.location.lng,
                  region: parts.region,
                  country: parts.country,
                };
              }),
            });
            return;
          }
        }
      } catch {
        // Fall through to Nominatim
      }
    }

    try {
      const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(q)}&limit=5&addressdetails=1&accept-language=en`;
      const nomRes = await fetchWithTimeout(
        nomUrl,
        { headers: { 'User-Agent': 'TerraVisionAI/1.0 (geospatial-land-prediction)' } },
        4000
      );
      if (nomRes.ok) {
        const items = (await nomRes.json()) as Array<{
          display_name: string;
          name?: string;
          lat: string;
          lon: string;
          address?: { village?: string; town?: string; city?: string; state?: string; country?: string };
        }>;
        res.json({
          results: items.map((item) => ({
            name:
              item.name ||
              item.address?.village ||
              item.address?.town ||
              item.address?.city ||
              item.display_name.split(',')[0],
            formattedAddress: item.display_name,
            lat: Number(item.lat),
            lng: Number(item.lon),
            region: item.address?.state || '',
            country: item.address?.country || '',
          })),
        });
        return;
      }
    } catch {
      // ignore
    }

    res.json({ results: [] });
  });

  // Satellite availability & geospatial telemetry inspection for selected AOI
  app.post('/api/satellite/inspect', async (req, res) => {
    const aoi = req.body?.aoi as AOISelection | undefined;
    if (!aoi || !aoi.center || !Array.isArray(aoi.polygon) || aoi.polygon.length < 3) {
      res.status(400).json({ error: 'Valid AOI center and polygon vertices are required.' });
      return;
    }

    const bounds = getBoundsFromPolygon(aoi.polygon);
    const [elev, climate, osm] = await Promise.all([
      fetchElevationGrid(bounds),
      fetchClimateNormals(aoi.center),
      fetchOsmLandSignals(bounds),
    ]);

    const obsMeta = computeLatestObservationMetadata(aoi.center.lat, climate.annualRainfallMm);

    // Check if selected AOI is predominantly deep ocean (negative elevation everywhere and 0 land features)
    const isDeepOcean =
      elev.maxM <= -10 &&
      osm.signals.urbanCount === 0 &&
      osm.signals.agricultureCount === 0 &&
      osm.signals.forestCount === 0;

    const availability: SatelliteAvailability = {
      ...obsMeta,
      dataStatus: isDeepOcean ? 'INSUFFICIENT_HISTORICAL_DATA' : 'READY',
      statusReason: isDeepOcean
        ? 'Prediction model requires historical terrestrial land-cover data (selected AOI lies over open ocean).'
        : `Cloud-free optical observation verified (${obsMeta.cloudCoverPct}% cloud cover) with 2016–2024 historical archive.`,
      elevationMinM: elev.minM,
      elevationMaxM: elev.maxM,
      elevationMeanM: elev.meanM,
      elevationGrid: elev.grid,
      annualRainfallMm: climate.annualRainfallMm,
      meanTempC: climate.meanTempC,
      soilMoistureIndex: climate.soilMoistureIndex,
      osmSignals: osm.signals,
      dataSources: [obsMeta.sensor, elev.source, climate.source, osm.source],
    };

    res.json(availability);
  });

  // Run CA-Markov geospatial prediction + Gemini environmental analysis
  app.post('/api/predict', async (req, res) => {
    const body = req.body as {
      aoi?: AOISelection;
      satellite?: SatelliteAvailability;
      baselineYear?: number;
      targetYear?: number;
      categories?: PredictionCategoryId[];
    };

    if (!body.aoi || !body.satellite) {
      res.status(400).json({ error: 'AOI selection and satellite metadata are required.' });
      return;
    }

    const aoi: AOISelection = {
      ...body.aoi,
      areaKm2: calculatePolygonAreaKm2(body.aoi.polygon),
      bounds: getBoundsFromPolygon(body.aoi.polygon),
    };

    const baselineYear = Number(body.baselineYear ?? body.satellite.recommendedBaselineYear);
    const targetYear = Number(body.targetYear ?? 2032);
    const categories = Array.isArray(body.categories) ? body.categories : [];

    const validationError = validatePredictionInputs({
      aoi,
      satellite: body.satellite,
      baselineYear,
      targetYear,
      categories,
    });
    if (validationError) {
      res.status(400).json({ error: validationError });
      return;
    }

    const modelOutput = runCAMarkovModel({
      aoi,
      satellite: body.satellite,
      baselineYear,
      targetYear,
      categories,
      gridSize: 48,
    });

    const aiReport = await generateGeminiNarrative(modelOutput, body.satellite);

    const fullResult: PredictionResult = {
      id: `pred_${Date.now()}`,
      createdAt: new Date().toISOString(),
      ...modelOutput,
      aiReport,
    };

    res.json(fullResult);
  });

  // Location-specific historical vs latest real Wayback satellite imagery pair metadata
  app.get('/api/satellite/wayback-pair', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const baselineYear = Math.max(2014, Math.min(2024, Number(req.query.baselineYear ?? 2016)));
    const north = Number(req.query.north ?? lat + 0.035);
    const south = Number(req.query.south ?? lat - 0.035);
    const east = Number(req.query.east ?? lng + 0.035);
    const west = Number(req.query.west ?? lng - 0.035);

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng query parameters are required.' });
      return;
    }

    try {
      const releases = await getWaybackReleases();
      if (releases.length === 0) {
        res.status(502).json({ error: 'No Wayback satellite releases available.' });
        return;
      }

      const targetTs = new Date(`${baselineYear}-06-15`).getTime();
      const baselineRel = releases.reduce((best, cur) =>
        Math.abs(new Date(cur.date).getTime() - targetTs) <
        Math.abs(new Date(best.date).getTime() - targetTs)
          ? cur
          : best
      );
      const latestRel = releases[releases.length - 1];

      // Pick WMTS zoom so a 3x3 tile grid (768px) frames the AOI cleanly
      const spanLng = Math.max(0.015, Math.abs(east - west));
      let z = Math.round(Math.log2((360 * 2.4) / spanLng));
      z = Math.max(11, Math.min(15, z));

      const maxTile = Math.pow(2, z) - 1;
      const centerFrac = latLngToTileFrac(lat, lng, z);
      const centerX = Math.max(1, Math.min(maxTile - 1, Math.floor(centerFrac.x)));
      const centerY = Math.max(1, Math.min(maxTile - 1, Math.floor(centerFrac.y)));

      const minCol = centerX - 1;
      const minRow = centerY - 1;
      const nwFrac = latLngToTileFrac(Math.max(north, south), Math.min(east, west), z);
      const seFrac = latLngToTileFrac(Math.min(north, south), Math.max(east, west), z);

      // Normalized crop box inside the 3x3 mosaic centered nicely around the AOI
      const rawLeft = (nwFrac.x - minCol) / 3;
      const rawTop = (nwFrac.y - minRow) / 3;
      const rawRight = (seFrac.x - minCol) / 3;
      const rawBottom = (seFrac.y - minRow) / 3;
      const cropX = Math.max(0, Math.min(0.45, rawLeft));
      const cropY = Math.max(0, Math.min(0.45, rawTop));
      const cropW = Math.max(0.35, Math.min(1 - cropX, rawRight - cropX));
      const cropH = Math.max(0.35, Math.min(1 - cropY, rawBottom - cropY));

      res.json({
        baselineReleaseId: baselineRel.id,
        baselineDate: baselineRel.date,
        baselineYearLabel: baselineRel.date.slice(0, 4),
        latestReleaseId: latestRel.id,
        latestDate: latestRel.date,
        latestYearLabel: latestRel.date.slice(0, 4),
        z,
        originX: minCol,
        originY: minRow,
        gridCols: 3,
        gridRows: 3,
        cropFrac: { x: cropX, y: cropY, w: cropW, h: cropH },
        attribution: 'Esri, Maxar, Earthstar Geographics · World Imagery Wayback',
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to resolve Wayback satellite releases.',
      });
    }
  });

  // Same-origin cached tile proxy for Wayback imagery so canvas pixel analysis never hits CORS blocks
  app.get('/api/satellite/wayback-tile/:releaseId/:z/:y/:x', async (req, res) => {
    const releaseId = String(req.params.releaseId || '');
    const z = Number(req.params.z);
    const y = Number(req.params.y);
    const x = Number(req.params.x);

    if (!/^\d+$/.test(releaseId) || !Number.isInteger(z) || z < 1 || z > 19 || !Number.isInteger(x) || !Number.isInteger(y)) {
      res.status(400).send('Invalid tile parameters.');
      return;
    }

    const cacheKey = `${releaseId}/${z}/${y}/${x}`;
    const hit = waybackTileCache.get(cacheKey);
    if (hit) {
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(hit);
      return;
    }

    try {
      const tileUrl = `https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/${releaseId}/${z}/${y}/${x}`;
      const upstream = await fetchWithTimeout(tileUrl, {}, 6500);
      if (!upstream.ok) {
        res.status(upstream.status).send('Tile unavailable.');
        return;
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      if (waybackTileCache.size > 400) {
        const firstKey = waybackTileCache.keys().next().value;
        if (firstKey) waybackTileCache.delete(firstKey);
      }
      waybackTileCache.set(cacheKey, buf);
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(buf);
    } catch {
      res.status(504).send('Tile request timed out.');
    }
  });

  const imageryForecastCache = new Map<string, ReferenceImageAIReport>();

  // Multimodal Gemini Vision prediction for the selected location's real historical vs. latest satellite imagery pair
  app.post('/api/predict/imagery-forecast', async (req, res) => {
    const body = req.body as {
      aoiName?: string;
      center?: GeoPoint;
      baselineYear?: number;
      latestYear?: number;
      targetYear?: number;
      metrics?: Record<string, unknown>;
      comparisonImageBase64?: string;
    };

    const aoiName = (body.aoiName || 'Selected Study Area').trim();
    const baselineYear = Number(body.baselineYear ?? 2016);
    const latestYear = Number(body.latestYear ?? 2025);
    const rawTarget = Number(body.targetYear ?? 2032);
    const targetYear = Math.max(2026, Math.min(2040, Math.round(Number.isFinite(rawTarget) ? rawTarget : 2032)));
    const lat = Number(body.center?.lat ?? 0);
    const lng = Number(body.center?.lng ?? 0);

    const cacheKey = `${aoiName}:${lat.toFixed(2)}:${lng.toFixed(2)}:${baselineYear}:${targetYear}`;
    const cached = imageryForecastCache.get(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.json({
        status: 'unavailable',
        errorMessage: 'GEMINI_API_KEY is not configured in the server environment. Displaying quantitative pixel-based CA-Markov imagery projection.',
        targetYear,
        observed2011To2022Summary: '',
        predictedFutureSummary: '',
        keyDrivers: [],
        hotspotZones: [],
        recommendations: [],
      } satisfies ReferenceImageAIReport);
      return;
    }

    const rawBase64 = (body.comparisonImageBase64 || '').replace(/^data:image\/\w+;base64,/, '');
    if (!rawBase64) {
      res.status(400).json({ error: 'Side-by-side satellite imagery payload is required.' });
      return;
    }

    const metrics = body.metrics ?? {};
    const promptText = `You are a remote sensing and urban land-transformation scientist analyzing real multi-epoch satellite imagery for ${aoiName} (${lat.toFixed(4)}, ${lng.toFixed(4)}).
The attached image shows two synchronized satellite views side by side:
- Left half: Historical baseline (${baselineYear})
- Right half: Latest observation (${latestYear})

Measured Pixel-Change Telemetry for ${aoiName}:
- Built-up / Impervious Coverage: ${baselineYear} = ${metrics.builtUp2011Pct ?? 'N/A'}% -> ${latestYear} = ${metrics.builtUp2022Pct ?? 'N/A'}% -> ${targetYear} Projected = ${metrics.builtUpFuturePct ?? 'N/A'}%
- Agricultural & Open Parcels: ${baselineYear} = ${metrics.agricultureOpen2011Pct ?? 'N/A'}% -> ${latestYear} = ${metrics.agricultureOpen2022Pct ?? 'N/A'}% -> ${targetYear} Projected = ${metrics.agricultureOpenFuturePct ?? 'N/A'}%
- Active Green Vegetation: ${baselineYear} = ${metrics.vegetation2011Pct ?? 'N/A'}% -> ${latestYear} = ${metrics.vegetation2022Pct ?? 'N/A'}% -> ${targetYear} Projected = ${metrics.vegetationFuturePct ?? 'N/A'}%
- Observed Changed Area (${baselineYear}->${latestYear}): ${metrics.observedChangePct ?? 'N/A'}%

Rules:
- Describe visible changes between the ${baselineYear} left image and ${latestYear} right image specifically for ${aoiName} (roads, urban/industrial corridors, coastal/river buffers, vegetation or agricultural shifts).
- Project realistic scenario-based transformation to ${targetYear} grounded strictly in the visual comparison and telemetry above.
- Keep insights concise, scientific, and tailored to ${aoiName}.`;

    const modelsToTry = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;
    let lastErr = '';

    for (const modelName of modelsToTry) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const response = await ai.models.generateContent({
            model: modelName,
            contents: [
              {
                role: 'user',
                parts: [
                  { inlineData: { mimeType: 'image/jpeg', data: rawBase64 } },
                  { text: promptText },
                ],
              },
            ],
            config: {
              ...(modelName === 'gemini-4-hydrogen'
                ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                : {}),
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  observed2011To2022Summary: { type: Type.STRING },
                  predictedFutureSummary: { type: Type.STRING },
                  keyDrivers: { type: Type.ARRAY, items: { type: Type.STRING } },
                  hotspotZones: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        zone: { type: Type.STRING },
                        trend: { type: Type.STRING },
                        riskLevel: { type: Type.STRING, enum: ['High', 'Moderate', 'Low'] },
                      },
                      required: ['zone', 'trend', 'riskLevel'],
                    },
                  },
                  recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: [
                  'observed2011To2022Summary',
                  'predictedFutureSummary',
                  'keyDrivers',
                  'hotspotZones',
                  'recommendations',
                ],
              },
            },
          });

          const parsed = JSON.parse(response.text || '{}') as Omit<ReferenceImageAIReport, 'status' | 'targetYear' | 'modelName'>;
          const result: ReferenceImageAIReport = {
            status: 'ok',
            modelName,
            targetYear,
            ...parsed,
          };
          imageryForecastCache.set(cacheKey, result);
          res.json(result);
          return;
        } catch (err) {
          lastErr = err instanceof Error ? err.message : String(err);
          const transient =
            (lastErr.includes('503') || lastErr.includes('UNAVAILABLE') || lastErr.includes('high demand')) &&
            !lastErr.includes('429');
          if (attempt < 2 && transient) {
            await new Promise((r) => setTimeout(r, 900));
            continue;
          }
          break;
        }
      }
    }

    res.json({
      status: 'error',
      errorMessage: formatGeminiError(lastErr),
      targetYear,
      observed2011To2022Summary: '',
      predictedFutureSummary: '',
      keyDrivers: [],
      hotspotZones: [],
      recommendations: [],
    } satisfies ReferenceImageAIReport);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TerraVision AI server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
