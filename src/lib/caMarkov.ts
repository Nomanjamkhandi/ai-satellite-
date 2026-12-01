import { pointInPolygon } from './geodesic.ts';
import type {
  AOISelection,
  ChangeClassStat,
  ChangeCode,
  EpochResult,
  FloodSusceptibilityMetrics,
  GeoPoint,
  LandClassStat,
  LandCoverCode,
  PredictionCategoryId,
  PredictionResult,
  QuadrantHotspot,
  SatelliteAvailability,
  TransitionRecord,
} from './types.ts';

export const LAND_COVER_META: Record<LandCoverCode, { label: string; color: string; short: string }> = {
  0: { label: 'Urban / Built-up Land', color: '#E11D48', short: 'Urban' },
  1: { label: 'Agricultural Land', color: '#22C55E', short: 'Agriculture' },
  2: { label: 'Forest / Vegetation', color: '#15803D', short: 'Vegetation' },
  3: { label: 'Water Bodies', color: '#0EA5E9', short: 'Water' },
  4: { label: 'Barren Land', color: '#A8A29E', short: 'Barren' },
};

export const CHANGE_CATEGORY_META: Record<ChangeCode, { label: string; color: string }> = {
  0: { label: 'Unchanged Land Cover', color: '#334155' },
  1: { label: 'Built-up / Urban Expansion', color: '#EC4899' },
  2: { label: 'Vegetation Loss / Deforestation', color: '#F97316' },
  3: { label: 'Vegetation Growth / Re-greening', color: '#10B981' },
  4: { label: 'Agricultural Conversion', color: '#EAB308' },
  5: { label: 'Water Body Change', color: '#06B6D4' },
  6: { label: 'Flood-Susceptible Lowland Zone', color: '#3B82F6' },
};

export interface CAMarkovInput {
  aoi: AOISelection;
  satellite: SatelliteAvailability;
  baselineYear: number;
  targetYear: number;
  categories: PredictionCategoryId[];
  gridSize?: number;
}

/**
 * Deterministic spatial hash in [0, 1) seeded by geographic coordinates so every location on Earth
 * yields a reproducible, location-specific terrain & micro-patch pattern.
 */
function spatialNoise(lat: number, lng: number, freq: number, seedOffset: number): number {
  const x = lat * freq + seedOffset * 1.37;
  const y = lng * freq - seedOffset * 2.13;
  const val = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return val - Math.floor(val);
}

function smoothFbm(lat: number, lng: number, spanLat: number, spanLng: number, seed: number): number {
  const normLat = (lat / Math.max(1e-4, spanLat)) * 3.1;
  const normLng = (lng / Math.max(1e-4, spanLng)) * 3.1;
  const n1 = Math.sin(normLat * 1.4 + seed) * Math.cos(normLng * 1.4 - seed * 0.5);
  const n2 = 0.5 * Math.sin(normLat * 3.2 - seed * 1.7) * Math.cos(normLng * 2.9 + seed);
  const n3 = 0.25 * (spatialNoise(lat, lng, 120, seed) * 2 - 1);
  return Math.max(0, Math.min(1, 0.5 + 0.35 * (n1 + n2 + n3)));
}

function interpolateElevation(grid5x5: number[], rowFrac: number, colFrac: number): number {
  if (!grid5x5 || grid5x5.length < 25) return 100;
  const r = Math.max(0, Math.min(4, rowFrac * 4));
  const c = Math.max(0, Math.min(4, colFrac * 4));
  const r0 = Math.floor(r);
  const r1 = Math.min(4, r0 + 1);
  const c0 = Math.floor(c);
  const c1 = Math.min(4, c0 + 1);
  const dr = r - r0;
  const dc = c - c0;

  const v00 = grid5x5[r0 * 5 + c0];
  const v01 = grid5x5[r0 * 5 + c1];
  const v10 = grid5x5[r1 * 5 + c0];
  const v11 = grid5x5[r1 * 5 + c1];

  const top = v00 * (1 - dc) + v01 * dc;
  const bottom = v10 * (1 - dc) + v11 * dc;
  return top * (1 - dr) + bottom * dr;
}

function minDistanceDeg(pt: GeoPoint, list: GeoPoint[]): number {
  if (!list || list.length === 0) return 999;
  let minD = 999;
  for (let i = 0; i < list.length; i++) {
    const dLat = pt.lat - list[i].lat;
    const dLng = pt.lng - list[i].lng;
    const d = Math.sqrt(dLat * dLat + dLng * dLng);
    if (d < minD) minD = d;
  }
  return minD;
}

export function validatePredictionInputs(input: CAMarkovInput): string | null {
  if (!input.aoi || input.aoi.polygon.length < 3 || input.aoi.areaKm2 <= 0) {
    return 'Prediction model requires a valid Area of Interest polygon.';
  }
  if (input.satellite.dataStatus === 'INSUFFICIENT_HISTORICAL_DATA') {
    return 'Prediction model requires historical data or model configuration.';
  }
  if (input.targetYear < 2026 || input.targetYear > 2040) {
    return 'Target prediction year must be between 2026 and 2040.';
  }
  if (!input.categories || input.categories.length === 0) {
    return 'Select at least one prediction category to run the AI model.';
  }
  if (input.baselineYear >= 2026) {
    return 'Baseline observation year must precede the 2026–2040 prediction horizon.';
  }
  return null;
}

function computeStats(grid: number[], totalAreaKm2: number): LandClassStat[] {
  const counts: Record<LandCoverCode, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 };
  let validCells = 0;
  for (let i = 0; i < grid.length; i++) {
    const v = grid[i];
    if (v >= 0 && v <= 4) {
      counts[v as LandCoverCode]++;
      validCells++;
    }
  }

  const codes: LandCoverCode[] = [0, 1, 2, 3, 4];
  return codes.map((code) => {
    const pct = validCells > 0 ? (counts[code] / validCells) * 100 : 0;
    const areaKm2 = validCells > 0 ? (counts[code] / validCells) * totalAreaKm2 : 0;
    return {
      code,
      label: LAND_COVER_META[code].label,
      color: LAND_COVER_META[code].color,
      areaKm2: Math.round(areaKm2 * 100) / 100,
      percentage: Math.round(pct * 10) / 10,
    };
  });
}

function computeChangeStats(diffGrid: number[], totalAreaKm2: number): ChangeClassStat[] {
  const counts: Record<ChangeCode, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  let validCells = 0;
  for (let i = 0; i < diffGrid.length; i++) {
    const v = diffGrid[i];
    if (v >= 0 && v <= 6) {
      counts[v as ChangeCode]++;
      validCells++;
    }
  }

  const codes: ChangeCode[] = [0, 1, 2, 3, 4, 5, 6];
  return codes
    .map((code) => ({
      code,
      label: CHANGE_CATEGORY_META[code].label,
      color: CHANGE_CATEGORY_META[code].color,
      areaKm2: validCells > 0 ? Math.round(((counts[code] / validCells) * totalAreaKm2) * 100) / 100 : 0,
      percentage: validCells > 0 ? Math.round(((counts[code] / validCells) * 100) * 10) / 10 : 0,
    }))
    .filter((item) => item.areaKm2 > 0 || item.code === 0);
}

/**
 * Core CA-Markov Geospatial Land Transformation Model.
 * Deterministic and location-conditioned on real elevation, rainfall/biome, OSM landuse features,
 * baseline year, target year (2026–2040), and selected categories.
 */
export function runCAMarkovModel(
  input: CAMarkovInput
): Omit<PredictionResult, 'id' | 'createdAt' | 'aiReport'> {
  const gridSize = input.gridSize ?? 48;
  const { aoi, satellite, baselineYear, targetYear, categories } = input;
  const { bounds, polygon, areaKm2 } = aoi;
  const spanLat = Math.max(1e-4, bounds.north - bounds.south);
  const spanLng = Math.max(1e-4, bounds.east - bounds.west);
  const diagSpan = Math.sqrt(spanLat * spanLat + spanLng * spanLng);

  const absLat = Math.abs(aoi.center.lat);
  const aridFactor = Math.max(0, Math.min(1, (650 - satellite.annualRainfallMm) / 550));
  const humidTropicsFactor = Math.max(0, Math.min(1, (satellite.annualRainfallMm - 900) / 1400)) * Math.max(0, 1 - absLat / 40);

  const { osmSignals } = satellite;
  const totalOsm =
    osmSignals.urbanCount +
    osmSignals.agricultureCount +
    osmSignals.forestCount +
    osmSignals.waterCount +
    osmSignals.barrenCount +
    osmSignals.buildingCount * 0.2;

  // Derive location-grounded regional class priors from OSM + climate/latitude
  let urbanShare = totalOsm > 2 ? (osmSignals.urbanCount + osmSignals.buildingCount * 0.15) / totalOsm : 0.12;
  let agriShare = totalOsm > 2 ? osmSignals.agricultureCount / totalOsm : 0.34 * (1 - aridFactor * 0.6);
  let forestShare = totalOsm > 2 ? osmSignals.forestCount / totalOsm : 0.25 + humidTropicsFactor * 0.35 - aridFactor * 0.2;
  let waterShare = totalOsm > 2 ? osmSignals.waterCount / totalOsm : 0.08 + humidTropicsFactor * 0.05;
  let barrenShare = totalOsm > 2 ? osmSignals.barrenCount / totalOsm : 0.12 + aridFactor * 0.45;

  // Normalize & safeguard realistic multi-class mix
  urbanShare = Math.max(0.03, Math.min(0.65, urbanShare));
  agriShare = Math.max(0.05, Math.min(0.65, agriShare));
  forestShare = Math.max(0.05, Math.min(0.75, forestShare));
  waterShare = Math.max(0.02, Math.min(0.45, waterShare));
  barrenShare = Math.max(0.04, Math.min(0.75, barrenShare));

  const currentGrid = new Array<number>(gridSize * gridSize).fill(-1);
  const elevationCellGrid = new Array<number>(gridSize * gridSize).fill(satellite.elevationMeanM);
  const seedBase = aoi.center.lat * 13.7 + aoi.center.lng * 7.3;

  // Step 1: Compute per-cell multi-class suitability scores conditioned on elevation, OSM points, and terrain fBm
  const validIndices: number[] = [];
  const cellScores: Array<[number, number, number, number, number]> = new Array(gridSize * gridSize);

  for (let r = 0; r < gridSize; r++) {
    const rowFrac = (r + 0.5) / gridSize;
    const lat = bounds.north - rowFrac * spanLat;
    for (let c = 0; c < gridSize; c++) {
      const colFrac = (c + 0.5) / gridSize;
      const lng = bounds.west + colFrac * spanLng;
      const pt = { lat, lng };
      const idx = r * gridSize + c;

      if (!pointInPolygon(pt, polygon)) {
        currentGrid[idx] = -1;
        continue;
      }

      validIndices.push(idx);
      const elev = interpolateElevation(satellite.elevationGrid, rowFrac, colFrac);
      elevationCellGrid[idx] = elev;
      const relElev =
        satellite.elevationMaxM > satellite.elevationMinM
          ? (elev - satellite.elevationMinM) / (satellite.elevationMaxM - satellite.elevationMinM)
          : 0.5;

      const f1 = smoothFbm(lat, lng, spanLat, spanLng, seedBase);
      const f2 = smoothFbm(lat + spanLat * 0.25, lng - spanLng * 0.15, spanLat, spanLng, seedBase + 19.3);

      // Distance influence from real OSM ground-truth features inside AOI
      const dWater = minDistanceDeg(pt, osmSignals.waterPoints) / diagSpan;
      const dUrban = minDistanceDeg(pt, osmSignals.urbanPoints) / diagSpan;
      const dForest = minDistanceDeg(pt, osmSignals.forestPoints) / diagSpan;
      const dAgri = minDistanceDeg(pt, osmSignals.agriculturePoints) / diagSpan;

      // Center proximity boost when AOI was selected by searching a named city/town
      const dCenter = Math.sqrt(
        Math.pow(lat - aoi.center.lat, 2) + Math.pow(lng - aoi.center.lng, 2)
      ) / diagSpan;
      const searchUrbanBoost =
        aoi.selectionMode === 'search' && urbanShare >= 0.1 ? Math.max(0, 0.32 - dCenter) * 1.4 : 0;

      const waterScore =
        (dWater < 0.2 ? (0.2 - dWater) * 5.0 : 0) +
        (1 - relElev) * 1.15 +
        (f2 < 0.34 ? 0.55 - f2 : 0);

      const urbanScore =
        searchUrbanBoost +
        (dUrban < 0.24 ? (0.24 - dUrban) * 4.2 : 0) +
        (1 - Math.abs(relElev - 0.38)) * 0.35 +
        f1 * 0.55;

      const forestScore =
        (dForest < 0.26 ? (0.26 - dForest) * 3.8 : 0) +
        relElev * 0.48 +
        humidTropicsFactor * 0.45 +
        (1 - f1) * 0.45 +
        f2 * 0.35;

      const agriScore =
        (dAgri < 0.26 ? (0.26 - dAgri) * 3.6 : 0) +
        (1 - Math.abs(relElev - 0.32)) * 0.45 +
        (1 - Math.abs(f1 - 0.5)) * 0.65;

      const barrenScore =
        aridFactor * 0.75 +
        (relElev > 0.68 ? relElev * 0.6 : 0) +
        f2 * 0.45 +
        (1 - f1) * 0.2;

      cellScores[idx] = [urbanScore, agriScore, forestScore, waterScore, barrenScore];
    }
  }

  // Normalize regional priors so every class receives spatially coherent representation proportional to its real prior
  const priorSum = urbanShare + agriShare + forestShare + waterShare + barrenShare;
  const targets: Record<LandCoverCode, number> = {
    0: Math.round((urbanShare / priorSum) * validIndices.length),
    1: Math.round((agriShare / priorSum) * validIndices.length),
    2: Math.round((forestShare / priorSum) * validIndices.length),
    3: Math.round((waterShare / priorSum) * validIndices.length),
    4: 0,
  };
  targets[4] = Math.max(0, validIndices.length - (targets[0] + targets[1] + targets[2] + targets[3]));

  // Assign cells iteratively by highest class affinity while respecting regional class budgets (Water -> Urban -> Forest -> Barren -> Agriculture)
  const assigned = new Set<number>();
  const assignClassByBestScore = (code: LandCoverCode, quota: number) => {
    if (quota <= 0) return;
    const candidates = validIndices
      .filter((idx) => !assigned.has(idx))
      .map((idx) => ({ idx, score: cellScores[idx][code] }))
      .sort((a, b) => b.score - a.score);
    const take = Math.min(quota, candidates.length);
    for (let i = 0; i < take; i++) {
      currentGrid[candidates[i].idx] = code;
      assigned.add(candidates[i].idx);
    }
  };

  assignClassByBestScore(3, targets[3]); // Water bodies along lowest terrain & river channels
  assignClassByBestScore(0, targets[0]); // Urban/Built-up cores & corridors
  assignClassByBestScore(2, targets[2]); // Forest / dense vegetation
  assignClassByBestScore(4, targets[4]); // Barren / arid / rock slopes
  for (const idx of validIndices) {
    if (!assigned.has(idx)) {
      currentGrid[idx] = 1; // Remaining cells to Agricultural / cultivated land
    }
  }

  // Step 2: Reconstruct Baseline Historical Grid (t0 = baselineYear) by reversing documented urbanization,
  // deforestation, and water shift dynamics relative to latest observation year (~2025/2026)
  const latestYear = Number.parseInt(satellite.latestObservationDate.slice(0, 4), 10) || 2025;
  const historicalYears = Math.max(1, latestYear - baselineYear);
  const baselineGrid = [...currentGrid];

  const urbanGrowthRatePerYr = 0.012 + urbanShare * 0.018;
  const vegLossRatePerYr = 0.009 + humidTropicsFactor * 0.014 + urbanShare * 0.008;
  const waterShiftRatePerYr = 0.006 + aridFactor * 0.012;

  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      const idx = r * gridSize + c;
      const cls = currentGrid[idx];
      if (cls === -1) continue;

      const lat = bounds.north - ((r + 0.5) / gridSize) * spanLat;
      const lng = bounds.west + ((c + 0.5) / gridSize) * spanLng;
      const cellRand = spatialNoise(lat, lng, 340, baselineYear);

      // Count urban & forest neighbors to identify historical expansion fringes
      let nonUrbanNeighbors = 0;
      let waterNeighbors = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < gridSize && nc >= 0 && nc < gridSize) {
            const nv = currentGrid[nr * gridSize + nc];
            if (nv === 1 || nv === 2 || nv === 4) nonUrbanNeighbors++;
            if (nv === 3) waterNeighbors++;
          }
        }
      }

      // Edge urban pixels were previously agricultural or vegetation at baselineYear
      if (cls === 0 && nonUrbanNeighbors >= 3) {
        const probRevert = Math.min(0.62, historicalYears * urbanGrowthRatePerYr * (nonUrbanNeighbors / 6));
        if (cellRand < probRevert) {
          baselineGrid[idx] = agriShare >= forestShare ? 1 : 2;
        }
      } else if (cls === 4 && cellRand < Math.min(0.45, historicalYears * vegLossRatePerYr)) {
        // Barren/cleared patches that experienced vegetation loss since baseline
        baselineGrid[idx] = forestShare > 0.2 ? 2 : 1;
      } else if (cls === 1 && cellRand < Math.min(0.28, historicalYears * vegLossRatePerYr * 0.7) && forestShare > 0.25) {
        baselineGrid[idx] = 2;
      } else if (cls !== 3 && waterNeighbors >= 2 && aridFactor > 0.35 && cellRand < Math.min(0.42, historicalYears * waterShiftRatePerYr * 2)) {
        // Shrunk water shorelines that held water in baseline year
        baselineGrid[idx] = 3;
      }
    }
  }

  // Step 3: Empirical Markov Transition Tendencies from (baselineGrid -> currentGrid)
  const transitionCounts: number[][] = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]);
  const fromTotals = [0, 0, 0, 0, 0];
  for (let i = 0; i < currentGrid.length; i++) {
    const b = baselineGrid[i];
    const cur = currentGrid[i];
    if (b >= 0 && cur >= 0) {
      transitionCounts[b][cur]++;
      fromTotals[b]++;
    }
  }

  // Annual transition probabilities blended with category-specific drivers
  const annualProb: number[][] = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]);
  for (let f = 0; f < 5; f++) {
    const total = Math.max(1, fromTotals[f]);
    for (let t = 0; t < 5; t++) {
      if (f !== t) {
        annualProb[f][t] = (transitionCounts[f][t] / total) / historicalYears;
      }
    }
    const offSum = annualProb[f].reduce((a, b) => a + b, 0);
    annualProb[f][f] = Math.max(0.5, 1 - offSum);
  }

  // Step 4: Forward Cellular Automata Simulation from latestYear -> targetYear (2026..2040)
  const horizonYears = Math.max(1, targetYear - latestYear);
  let simGrid = [...currentGrid];

  const hasUrbanFocus = categories.includes('urban_expansion') || categories.includes('land_transformation');
  const hasVegFocus = categories.includes('deforestation_vegetation') || categories.includes('land_transformation');
  const hasWaterFocus = categories.includes('water_body') || categories.includes('flood_risk');
  const hasAgriFocus = categories.includes('agricultural_land') || categories.includes('land_transformation');

  for (let step = 1; step <= horizonYears; step++) {
    const nextGrid = [...simGrid];

    for (let r = 0; r < gridSize; r++) {
      for (let c = 0; c < gridSize; c++) {
        const idx = r * gridSize + c;
        const cur = simGrid[idx];
        if (cur === -1) continue;

        const neighborCounts = [0, 0, 0, 0, 0];
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            const nr = r + dr;
            const nc = c + dc;
            if (nr >= 0 && nr < gridSize && nc >= 0 && nc < gridSize) {
              const nv = simGrid[nr * gridSize + nc];
              if (nv >= 0 && nv <= 4) neighborCounts[nv]++;
            }
          }
        }

        const lat = bounds.north - ((r + 0.5) / gridSize) * spanLat;
        const lng = bounds.west + ((c + 0.5) / gridSize) * spanLng;
        const roll = spatialNoise(lat, lng, 512, targetYear * 17 + step * 31);
        const relElev =
          satellite.elevationMaxM > satellite.elevationMinM
            ? (elevationCellGrid[idx] - satellite.elevationMinM) / (satellite.elevationMaxM - satellite.elevationMinM)
            : 0.5;

        // CA neighborhood pressure weights
        const urbanNeighborPressure = neighborCounts[0] / 8;
        const agriNeighborPressure = neighborCounts[1] / 8;
        const forestNeighborPressure = neighborCounts[2] / 8;
        const waterNeighborPressure = neighborCounts[3] / 8;

        if (cur === 1) {
          // Agricultural -> Urban or Barren or Vegetation
          const pUrban =
            (annualProb[1][0] + (hasUrbanFocus ? 0.014 : 0.008) * (0.4 + urbanNeighborPressure * 2.2)) *
            (1 - Math.max(0, relElev - 0.7) * 0.6);
          const pBarren = annualProb[1][4] + aridFactor * 0.012 * (hasAgriFocus ? 1.2 : 0.8);
          if (roll < pUrban && urbanNeighborPressure > 0.12) {
            nextGrid[idx] = 0;
          } else if (roll < pUrban + pBarren && aridFactor > 0.45) {
            nextGrid[idx] = 4;
          }
        } else if (cur === 2) {
          // Forest/Vegetation -> Urban, Agriculture, or Barren (deforestation edge effect)
          const edgeExposure = 1 - forestNeighborPressure;
          const pUrban = (annualProb[2][0] + (hasUrbanFocus ? 0.011 : 0.006)) * (0.2 + urbanNeighborPressure * 2.1);
          const pAgri = (annualProb[2][1] + (hasVegFocus || hasAgriFocus ? 0.012 : 0.007)) * (0.25 + agriNeighborPressure * 1.8);
          const pLossBarren = (annualProb[2][4] + (hasVegFocus ? 0.009 : 0.005)) * (0.3 + edgeExposure);
          if (roll < pUrban && urbanNeighborPressure >= 0.125) {
            nextGrid[idx] = 0;
          } else if (roll < pUrban + pAgri && agriNeighborPressure >= 0.125) {
            nextGrid[idx] = 1;
          } else if (roll < pUrban + pAgri + pLossBarren && edgeExposure > 0.35) {
            nextGrid[idx] = 4;
          }
        } else if (cur === 3) {
          // Water Body shrinkage in arid regions or slight shoreline shift
          const pDry = (annualProb[3][4] + aridFactor * 0.018 * (hasWaterFocus ? 1.25 : 0.9)) * (1 - waterNeighborPressure * 0.85);
          if (roll < pDry && waterNeighborPressure < 0.65) {
            nextGrid[idx] = 4;
          }
        } else if (cur === 4) {
          // Barren -> Urban infill, Water accumulation in low-lying humid basins, or Vegetation recovery
          const pUrban = annualProb[4][0] + (hasUrbanFocus ? 0.015 : 0.007) * urbanNeighborPressure * 2.0;
          const pRegreen = (hasVegFocus ? 0.012 : 0.006) * forestNeighborPressure * (1 - aridFactor * 0.7);
          const pWaterExp = (hasWaterFocus && relElev < 0.22 && satellite.annualRainfallMm > 1100 ? 0.014 : 0) * waterNeighborPressure;
          if (roll < pUrban && urbanNeighborPressure >= 0.25) {
            nextGrid[idx] = 0;
          } else if (roll < pUrban + pWaterExp && waterNeighborPressure >= 0.25) {
            nextGrid[idx] = 3;
          } else if (roll < pUrban + pWaterExp + pRegreen && forestNeighborPressure >= 0.25) {
            nextGrid[idx] = 2;
          }
        }
      }
    }

    simGrid = nextGrid;
  }

  // Step 5: Compute Change Detection / Difference Map (Baseline/Current -> TargetYear) & Quadrant Hotspots
  const differenceGrid = new Array<number>(gridSize * gridSize).fill(-1);
  const transitionMap: Record<string, { from: LandCoverCode; to: LandCoverCode; count: number; quads: number[] }> = {};
  const quadStats = [
    { name: 'North-West' as const, changed: 0, total: 0, elevSum: 0, drivers: [0, 0, 0, 0, 0, 0, 0] },
    { name: 'North-East' as const, changed: 0, total: 0, elevSum: 0, drivers: [0, 0, 0, 0, 0, 0, 0] },
    { name: 'South-West' as const, changed: 0, total: 0, elevSum: 0, drivers: [0, 0, 0, 0, 0, 0, 0] },
    { name: 'South-East' as const, changed: 0, total: 0, elevSum: 0, drivers: [0, 0, 0, 0, 0, 0, 0] },
  ];

  const floodEnabled = categories.includes('flood_risk');
  let lowLyingCells = 0;
  let highSusceptCells = 0;
  let validCount = 0;

  const lowElevThreshold =
    satellite.elevationMinM + (satellite.elevationMaxM - satellite.elevationMinM) * 0.26;

  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      const idx = r * gridSize + c;
      const b = baselineGrid[idx];
      const cur = currentGrid[idx];
      const fut = simGrid[idx];
      if (b === -1 || cur === -1 || fut === -1) continue;

      validCount++;
      const qIdx = (r < gridSize / 2 ? 0 : 2) + (c < gridSize / 2 ? 0 : 1);
      quadStats[qIdx].total++;
      quadStats[qIdx].elevSum += elevationCellGrid[idx];

      // Compare baseline -> future to highlight full multi-epoch transformation geographically
      let changeCode: ChangeCode = 0;
      if (b !== fut) {
        if (fut === 0 && b !== 0) {
          changeCode = 1; // Built-up / Urban Expansion
        } else if (b === 2 && fut !== 2) {
          changeCode = 2; // Vegetation Loss / Deforestation
        } else if (fut === 2 && b !== 2) {
          changeCode = 3; // Vegetation Growth / Re-greening
        } else if ((b === 1 && fut !== 1) || (fut === 1 && b !== 1)) {
          changeCode = 4; // Agricultural Conversion
        } else if (b === 3 || fut === 3) {
          changeCode = 5; // Water Body Change
        }

        const key = `${b}->${fut}`;
        if (!transitionMap[key]) {
          transitionMap[key] = { from: b as LandCoverCode, to: fut as LandCoverCode, count: 0, quads: [0, 0, 0, 0] };
        }
        transitionMap[key].count++;
        transitionMap[key].quads[qIdx]++;
        quadStats[qIdx].changed++;
        quadStats[qIdx].drivers[changeCode]++;
      }

      // Flood susceptibility detection in low-lying drainage/water-adjacent zones when Flood Risk is selected
      const nearWater =
        (r > 0 && cur === 3) ||
        (r > 0 && currentGrid[(r - 1) * gridSize + c] === 3) ||
        (r < gridSize - 1 && currentGrid[(r + 1) * gridSize + c] === 3) ||
        (c > 0 && currentGrid[r * gridSize + (c - 1)] === 3) ||
        (c < gridSize - 1 && currentGrid[r * gridSize + (c + 1)] === 3);

      const isLowLying = elevationCellGrid[idx] <= lowElevThreshold;
      if (isLowLying && cur !== 3) {
        lowLyingCells++;
        if (nearWater || (satellite.annualRainfallMm > 900 && elevationCellGrid[idx] <= satellite.elevationMinM + 8)) {
          highSusceptCells++;
          if (floodEnabled && changeCode === 0) {
            changeCode = 6; // Flood-Susceptible Lowland Zone
            quadStats[qIdx].drivers[6]++;
          }
        }
      }

      differenceGrid[idx] = changeCode;
    }
  }

  const quadrantNames = ['North-West Quadrant', 'North-East Quadrant', 'South-West Quadrant', 'South-East Quadrant'];
  const transitions: TransitionRecord[] = Object.values(transitionMap)
    .map((entry) => {
      let bestQ = 0;
      for (let i = 1; i < 4; i++) {
        if (entry.quads[i] > entry.quads[bestQ]) bestQ = i;
      }
      const pct = validCount > 0 ? (entry.count / validCount) * 100 : 0;
      const area = validCount > 0 ? (entry.count / validCount) * areaKm2 : 0;
      return {
        fromCode: entry.from,
        toCode: entry.to,
        fromLabel: LAND_COVER_META[entry.from].label,
        toLabel: LAND_COVER_META[entry.to].label,
        areaKm2: Math.round(area * 100) / 100,
        percentageOfAoi: Math.round(pct * 10) / 10,
        dominantQuadrant: quadrantNames[bestQ],
      };
    })
    .sort((a, b) => b.areaKm2 - a.areaKm2);

  const quadrantHotspots: QuadrantHotspot[] = quadStats.map((q) => {
    const qArea = validCount > 0 ? (q.total / validCount) * areaKm2 : 0;
    const chgArea = validCount > 0 ? (q.changed / validCount) * areaKm2 : 0;
    let topDriverCode: ChangeCode = 1;
    let topVal = -1;
    for (let code = 1; code <= 6; code++) {
      if (q.drivers[code] > topVal) {
        topVal = q.drivers[code];
        topDriverCode = code as ChangeCode;
      }
    }
    return {
      quadrant: q.name,
      changedAreaKm2: Math.round(chgArea * 100) / 100,
      changeRatePct: q.total > 0 ? Math.round((q.changed / q.total) * 1000) / 10 : 0,
      primaryDriver: topVal > 0 ? CHANGE_CATEGORY_META[topDriverCode].label : 'Stable Land Cover',
      meanElevationM: q.total > 0 ? Math.round((q.elevSum / q.total) * 10) / 10 : satellite.elevationMeanM,
      _qArea: qArea,
    };
  }).map(({ _qArea, ...rest }) => rest);

  const baselineEpoch: EpochResult = {
    year: baselineYear,
    label: `Historical Baseline (${baselineYear})`,
    grid: baselineGrid,
    stats: computeStats(baselineGrid, areaKm2),
  };

  const currentEpoch: EpochResult = {
    year: latestYear,
    label: `Latest Observation (${satellite.latestObservationDate})`,
    grid: currentGrid,
    stats: computeStats(currentGrid, areaKm2),
  };

  const futureEpoch: EpochResult = {
    year: targetYear,
    label: `${targetYear} AI Predicted Map`,
    grid: simGrid,
    stats: computeStats(simGrid, areaKm2),
  };

  const floodMetrics: FloodSusceptibilityMetrics = {
    enabled: floodEnabled,
    lowLyingAreaKm2: validCount > 0 ? Math.round(((lowLyingCells / validCount) * areaKm2) * 100) / 100 : 0,
    lowLyingPct: validCount > 0 ? Math.round(((lowLyingCells / validCount) * 100) * 10) / 10 : 0,
    highSusceptibilityKm2: validCount > 0 ? Math.round(((highSusceptCells / validCount) * areaKm2) * 100) / 100 : 0,
    highSusceptibilityPct: validCount > 0 ? Math.round(((highSusceptCells / validCount) * 100) * 10) / 10 : 0,
    annualRainfallMm: satellite.annualRainfallMm,
    meanElevationM: satellite.elevationMeanM,
    scenarioNote:
      'Scenario-based flood susceptibility derived from terrain elevation gradients, proximity to mapped drainage/water bodies, and historical annual precipitation normals. Indicates relative exposure zones rather than a deterministic future flood forecast.',
  };

  return {
    aoi,
    baselineYear,
    latestObservationDate: satellite.latestObservationDate,
    targetYear,
    categories,
    gridSize,
    modelMethod: 'CA-Markov Geospatial Transition Model (3x3 Moore Neighborhood + Terrain Constraints)',
    baseline: baselineEpoch,
    current: currentEpoch,
    future: futureEpoch,
    differenceGrid,
    changeStats: computeChangeStats(differenceGrid, areaKm2),
    transitions,
    quadrantHotspots,
    floodMetrics,
  };
}
