import test from 'node:test';
import assert from 'node:assert/strict';
import { calculatePolygonAreaKm2, createBoundingBoxRing, parseCoordinateInput } from './geodesic.ts';
import { runCAMarkovModel, validatePredictionInputs } from './caMarkov.ts';
import { analyzeReferenceHalves } from './referenceImagePrediction.ts';
import type { AOISelection, SatelliteAvailability } from './types.ts';

function buildMockSatellite(overrides: Partial<SatelliteAvailability> = {}): SatelliteAvailability {
  return {
    latestObservationDate: '2026-02-14',
    sensor: 'Sentinel-2 L2A',
    cloudCoverPct: 4.2,
    spatialResolutionMeters: 10,
    availableBaselineYears: [2016, 2018, 2020, 2022, 2024],
    recommendedBaselineYear: 2018,
    dataStatus: 'READY',
    statusReason: 'Cloud-free optical composite verified.',
    elevationMinM: 12,
    elevationMaxM: 94,
    elevationMeanM: 42,
    elevationGrid: Array.from({ length: 25 }, (_, i) => 15 + (i % 5) * 14 + Math.floor(i / 5) * 4),
    annualRainfallMm: 1120,
    meanTempC: 24.5,
    soilMoistureIndex: 0.48,
    osmSignals: {
      urbanCount: 18,
      agricultureCount: 24,
      forestCount: 20,
      waterCount: 6,
      barrenCount: 5,
      buildingCount: 110,
      waterPoints: [{ lat: 16.825, lng: 75.705 }],
      urbanPoints: [{ lat: 16.832, lng: 75.714 }],
      forestPoints: [{ lat: 16.818, lng: 75.722 }],
      agriculturePoints: [{ lat: 16.84, lng: 75.698 }],
    },
    dataSources: ['Sentinel-2 Catalog', 'Elevation Grid', 'ERA5 Precipitation'],
    ...overrides,
  };
}

function buildMockAOI(lat = 16.8302, lng = 75.71, name = 'Test Basin'): AOISelection {
  const polygon = createBoundingBoxRing({ lat, lng }, 4);
  const areaKm2 = calculatePolygonAreaKm2(polygon);
  return {
    name,
    formattedAddress: `${name}, Sample Region`,
    country: 'Sample Country',
    region: 'Sample State',
    center: { lat, lng },
    polygon,
    bounds: {
      north: Math.max(...polygon.map((p) => p.lat)),
      south: Math.min(...polygon.map((p) => p.lat)),
      east: Math.max(...polygon.map((p) => p.lng)),
      west: Math.min(...polygon.map((p) => p.lng)),
    },
    areaKm2,
    selectionMode: 'rectangle',
  };
}

test('calculatePolygonAreaKm2 computes accurate geodesic area for 8km x 8km box', () => {
  const ring = createBoundingBoxRing({ lat: 16.8302, lng: 75.71 }, 4);
  const area = calculatePolygonAreaKm2(ring);
  assert.ok(area > 58 && area < 70, `Expected ~64 km2, got ${area}`);
});

test('parseCoordinateInput parses decimal and cardinal coordinate strings', () => {
  const c1 = parseCoordinateInput('35.6762, 139.6503');
  assert.deepEqual(c1, { lat: 35.6762, lng: 139.6503 });

  const c2 = parseCoordinateInput('3.4653° S, 62.2159° W');
  assert.deepEqual(c2, { lat: -3.4653, lng: -62.2159 });

  assert.equal(parseCoordinateInput('Tokyo, Japan'), null);
  assert.equal(parseCoordinateInput('99.0, 200.0'), null);
});

test('CA-Markov model conserves total AOI area across Baseline, Current, and Future epochs', () => {
  const aoi = buildMockAOI();
  const sat = buildMockSatellite();

  const res = runCAMarkovModel({
    aoi,
    satellite: sat,
    baselineYear: 2018,
    targetYear: 2034,
    categories: ['land_transformation', 'urban_expansion', 'deforestation_vegetation'],
    gridSize: 32,
  });

  const sumEpoch = (stats: { areaKm2: number }[]) =>
    stats.reduce((acc, s) => acc + s.areaKm2, 0);

  const baselineSum = sumEpoch(res.baseline.stats);
  const currentSum = sumEpoch(res.current.stats);
  const futureSum = sumEpoch(res.future.stats);

  assert.ok(Math.abs(baselineSum - aoi.areaKm2) < 0.5, `Baseline sum ${baselineSum} != ${aoi.areaKm2}`);
  assert.ok(Math.abs(currentSum - aoi.areaKm2) < 0.5, `Current sum ${currentSum} != ${aoi.areaKm2}`);
  assert.ok(Math.abs(futureSum - aoi.areaKm2) < 0.5, `Future sum ${futureSum} != ${aoi.areaKm2}`);
});

test('CA-Markov produces location-specific outputs for distinct geographies and target years', () => {
  const humidForestAoi = buildMockAOI(-3.4653, -62.2159, 'Amazonas Basin');
  const humidForestSat = buildMockSatellite({
    annualRainfallMm: 2450,
    osmSignals: {
      urbanCount: 1,
      agricultureCount: 3,
      forestCount: 45,
      waterCount: 12,
      barrenCount: 1,
      buildingCount: 10,
      waterPoints: [{ lat: -3.46, lng: -62.21 }],
      urbanPoints: [],
      forestPoints: [{ lat: -3.47, lng: -62.22 }],
      agriculturePoints: [],
    },
  });

  const aridCityAoi = buildMockAOI(25.2048, 55.2708, 'Desert Metropolis');
  const aridCitySat = buildMockSatellite({
    annualRainfallMm: 95,
    osmSignals: {
      urbanCount: 42,
      agricultureCount: 2,
      forestCount: 1,
      waterCount: 4,
      barrenCount: 36,
      buildingCount: 450,
      waterPoints: [{ lat: 25.21, lng: 55.26 }],
      urbanPoints: [{ lat: 25.2048, lng: 55.2708 }],
      forestPoints: [],
      agriculturePoints: [],
    },
  });

  const r1 = runCAMarkovModel({
    aoi: humidForestAoi,
    satellite: humidForestSat,
    baselineYear: 2018,
    targetYear: 2035,
    categories: ['deforestation_vegetation', 'water_body'],
    gridSize: 32,
  });

  const r2 = runCAMarkovModel({
    aoi: aridCityAoi,
    satellite: aridCitySat,
    baselineYear: 2018,
    targetYear: 2035,
    categories: ['urban_expansion', 'land_transformation'],
    gridSize: 32,
  });

  const forestShareR1 = r1.current.stats.find((s) => s.code === 2)!.percentage;
  const forestShareR2 = r2.current.stats.find((s) => s.code === 2)!.percentage;
  assert.ok(forestShareR1 > forestShareR2 + 20, `Expected forest AOI (${forestShareR1}%) >> arid city (${forestShareR2}%)`);

  const rEarly = runCAMarkovModel({
    aoi: aridCityAoi,
    satellite: aridCitySat,
    baselineYear: 2018,
    targetYear: 2026,
    categories: ['urban_expansion'],
    gridSize: 32,
  });
  const rLate = runCAMarkovModel({
    aoi: aridCityAoi,
    satellite: aridCitySat,
    baselineYear: 2018,
    targetYear: 2040,
    categories: ['urban_expansion'],
    gridSize: 32,
  });

  const urban2026 = rEarly.future.stats.find((s) => s.code === 0)!.areaKm2;
  const urban2040 = rLate.future.stats.find((s) => s.code === 0)!.areaKm2;
  assert.ok(urban2040 >= urban2026, `Expected 2040 urban (${urban2040}) >= 2026 urban (${urban2026})`);
});

test('validatePredictionInputs enforces required categories and historical data', () => {
  const aoi = buildMockAOI();
  const sat = buildMockSatellite();
  assert.match(
    validatePredictionInputs({
      aoi,
      satellite: { ...sat, dataStatus: 'INSUFFICIENT_HISTORICAL_DATA' },
      baselineYear: 2018,
      targetYear: 2030,
      categories: ['land_transformation'],
    }) ?? '',
    /requires historical data/i
  );

  assert.match(
    validatePredictionInputs({
      aoi,
      satellite: sat,
      baselineYear: 2018,
      targetYear: 2030,
      categories: [],
    }) ?? '',
    /at least one prediction category/i
  );

  assert.equal(
    validatePredictionInputs({
      aoi,
      satellite: sat,
      baselineYear: 2018,
      targetYear: 2030,
      categories: ['flood_risk'],
    }),
    null
  );
});

test('CA-Markov quantile allocation prevents minority urban and water class collapse in riverine cities', () => {
  const manausAoi = buildMockAOI(-3.119, -60.0217, 'Manaus');
  const manausSat = buildMockSatellite({
    annualRainfallMm: 2280,
    elevationMinM: 21,
    elevationMaxM: 92,
    elevationMeanM: 54,
    osmSignals: {
      urbanCount: 14,
      agricultureCount: 4,
      forestCount: 38,
      waterCount: 16,
      barrenCount: 2,
      buildingCount: 65,
      waterPoints: [{ lat: -3.145, lng: -60.02 }],
      urbanPoints: [{ lat: -3.115, lng: -60.02 }],
      forestPoints: [{ lat: -3.09, lng: -60.04 }],
      agriculturePoints: [{ lat: -3.1, lng: -60.005 }],
    },
  });

  const res = runCAMarkovModel({
    aoi: manausAoi,
    satellite: manausSat,
    baselineYear: 2018,
    targetYear: 2035,
    categories: ['urban_expansion', 'water_body', 'flood_risk', 'deforestation_vegetation'],
    gridSize: 32,
  });

  const urbanCurrent = res.current.stats.find((s) => s.code === 0)!;
  const waterCurrent = res.current.stats.find((s) => s.code === 3)!;
  const forestCurrent = res.current.stats.find((s) => s.code === 2)!;

  assert.ok(urbanCurrent.areaKm2 > 1.0, `Expected Manaus urban area > 1.0 km2, got ${urbanCurrent.areaKm2}`);
  assert.ok(waterCurrent.areaKm2 > 1.0, `Expected Manaus water area > 1.0 km2, got ${waterCurrent.areaKm2}`);
  assert.ok(forestCurrent.areaKm2 > 10.0, `Expected Manaus forest area > 10.0 km2, got ${forestCurrent.areaKm2}`);
});

test('analyzeReferenceHalves detects 2011->2022 built-up growth and monotonically projects 2028->2040', () => {
  const width = 96;
  const height = 96;
  const left = new Uint8ClampedArray(width * height * 4);
  const right = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      // 2011: mostly green cropland (R:65, G:115, B:55) with small central urban core
      const inOldUrban = x > 32 && x < 54 && y > 50 && y < 74;
      left[p] = inOldUrban ? 165 : 65;
      left[p + 1] = inOldUrban ? 160 : 115;
      left[p + 2] = inOldUrban ? 155 : 55;
      left[p + 3] = 255;

      // 2022: expanded NE logistics hub & west edge (R:195, G:195, B:195) replacing fields
      const inNewWarehouse = (x > 58 && y < 44) || (x > 16 && x < 34 && y > 32 && y < 56);
      const isUrban2022 = inOldUrban || inNewWarehouse;
      right[p] = isUrban2022 ? 195 : 85;
      right[p + 1] = isUrban2022 ? 195 : 115;
      right[p + 2] = isUrban2022 ? 195 : 60;
      right[p + 3] = 255;
    }
  }

  const m2028 = analyzeReferenceHalves(left, right, width, height, 2028, 8);
  const m2040 = analyzeReferenceHalves(left, right, width, height, 2040, 8);
  const mWayback = analyzeReferenceHalves(left, right, width, height, 2034, {
    blockSize: 8,
    maskCornerPill: false,
    baselineYear: 2016,
    latestYear: 2026,
    corridorPrior: false,
  });

  assert.ok(m2028.builtUp2022Pct > m2028.builtUp2011Pct, `Expected 2022 built-up (${m2028.builtUp2022Pct}%) > 2011 (${m2028.builtUp2011Pct}%)`);
  assert.ok(m2040.builtUpFuturePct >= m2028.builtUpFuturePct, `Expected 2040 built-up (${m2040.builtUpFuturePct}%) >= 2028 (${m2028.builtUpFuturePct}%)`);
  assert.ok(m2028.observedChangePct > 5, `Expected non-trivial observed change %, got ${m2028.observedChangePct}`);
  const sumFuture = m2040.builtUpFuturePct + m2040.agricultureOpenFuturePct + m2040.vegetationFuturePct;
  assert.ok(Math.abs(sumFuture - 100) < 0.5, `Expected future percentages sum ~100%, got ${sumFuture}`);
  assert.equal(mWayback.baselineYearLabel, '2016');
  assert.equal(mWayback.latestYearLabel, '2026');
  assert.ok(mWayback.builtUpFuturePct >= mWayback.builtUp2022Pct);
});


