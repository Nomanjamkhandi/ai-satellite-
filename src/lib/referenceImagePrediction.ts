export interface ReferenceImageMetrics {
  targetYear: number;
  baselineYearLabel: string;
  latestYearLabel: string;
  builtUp2011Pct: number;
  builtUp2022Pct: number;
  builtUpFuturePct: number;
  agricultureOpen2011Pct: number;
  agricultureOpen2022Pct: number;
  agricultureOpenFuturePct: number;
  vegetation2011Pct: number;
  vegetation2022Pct: number;
  vegetationFuturePct: number;
  observedChangePct: number;
  projectedAdditionalChangePct: number;
  quadrantExpansion: {
    label: string;
    observedPct: number;
    projectedPct: number;
  }[];
  /**
   * Per-block future prediction grid:
   * 0 = unchanged / low change,
   * 1 = observed baseline->latest built-up/impervious expansion,
   * 2 = projected latest->targetYear built-up expansion,
   * 3 = vegetation/crop loss hotspot,
   * 4 = vegetation gain/stable green
   */
  gridCols: number;
  gridRows: number;
  gridCodes: Uint8Array;
}

export interface ReferenceImageAIReport {
  status: 'ok' | 'unavailable' | 'error';
  errorMessage?: string;
  modelName?: string;
  targetYear: number;
  observed2011To2022Summary: string;
  predictedFutureSummary: string;
  keyDrivers: string[];
  hotspotZones: {
    zone: string;
    trend: string;
    riskLevel: 'High' | 'Moderate' | 'Low';
  }[];
  recommendations: string[];
}

export interface AnalyzeHalvesOptions {
  blockSize?: number;
  maskCornerPill?: boolean;
  baselineYear?: number;
  latestYear?: number;
  corridorPrior?: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/**
 * Computes global mean luminance & contrast for an RGBA frame so multi-year imagery
 * with different atmospheric haze or solar illumination calibrates comparably.
 */
function computeImageStats(rgba: Uint8ClampedArray, width: number, height: number) {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < width * height; i += 4) {
    const p = i * 4;
    sum += (rgba[p] + rgba[p + 1] + rgba[p + 2]) / 3;
    count++;
  }
  const meanLum = count > 0 ? sum / count : 128;

  let varSum = 0;
  for (let i = 0; i < width * height; i += 4) {
    const p = i * 4;
    const d = (rgba[p] + rgba[p + 1] + rgba[p + 2]) / 3 - meanLum;
    varSum += d * d;
  }
  const stdLum = Math.max(18, Math.sqrt(varSum / Math.max(1, count)));
  return { meanLum, stdLum };
}

/**
 * Pure pixel-level analyzer comparing baseline and latest satellite imagery halves
 * to compute observed historical land conversion and extrapolate a targetYear (2026-2040)
 * Cellular Automata wavefront across active urban expansion & agricultural conversion corridors.
 */
export function analyzeReferenceHalves(
  leftRgba: Uint8ClampedArray,
  rightRgba: Uint8ClampedArray,
  width: number,
  height: number,
  targetYear: number,
  blockSizeOrOptions: number | AnalyzeHalvesOptions = 8
): ReferenceImageMetrics {
  const opts: AnalyzeHalvesOptions =
    typeof blockSizeOrOptions === 'number'
      ? { blockSize: blockSizeOrOptions, maskCornerPill: true, corridorPrior: true }
      : blockSizeOrOptions;

  const blockSize = opts.blockSize ?? 8;
  const maskCornerPill = opts.maskCornerPill ?? false;
  const corridorPrior = opts.corridorPrior ?? false;
  const baselineYr = opts.baselineYear ?? 2016;
  const latestYr = opts.latestYear ?? 2025;

  const safeTarget = clamp(Math.round(targetYear), 2026, 2040);
  const cols = Math.max(4, Math.floor(width / blockSize));
  const rows = Math.max(4, Math.floor(height / blockSize));
  const totalCells = cols * rows;

  const leftStats = computeImageStats(leftRgba, width, height);
  const rightStats = computeImageStats(rightRgba, width, height);

  // Per-cell spectral states: 0=agriculture/open soil/water, 1=built-up/impervious, 2=vegetation
  const stateBaseline = new Uint8Array(totalCells);
  const stateLatest = new Uint8Array(totalCells);
  const brightnessLatest = new Float32Array(totalCells);
  const diffEnergy = new Float32Array(totalCells);

  let builtBase = 0;
  let vegBase = 0;
  let builtLatest = 0;
  let vegLatest = 0;
  let observedChanged = 0;
  let validCount = 0;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const isPillMask = maskCornerPill && r / rows < 0.14 && c / cols < 0.25;

      let r1Sum = 0;
      let g1Sum = 0;
      let b1Sum = 0;
      let r2Sum = 0;
      let g2Sum = 0;
      let b2Sum = 0;
      let lum1Min = 255;
      let lum1Max = 0;
      let lum2Min = 255;
      let lum2Max = 0;
      let edge1Sum = 0;
      let edge2Sum = 0;
      let count = 0;

      const yStart = r * blockSize;
      const xStart = c * blockSize;
      for (let dy = 0; dy < blockSize && yStart + dy < height; dy++) {
        for (let dx = 0; dx < blockSize && xStart + dx < width; dx++) {
          const px = xStart + dx;
          const py = yStart + dy;
          const p = (py * width + px) * 4;
          const rA = leftRgba[p];
          const gA = leftRgba[p + 1];
          const bA = leftRgba[p + 2];
          const rB = rightRgba[p];
          const gB = rightRgba[p + 1];
          const bB = rightRgba[p + 2];
          const lA = ((rA + gA + bA) / 3 - leftStats.meanLum) / leftStats.stdLum;
          const lB = ((rB + gB + bB) / 3 - rightStats.meanLum) / rightStats.stdLum;

          if (lA < lum1Min) lum1Min = lA;
          if (lA > lum1Max) lum1Max = lA;
          if (lB < lum2Min) lum2Min = lB;
          if (lB > lum2Max) lum2Max = lB;

          if (dx > 0) {
            const pPrev = (py * width + (px - 1)) * 4;
            const lAPrev = ((leftRgba[pPrev] + leftRgba[pPrev + 1] + leftRgba[pPrev + 2]) / 3 - leftStats.meanLum) / leftStats.stdLum;
            const lBPrev = ((rightRgba[pPrev] + rightRgba[pPrev + 1] + rightRgba[pPrev + 2]) / 3 - rightStats.meanLum) / rightStats.stdLum;
            edge1Sum += Math.abs(lA - lAPrev);
            edge2Sum += Math.abs(lB - lBPrev);
          }

          r1Sum += rA;
          g1Sum += gA;
          b1Sum += bA;
          r2Sum += rB;
          g2Sum += gB;
          b2Sum += bB;
          count++;
        }
      }

      if (count === 0) continue;
      const r1 = r1Sum / count;
      const g1 = g1Sum / count;
      const b1 = b1Sum / count;
      const r2 = r2Sum / count;
      const g2 = g2Sum / count;
      const b2 = b2Sum / count;

      const lum1 = (r1 + g1 + b1) / 3;
      const lum2 = (r2 + g2 + b2) / 3;
      const zLum1 = (lum1 - leftStats.meanLum) / leftStats.stdLum;
      const zLum2 = (lum2 - rightStats.meanLum) / rightStats.stdLum;

      const tex1 = lum1Max - lum1Min;
      const tex2 = lum2Max - lum2Min;
      const edge1 = edge1Sum / count;
      const edge2 = edge2Sum / count;
      const sat1 = Math.max(r1, g1, b1) - Math.min(r1, g1, b1);
      const sat2 = Math.max(r2, g2, b2) - Math.min(r2, g2, b2);

      brightnessLatest[idx] = lum2;
      const spectralDelta = Math.abs(zLum2 - zLum1) * 28 + 0.5 * Math.abs(sat2 - sat1) + Math.abs(edge2 - edge1) * 20;
      diffEnergy[idx] = isPillMask ? 0 : spectralDelta;

      // Classify baseline cell using radiometrically normalized luminance + edge texture + greenness
      const exg1 = 2 * g1 - r1 - b1;
      const isDarkWater1 = lum1 < 58 && tex1 < 0.75 && sat1 < 35;
      let c1 = 0; // open field / barren / water
      if (!isDarkWater1 && g1 > r1 + 1 && g1 > b1 + 6 && exg1 > 8 && tex1 < 2.3) {
        c1 = 2; // active vegetation / canopy / green crop
      } else if (
        !isDarkWater1 &&
        ((edge1 > 0.34 && zLum1 > -0.35 && sat1 < 44) ||
          (zLum1 > 0.65 && sat1 < 32 && tex1 > 0.45) ||
          (Math.min(r1, g1, b1) > 165 && sat1 < 26))
      ) {
        c1 = 1; // built-up / roofs / urban road network
      }

      // Classify latest cell with identical normalized criteria
      const exg2 = 2 * g2 - r2 - b2;
      const isDarkWater2 = lum2 < 58 && tex2 < 0.75 && sat2 < 35;
      let c2 = 0;
      if (!isDarkWater2 && g2 > r2 + 1 && g2 > b2 + 6 && exg2 > 8 && tex2 < 2.3) {
        c2 = 2;
      } else if (
        !isDarkWater2 &&
        ((edge2 > 0.34 && zLum2 > -0.35 && sat2 < 44) ||
          (zLum2 > 0.65 && sat2 < 32 && tex2 > 0.45) ||
          (Math.min(r2, g2, b2) > 165 && sat2 < 26))
      ) {
        c2 = 1;
      }

      // Safeguard against sensor-exposure urban drops in multi-epoch urban imagery when edge structure persists
      if (c1 === 1 && c2 === 0 && edge2 > 0.28 && !isDarkWater2 && !corridorPrior) {
        c2 = 1;
      }

      stateBaseline[idx] = c1;
      stateLatest[idx] = c2;

      if (!isPillMask) {
        validCount++;
        if (c1 === 1) builtBase++;
        else if (c1 === 2) vegBase++;

        if (c2 === 1) builtLatest++;
        else if (c2 === 2) vegLatest++;

        if (c1 !== c2 || spectralDelta > 40) {
          observedChanged++;
        }
      }
    }
  }

  const denom = Math.max(1, validCount);
  const gridCodes = new Uint8Array(totalCells);

  // Mark observed baseline -> latest transitions
  for (let i = 0; i < totalCells; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const isPillMask = maskCornerPill && r / rows < 0.14 && c / cols < 0.25;
    if (isPillMask) {
      gridCodes[i] = 0;
      continue;
    }

    if (stateBaseline[i] !== 1 && stateLatest[i] === 1) {
      gridCodes[i] = 1; // New built-up observed
    } else if (stateBaseline[i] === 2 && stateLatest[i] !== 2) {
      gridCodes[i] = 3; // Green/crop loss
    } else if (stateBaseline[i] !== 2 && stateLatest[i] === 2) {
      gridCodes[i] = 4; // Vegetation growth
    }
  }

  // Extrapolate latestYr -> targetYear using suitability-ranked CA-Markov wavefront expansion
  const spanYears = Math.max(4, latestYr - baselineYr);
  const yearsAhead = Math.max(1, safeTarget - latestYr);
  const observedNetGrowthPct = Math.max(0.05, Math.abs(builtLatest - builtBase) / denom);
  const targetNewShare = clamp(observedNetGrowthPct * (yearsAhead / spanYears) * 1.15, 0.03, 0.18);
  const targetBudget = Math.max(1, Math.round(validCount * targetNewShare));

  const futureState = new Uint8Array(stateLatest);
  const candidates: { idx: number; score: number }[] = [];

  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      if (maskCornerPill && r / rows < 0.14 && c / cols < 0.25) continue;
      const idx = r * cols + c;
      if (futureState[idx] === 1) continue;

      let builtNeighbors = 0;
      let recentExpansionNeighbors = 0;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          if (dr === 0 && dc === 0) continue;
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
          const nIdx = nr * cols + nc;
          const weight = Math.abs(dr) <= 1 && Math.abs(dc) <= 1 ? 1.0 : 0.45;
          if (futureState[nIdx] === 1) builtNeighbors += weight;
          if (gridCodes[nIdx] === 1) recentExpansionNeighbors += weight;
        }
      }

      if (builtNeighbors < 0.8 && recentExpansionNeighbors < 0.4 && diffEnergy[idx] < 24) continue;

      const corridorBoost = corridorPrior
        ? (r / rows < 0.48 && c / cols > 0.56 ? 1.4 : 0) +
          (r / rows > 0.28 && r / rows < 0.65 && c / cols < 0.36 ? 0.9 : 0) +
          (r / rows > 0.58 && c / cols > 0.25 && c / cols < 0.78 ? 0.7 : 0)
        : clamp(diffEnergy[idx] / 60, 0, 1.1);

      const soilPrefer = futureState[idx] === 0 ? 0.65 : 0.15;
      const score = builtNeighbors * 0.55 + recentExpansionNeighbors * 1.15 + corridorBoost + soilPrefer;
      candidates.push({ idx, score });
    }
  }

  if (candidates.length === 0) {
    for (let r = 1; r < rows - 1; r++) {
      for (let c = 1; c < cols - 1; c++) {
        const idx = r * cols + c;
        if (futureState[idx] === 0) {
          candidates.push({ idx, score: diffEnergy[idx] + brightnessLatest[idx] * 0.01 });
        }
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const chosen = candidates.slice(0, targetBudget);
  for (const item of chosen) {
    futureState[item.idx] = 1;
    gridCodes[item.idx] = 2;
  }

  let builtFuture = 0;
  let vegFuture = 0;
  let projAdded = 0;
  const quadStats = [
    { label: 'North-West Sector', obs: 0, proj: 0, count: 0 },
    { label: 'North-East Sector', obs: 0, proj: 0, count: 0 },
    { label: 'South-West Sector', obs: 0, proj: 0, count: 0 },
    { label: 'South-East Sector', obs: 0, proj: 0, count: 0 },
  ];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (maskCornerPill && r / rows < 0.14 && c / cols < 0.25) continue;
      const idx = r * cols + c;
      if (futureState[idx] === 1) builtFuture++;
      else if (futureState[idx] === 2) vegFuture++;

      if (gridCodes[idx] === 2) projAdded++;

      const qIdx = (r < rows / 2 ? 0 : 2) + (c < cols / 2 ? 0 : 1);
      quadStats[qIdx].count++;
      if (gridCodes[idx] === 1 || gridCodes[idx] === 3) quadStats[qIdx].obs++;
      if (gridCodes[idx] === 2) quadStats[qIdx].proj++;
    }
  }

  const builtUp2011Pct = round1((builtBase / denom) * 100);
  const vegetation2011Pct = round1((vegBase / denom) * 100);
  const agricultureOpen2011Pct = round1(Math.max(0, 100 - builtUp2011Pct - vegetation2011Pct));

  const builtUp2022Pct = round1((builtLatest / denom) * 100);
  const vegetation2022Pct = round1((vegLatest / denom) * 100);
  const agricultureOpen2022Pct = round1(Math.max(0, 100 - builtUp2022Pct - vegetation2022Pct));

  const builtUpFuturePct = round1((builtFuture / denom) * 100);
  const vegetationFuturePct = round1((vegFuture / denom) * 100);
  const agricultureOpenFuturePct = round1(Math.max(0, 100 - builtUpFuturePct - vegetationFuturePct));

  return {
    targetYear: safeTarget,
    baselineYearLabel: String(baselineYr),
    latestYearLabel: String(latestYr),
    builtUp2011Pct,
    builtUp2022Pct,
    builtUpFuturePct,
    agricultureOpen2011Pct,
    agricultureOpen2022Pct,
    agricultureOpenFuturePct,
    vegetation2011Pct,
    vegetation2022Pct,
    vegetationFuturePct,
    observedChangePct: round1((observedChanged / denom) * 100),
    projectedAdditionalChangePct: round1((projAdded / denom) * 100),
    quadrantExpansion: quadStats.map((q) => ({
      label: q.label,
      observedPct: round1((q.obs / Math.max(1, q.count)) * 100),
      projectedPct: round1((q.proj / Math.max(1, q.count)) * 100),
    })),
    gridCols: cols,
    gridRows: rows,
    gridCodes,
  };
}
