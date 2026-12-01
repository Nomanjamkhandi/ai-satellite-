import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Columns2,
  Layers,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  SplitSquareHorizontal,
} from 'lucide-react';
import {
  analyzeReferenceHalves,
  type ReferenceImageAIReport,
  type ReferenceImageMetrics,
} from '../lib/referenceImagePrediction.ts';
import type { AOISelection } from '../lib/types.ts';

interface LocationImageryPredictionPanelProps {
  aoi: AOISelection;
  baselineYear?: number;
  defaultTargetYear?: number;
}

interface WaybackPairMetadata {
  baselineReleaseId: string;
  baselineDate: string;
  baselineYearLabel: string;
  latestReleaseId: string;
  latestDate: string;
  latestYearLabel: string;
  z: number;
  originX: number;
  originY: number;
  gridCols: number;
  gridRows: number;
  cropFrac: { x: number; y: number; w: number; h: number };
  attribution: string;
}

const TARGET_YEARS = Array.from({ length: 15 }, (_, i) => 2026 + i);

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load tile: ${src}`));
    img.src = src;
  });
}

async function stitchWaybackMosaic(
  meta: WaybackPairMetadata,
  releaseId: string,
  outSize = 576
): Promise<HTMLCanvasElement> {
  const tileSize = 256;
  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = meta.gridCols * tileSize;
  fullCanvas.height = meta.gridRows * tileSize;
  const fCtx = fullCanvas.getContext('2d');
  if (!fCtx) throw new Error('Canvas 2D context unavailable.');

  const jobs: Promise<void>[] = [];
  for (let rowOffset = 0; rowOffset < meta.gridRows; rowOffset++) {
    for (let colOffset = 0; colOffset < meta.gridCols; colOffset++) {
      const tx = meta.originX + colOffset;
      const ty = meta.originY + rowOffset;
      const url = `/api/satellite/wayback-tile/${releaseId}/${meta.z}/${ty}/${tx}`;
      jobs.push(
        loadImage(url).then((tileImg) => {
          fCtx.drawImage(tileImg, colOffset * tileSize, rowOffset * tileSize, tileSize, tileSize);
        })
      );
    }
  }
  await Promise.all(jobs);

  // Crop cleanly around the AOI bounds (preserving square aspect centered on AOI)
  const { x, y, w, h } = meta.cropFrac;
  const sideFrac = Math.max(w, h, 0.42);
  const cx = x + w / 2;
  const cy = y + h / 2;
  const sxFrac = Math.max(0, Math.min(1 - sideFrac, cx - sideFrac / 2));
  const syFrac = Math.max(0, Math.min(1 - sideFrac, cy - sideFrac / 2));

  const sx = Math.round(sxFrac * fullCanvas.width);
  const sy = Math.round(syFrac * fullCanvas.height);
  const sSide = Math.max(128, Math.round(sideFrac * fullCanvas.width));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outSize;
  outCanvas.height = outSize;
  const oCtx = outCanvas.getContext('2d');
  if (!oCtx) throw new Error('Canvas 2D context unavailable.');
  oCtx.drawImage(fullCanvas, sx, sy, sSide, sSide, 0, 0, outSize, outSize);
  return outCanvas;
}

export const LocationImageryPredictionPanel: React.FC<LocationImageryPredictionPanelProps> = ({
  aoi,
  baselineYear = 2016,
  defaultTargetYear = 2032,
}) => {
  const [targetYear, setTargetYear] = useState<number>(defaultTargetYear);
  const [viewLayout, setViewLayout] = useState<'trio' | 'split'>('trio');
  const [futureOverlayMode, setFutureOverlayMode] = useState<'projected' | 'changemap'>('projected');
  const [splitCompareMode, setSplitCompareMode] = useState<'base_vs_latest' | 'latest_vs_future' | 'base_vs_future'>('base_vs_future');
  const [splitPct, setSplitPct] = useState<number>(50);

  const [waybackMeta, setWaybackMeta] = useState<WaybackPairMetadata | null>(null);
  const [loadingImagery, setLoadingImagery] = useState<boolean>(true);
  const [imgError, setImgError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<ReferenceImageMetrics | null>(null);

  const [urlBaseline, setUrlBaseline] = useState<string>('');
  const [urlLatest, setUrlLatest] = useState<string>('');
  const [urlFuture, setUrlFuture] = useState<string>('');
  const [urlChangeMap, setUrlChangeMap] = useState<string>('');
  const [compositePairBase64, setCompositePairBase64] = useState<string>('');

  const [aiReport, setAiReport] = useState<ReferenceImageAIReport | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiNonce, setAiNonce] = useState(0);

  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [canvasesReadyKey, setCanvasesReadyKey] = useState<string>('');

  useEffect(() => {
    setTargetYear(defaultTargetYear);
  }, [defaultTargetYear]);

  // 1. Fetch real Wayback historical + latest satellite tiles for the exact selected AOI
  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function loadLocationSatellitePair() {
      setLoadingImagery(true);
      setImgError(null);
      setAiReport(null);
      setMetrics(null);
      setUrlBaseline('');
      setUrlLatest('');
      setUrlFuture('');
      setUrlChangeMap('');

      try {
        const params = new URLSearchParams({
          lat: String(aoi.center.lat),
          lng: String(aoi.center.lng),
          north: String(aoi.bounds.north),
          south: String(aoi.bounds.south),
          east: String(aoi.bounds.east),
          west: String(aoi.bounds.west),
          baselineYear: String(baselineYear),
        });
        const metaRes = await fetch(`/api/satellite/wayback-pair?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!metaRes.ok) {
          throw new Error('Could not resolve historical satellite archive for this location.');
        }
        const meta = (await metaRes.json()) as WaybackPairMetadata;
        if (!active) return;

        const [baseCanvas, latestCanvas] = await Promise.all([
          stitchWaybackMosaic(meta, meta.baselineReleaseId, 576),
          stitchWaybackMosaic(meta, meta.latestReleaseId, 576),
        ]);
        if (!active) return;

        baseCanvasRef.current = baseCanvas;
        latestCanvasRef.current = latestCanvas;

        setWaybackMeta(meta);
        setUrlBaseline(baseCanvas.toDataURL('image/jpeg', 0.92));
        setUrlLatest(latestCanvas.toDataURL('image/jpeg', 0.92));

        // Build compact side-by-side JPEG for multimodal Gemini Vision
        const pairCanvas = document.createElement('canvas');
        pairCanvas.width = 640;
        pairCanvas.height = 320;
        const pCtx = pairCanvas.getContext('2d');
        if (pCtx) {
          pCtx.drawImage(baseCanvas, 0, 0, 320, 320);
          pCtx.drawImage(latestCanvas, 320, 0, 320, 320);
          setCompositePairBase64(pairCanvas.toDataURL('image/jpeg', 0.85));
        }

        setCanvasesReadyKey(`${aoi.center.lat.toFixed(4)}_${aoi.center.lng.toFixed(4)}_${meta.baselineReleaseId}_${meta.latestReleaseId}`);
      } catch (err) {
        if (active && !(err instanceof DOMException && err.name === 'AbortError')) {
          setImgError(
            err instanceof Error ? err.message : 'Unable to fetch multi-epoch satellite tiles for this location.'
          );
        }
      } finally {
        if (active) setLoadingImagery(false);
      }
    }

    void loadLocationSatellitePair();
    return () => {
      active = false;
      controller.abort();
    };
  }, [aoi.center.lat, aoi.center.lng, aoi.bounds.north, aoi.bounds.south, aoi.bounds.east, aoi.bounds.west, baselineYear]);

  // 2. Analyze pixels & synthesize Future Predicted + Change Map canvases when targetYear or imagery updates
  useEffect(() => {
    const baseCanvas = baseCanvasRef.current;
    const latestCanvas = latestCanvasRef.current;
    if (!baseCanvas || !latestCanvas || !waybackMeta || !canvasesReadyKey) return;

    const aSize = 288;
    const bufA = document.createElement('canvas');
    bufA.width = aSize;
    bufA.height = aSize;
    const ctxA = bufA.getContext('2d');

    const bufB = document.createElement('canvas');
    bufB.width = aSize;
    bufB.height = aSize;
    const ctxB = bufB.getContext('2d');
    if (!ctxA || !ctxB) return;

    ctxA.drawImage(baseCanvas, 0, 0, aSize, aSize);
    ctxB.drawImage(latestCanvas, 0, 0, aSize, aSize);

    const leftData = ctxA.getImageData(0, 0, aSize, aSize).data;
    const rightData = ctxB.getImageData(0, 0, aSize, aSize).data;

    const baseYrNum = Number(waybackMeta.baselineYearLabel) || baselineYear;
    const latestYrNum = Number(waybackMeta.latestYearLabel) || 2025;

    const computed = analyzeReferenceHalves(leftData, rightData, aSize, aSize, targetYear, {
      blockSize: 4,
      maskCornerPill: false,
      baselineYear: baseYrNum,
      latestYear: latestYrNum,
      corridorPrior: false,
    });
    setMetrics(computed);

    const dW = latestCanvas.width;
    const dH = latestCanvas.height;

    // Synthesize Future Target Year Projection directly over latest real satellite imagery of this city
    const cFuture = document.createElement('canvas');
    cFuture.width = dW;
    cFuture.height = dH;
    const ctxF = cFuture.getContext('2d');
    if (ctxF) {
      ctxF.drawImage(latestCanvas, 0, 0, dW, dH);
      const cellW = dW / computed.gridCols;
      const cellH = dH / computed.gridRows;

      // Subtle urban infill tint & cluster perimeter contours (keeps roads/terrain readable)
      for (let r = 0; r < computed.gridRows; r++) {
        for (let c = 0; c < computed.gridCols; c++) {
          const code = computed.gridCodes[r * computed.gridCols + c];
          const x = c * cellW;
          const y = r * cellH;
          if (code === 2) {
            ctxF.fillStyle = 'rgba(203, 213, 225, 0.48)';
            ctxF.fillRect(x, y, cellW, cellH);

            ctxF.strokeStyle = 'rgba(34, 211, 238, 0.72)';
            ctxF.lineWidth = 1;
            const topOut = r === 0 || computed.gridCodes[(r - 1) * computed.gridCols + c] !== 2;
            const botOut = r === computed.gridRows - 1 || computed.gridCodes[(r + 1) * computed.gridCols + c] !== 2;
            const leftOut = c === 0 || computed.gridCodes[r * computed.gridCols + (c - 1)] !== 2;
            const rightOut = c === computed.gridCols - 1 || computed.gridCodes[r * computed.gridCols + (c + 1)] !== 2;
            if (topOut || botOut || leftOut || rightOut) {
              ctxF.beginPath();
              if (topOut) { ctxF.moveTo(x, y); ctxF.lineTo(x + cellW, y); }
              if (botOut) { ctxF.moveTo(x, y + cellH); ctxF.lineTo(x + cellW, y + cellH); }
              if (leftOut) { ctxF.moveTo(x, y); ctxF.lineTo(x, y + cellH); }
              if (rightOut) { ctxF.moveTo(x + cellW, y); ctxF.lineTo(x + cellW, y + cellH); }
              ctxF.stroke();
            }
          } else if (code === 1) {
            ctxF.fillStyle = 'rgba(236, 72, 153, 0.1)';
            ctxF.fillRect(x, y, cellW, cellH);
          }
        }
      }
      setUrlFuture(cFuture.toDataURL('image/jpeg', 0.92));
    }

    // Synthesize Change Map over the city's latest satellite imagery
    const cChange = document.createElement('canvas');
    cChange.width = dW;
    cChange.height = dH;
    const ctxC = cChange.getContext('2d');
    if (ctxC) {
      ctxC.drawImage(latestCanvas, 0, 0, dW, dH);
      ctxC.fillStyle = 'rgba(6, 11, 22, 0.42)';
      ctxC.fillRect(0, 0, dW, dH);

      const cellW = dW / computed.gridCols;
      const cellH = dH / computed.gridRows;
      for (let r = 0; r < computed.gridRows; r++) {
        for (let c = 0; c < computed.gridCols; c++) {
          const code = computed.gridCodes[r * computed.gridCols + c];
          if (code === 0) continue;
          const x = c * cellW;
          const y = r * cellH;
          if (code === 1) ctxC.fillStyle = 'rgba(239, 68, 68, 0.72)';
          else if (code === 2) ctxC.fillStyle = 'rgba(56, 189, 248, 0.78)';
          else if (code === 3) ctxC.fillStyle = 'rgba(245, 158, 11, 0.65)';
          else if (code === 4) ctxC.fillStyle = 'rgba(16, 185, 129, 0.65)';
          ctxC.fillRect(x, y, cellW, cellH);
        }
      }
      setUrlChangeMap(cChange.toDataURL('image/jpeg', 0.92));
    }
  }, [canvasesReadyKey, waybackMeta, targetYear, baselineYear]);

  // 3. Call Gemini multimodal vision forecast on the real selected location's imagery
  useEffect(() => {
    if (!metrics || !compositePairBase64 || !waybackMeta) return;
    let active = true;
    const controller = new AbortController();

    async function fetchGeminiVision() {
      setAiLoading(true);
      try {
        const res = await fetch('/api/predict/imagery-forecast', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            aoiName: aoi.name,
            center: aoi.center,
            baselineYear: Number(waybackMeta?.baselineYearLabel) || baselineYear,
            latestYear: Number(waybackMeta?.latestYearLabel) || 2025,
            targetYear: metrics?.targetYear ?? targetYear,
            comparisonImageBase64: compositePairBase64,
            metrics: {
              builtUp2011Pct: metrics?.builtUp2011Pct,
              builtUp2022Pct: metrics?.builtUp2022Pct,
              builtUpFuturePct: metrics?.builtUpFuturePct,
              agricultureOpen2011Pct: metrics?.agricultureOpen2011Pct,
              agricultureOpen2022Pct: metrics?.agricultureOpen2022Pct,
              agricultureOpenFuturePct: metrics?.agricultureOpenFuturePct,
              vegetation2011Pct: metrics?.vegetation2011Pct,
              vegetation2022Pct: metrics?.vegetation2022Pct,
              vegetationFuturePct: metrics?.vegetationFuturePct,
              observedChangePct: metrics?.observedChangePct,
            },
          }),
        });
        if (!res.ok) throw new Error('Multimodal imagery prediction request failed.');
        const data = (await res.json()) as ReferenceImageAIReport;
        if (active) setAiReport(data);
      } catch (err) {
        if (active && !(err instanceof DOMException && err.name === 'AbortError')) {
          setAiReport({
            status: 'error',
            errorMessage: err instanceof Error ? err.message : 'Unable to reach Gemini Vision endpoint.',
            targetYear,
            observed2011To2022Summary: '',
            predictedFutureSummary: '',
            keyDrivers: [],
            hotspotZones: [],
            recommendations: [],
          });
        }
      } finally {
        if (active) setAiLoading(false);
      }
    }

    void fetchGeminiVision();
    return () => {
      active = false;
      controller.abort();
    };
  }, [metrics, compositePairBase64, waybackMeta, aoi.name, aoi.center, baselineYear, targetYear, aiNonce]);

  const baseLabel = waybackMeta?.baselineYearLabel ?? String(baselineYear);
  const latestLabel = waybackMeta?.latestYearLabel ?? 'Latest';

  const splitPair = useMemo(() => {
    const futureImg = futureOverlayMode === 'changemap' ? urlChangeMap : urlFuture;
    if (splitCompareMode === 'base_vs_latest') {
      return {
        leftImg: urlBaseline,
        rightImg: urlLatest,
        leftYear: baseLabel,
        rightYear: latestLabel,
        leftBorder: 'border-teal-500',
        rightBorder: 'border-purple-600',
      };
    }
    if (splitCompareMode === 'latest_vs_future') {
      return {
        leftImg: urlLatest,
        rightImg: futureImg,
        leftYear: latestLabel,
        rightYear: `${targetYear} Predicted`,
        leftBorder: 'border-purple-600',
        rightBorder: 'border-cyan-500',
      };
    }
    return {
      leftImg: urlBaseline,
      rightImg: futureImg,
      leftYear: baseLabel,
      rightYear: `${targetYear} Predicted`,
      leftBorder: 'border-teal-500',
      rightBorder: 'border-cyan-500',
    };
  }, [splitCompareMode, futureOverlayMode, urlBaseline, urlLatest, urlFuture, urlChangeMap, baseLabel, latestLabel, targetYear]);

  const topQuadrant = useMemo(() => {
    if (!metrics || metrics.quadrantExpansion.length === 0) return null;
    return [...metrics.quadrantExpansion].sort((a, b) => (b.observedPct + b.projectedPct) - (a.observedPct + a.projectedPct))[0];
  }, [metrics]);

  return (
    <section
      aria-label="Location-specific multi-epoch satellite imagery prediction"
      data-testid="location-imagery-prediction-section"
      className="mt-8 rounded-2xl border border-slate-800 bg-[#0B1324] p-5 sm:p-6"
    >
      {/* Header + Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-mono text-cyan-400 mb-1">
            <Sparkles className="w-3.5 h-3.5" />
            <span>
              MULTI-EPOCH REAL SATELLITE COMPARISON ({baseLabel} → {latestLabel} → {targetYear})
            </span>
          </div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-slate-100">
            {aoi.name} · Real Satellite Imagery &amp; {targetYear} Forecast
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Historical vs. latest orbital captures for <span className="text-slate-200 font-medium">{aoi.name}</span> ({aoi.center.lat.toFixed(4)}, {aoi.center.lng.toFixed(4)}), paired with pixel-driven CA-Markov future infill and change detection.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Predict Year Selector */}
          <div className="flex items-center gap-2 rounded-lg border border-slate-700 bg-[#060B16] px-3 py-1.5">
            <label htmlFor="loc-img-target-year" className="text-xs font-mono text-slate-400">
              Predict Year
            </label>
            <select
              id="loc-img-target-year"
              value={targetYear}
              onChange={(e) => setTargetYear(Number(e.target.value))}
              className="bg-transparent text-xs font-mono font-bold text-cyan-300 focus:outline-none cursor-pointer"
            >
              {TARGET_YEARS.map((y) => (
                <option key={y} value={y} className="bg-[#0B1324] text-slate-100">
                  {y}
                </option>
              ))}
            </select>
          </div>

          {/* Layout Toggle */}
          <div className="flex items-center gap-1 rounded-lg border border-slate-700 bg-[#060B16] p-1">
            <button
              type="button"
              onClick={() => setViewLayout('trio')}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors ${
                viewLayout === 'trio'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>Side-by-Side</span>
            </button>
            <button
              type="button"
              onClick={() => setViewLayout('split')}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors ${
                viewLayout === 'split'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <SplitSquareHorizontal className="w-3.5 h-3.5" />
              <span>Split Slider</span>
            </button>
          </div>

          {/* Future Visual Mode Toggle */}
          <div className="flex items-center gap-1 rounded-lg border border-slate-700 bg-[#060B16] p-1">
            <button
              type="button"
              onClick={() => setFutureOverlayMode('projected')}
              className={`rounded px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors ${
                futureOverlayMode === 'projected'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              Future Imagery
            </button>
            <button
              type="button"
              onClick={() => setFutureOverlayMode('changemap')}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors ${
                futureOverlayMode === 'changemap'
                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Layers className="w-3 h-3" />
              <span>Change Map</span>
            </button>
          </div>
        </div>
      </div>

      {imgError && (
        <div className="mt-4 rounded-lg border border-amber-500/40 bg-amber-950/30 p-3 text-xs text-amber-200">
          {imgError}
        </div>
      )}

      {/* Visual Comparison Stage */}
      {viewLayout === 'trio' ? (
        <div className="mt-5 grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Baseline Historical Card */}
          <div className="relative overflow-hidden rounded-xl border border-slate-700 bg-[#060B16]">
            <div className="aspect-[1/1] w-full relative">
              {urlBaseline ? (
                <img
                  src={urlBaseline}
                  alt={`${aoi.name} ${baseLabel} Historical Satellite`}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin text-teal-400" />
                  <span>{loadingImagery ? `Fetching ${aoi.name} ${baselineYear} imagery...` : 'Unavailable'}</span>
                </div>
              )}
              <div className="absolute left-3 top-3 rounded-xl border-[3px] border-teal-500 bg-white px-4 py-1 text-sm font-bold text-slate-900 shadow-md">
                {baseLabel}
              </div>
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#060B16]/90 via-[#060B16]/45 to-transparent px-3.5 py-2.5">
                <div className="text-[11px] font-mono text-teal-300">
                  Historical Satellite · {waybackMeta?.baselineDate ?? baseLabel}
                </div>
                <div className="text-xs text-slate-200">
                  Built-up {metrics ? `${metrics.builtUp2011Pct}%` : '—'} · Open/Agri {metrics ? `${metrics.agricultureOpen2011Pct}%` : '—'}
                </div>
              </div>
            </div>
          </div>

          {/* Latest Observed Card */}
          <div className="relative overflow-hidden rounded-xl border border-slate-700 bg-[#060B16]">
            <div className="aspect-[1/1] w-full relative">
              {urlLatest ? (
                <img
                  src={urlLatest}
                  alt={`${aoi.name} ${latestLabel} Observed Satellite`}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin text-purple-400" />
                  <span>{loadingImagery ? `Fetching ${aoi.name} latest imagery...` : 'Unavailable'}</span>
                </div>
              )}
              <div className="absolute left-3 top-3 rounded-xl border-[3px] border-purple-700 bg-white px-4 py-1 text-sm font-bold text-slate-900 shadow-md">
                {latestLabel}
              </div>
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#060B16]/90 via-[#060B16]/45 to-transparent px-3.5 py-2.5">
                <div className="text-[11px] font-mono text-purple-300">
                  Latest Capture · {waybackMeta?.latestDate ?? latestLabel} ({metrics ? `${metrics.observedChangePct}%` : '—'} changed)
                </div>
                <div className="text-xs text-slate-200">
                  Built-up {metrics ? `${metrics.builtUp2022Pct}%` : '—'} · Open/Agri {metrics ? `${metrics.agricultureOpen2022Pct}%` : '—'}
                </div>
              </div>
            </div>
          </div>

          {/* Predicted Target Year Card */}
          <div className="relative overflow-hidden rounded-xl border border-cyan-500/40 bg-[#060B16]">
            <div className="aspect-[1/1] w-full relative">
              {futureOverlayMode === 'changemap' && urlChangeMap ? (
                <img
                  src={urlChangeMap}
                  alt={`${aoi.name} ${targetYear} Change Map`}
                  className="h-full w-full object-cover"
                />
              ) : urlFuture ? (
                <img
                  src={urlFuture}
                  alt={`${aoi.name} ${targetYear} AI Predicted Land Transformation`}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin text-cyan-400" />
                  <span>Projecting {targetYear} transformation...</span>
                </div>
              )}
              <div className="absolute left-3 top-3 rounded-xl border-[3px] border-cyan-500 bg-white px-4 py-1 text-sm font-bold text-slate-900 shadow-md">
                {targetYear} Predicted
              </div>
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#060B16]/95 via-[#060B16]/60 to-transparent px-3.5 py-2.5">
                <div className="text-[11px] font-mono text-cyan-300">
                  {futureOverlayMode === 'changemap'
                    ? `Red: ${baseLabel}→${latestLabel} Built · Cyan: Future Growth`
                    : `CA-Markov Forecast (+${metrics ? `${metrics.projectedAdditionalChangePct}%` : '—'} expansion)`}
                </div>
                <div className="text-xs text-slate-200">
                  Built-up {metrics ? `${metrics.builtUpFuturePct}%` : '—'} · Open/Agri {metrics ? `${metrics.agricultureOpenFuturePct}%` : '—'}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* Interactive Split Wipe Slider */
        <div className="mt-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'base_vs_latest', label: `${baseLabel} ↔ ${latestLabel} (Observed)` },
                  { id: 'latest_vs_future', label: `${latestLabel} ↔ ${targetYear} Predicted` },
                  { id: 'base_vs_future', label: `${baseLabel} ↔ ${targetYear} Predicted` },
                ] as const
              ).map((pair) => (
                <button
                  key={pair.id}
                  type="button"
                  onClick={() => setSplitCompareMode(pair.id)}
                  className={`rounded-md px-3 py-1 text-xs font-medium cursor-pointer transition-colors ${
                    splitCompareMode === pair.id
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                      : 'text-slate-400 hover:bg-slate-800 border border-slate-800'
                  }`}
                >
                  {pair.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-300">
              <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400" />
              <label htmlFor="loc-split-slider">Wipe Position</label>
              <input
                id="loc-split-slider"
                type="range"
                min={5}
                max={95}
                value={splitPct}
                onChange={(e) => setSplitPct(Number(e.target.value))}
                className="w-32 accent-cyan-400 cursor-pointer"
              />
              <span className="font-mono text-cyan-300 w-9 text-right">{splitPct}%</span>
            </div>
          </div>

          <div className="relative mx-auto max-w-[680px] aspect-[1/1] overflow-hidden rounded-xl border border-slate-700 bg-[#060B16] select-none">
            {splitPair.rightImg && (
              <img
                src={splitPair.rightImg}
                alt={splitPair.rightYear}
                className="absolute inset-0 h-full w-full object-cover"
              />
            )}
            {splitPair.leftImg && (
              <img
                src={splitPair.leftImg}
                alt={splitPair.leftYear}
                className="absolute inset-0 h-full w-full object-cover"
                style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
              />
            )}

            <div
              className="pointer-events-none absolute inset-y-0 w-0.5 bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.8)]"
              style={{ left: `${splitPct}%` }}
            >
              <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-cyan-300 bg-[#060B16] px-2 py-1 text-[10px] font-mono font-bold text-cyan-300 shadow">
                ↔
              </div>
            </div>

            <div className={`absolute left-3 top-3 rounded-xl border-[3px] ${splitPair.leftBorder} bg-white px-4 py-1 text-sm font-bold text-slate-900 shadow-md`}>
              {splitPair.leftYear}
            </div>
            <div className={`absolute right-3 top-3 rounded-xl border-[3px] ${splitPair.rightBorder} bg-white px-4 py-1 text-sm font-bold text-slate-900 shadow-md`}>
              {splitPair.rightYear}
            </div>
          </div>
        </div>
      )}

      {waybackMeta && (
        <div className="mt-2.5 text-[11px] font-mono text-slate-500 text-right">
          Imagery: {waybackMeta.attribution} ({waybackMeta.baselineDate} vs. {waybackMeta.latestDate})
        </div>
      )}

      {/* Quantitative Breakdown + AI Multimodal Satellite Forecast */}
      <div className="mt-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Measured Imagery Land-Cover Shifts */}
        <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#060B16]/70 p-4 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
            <h3 className="font-display text-sm font-semibold text-slate-100">
              Measured Satellite Pixel Shifts
            </h3>
            <span className="text-[11px] font-mono text-cyan-300">
              {baseLabel} → {latestLabel} → {targetYear}
            </span>
          </div>

          {metrics ? (
            <div className="space-y-3 text-xs">
              <div>
                <div className="flex justify-between text-slate-200 mb-1">
                  <span>Built-up / Impervious Surface</span>
                  <span className="font-mono text-cyan-300">
                    {metrics.builtUp2011Pct}% → {metrics.builtUp2022Pct}% → {metrics.builtUpFuturePct}%
                  </span>
                </div>
                <div className="h-2 rounded bg-slate-800 overflow-hidden flex">
                  <div className="bg-rose-500 h-full" style={{ width: `${metrics.builtUpFuturePct}%` }} />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-slate-200 mb-1">
                  <span>Open Fields / Arid / Water</span>
                  <span className="font-mono text-amber-300">
                    {metrics.agricultureOpen2011Pct}% → {metrics.agricultureOpen2022Pct}% → {metrics.agricultureOpenFuturePct}%
                  </span>
                </div>
                <div className="h-2 rounded bg-slate-800 overflow-hidden">
                  <div className="bg-amber-500 h-full" style={{ width: `${metrics.agricultureOpenFuturePct}%` }} />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-slate-200 mb-1">
                  <span>Active Green Vegetation</span>
                  <span className="font-mono text-emerald-300">
                    {metrics.vegetation2011Pct}% → {metrics.vegetation2022Pct}% → {metrics.vegetationFuturePct}%
                  </span>
                </div>
                <div className="h-2 rounded bg-slate-800 overflow-hidden">
                  <div className="bg-emerald-500 h-full" style={{ width: `${metrics.vegetationFuturePct}%` }} />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-800 grid grid-cols-2 gap-2">
                {metrics.quadrantExpansion.map((q) => (
                  <div key={q.label} className="rounded-lg border border-slate-800 bg-[#0B1324] px-2.5 py-2">
                    <div className="text-[11px] font-medium text-slate-200 truncate">{q.label}</div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                      Obs: <span className="text-rose-300">{q.observedPct}%</span> · Proj:{' '}
                      <span className="text-cyan-300">+{q.projectedPct}%</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="py-6 text-xs text-slate-400">
              Measuring multi-epoch satellite tile pixels for {aoi.name}...
            </div>
          )}
        </div>

        {/* AI Multimodal Satellite Imagery Forecast */}
        <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#060B16]/70 p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
            <h3 className="font-display text-sm font-semibold text-slate-100">
              AI Multimodal Satellite Imagery Forecast ({targetYear})
            </h3>
            {aiLoading ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-mono text-cyan-300">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Analyzing {aoi.name} imagery...
              </span>
            ) : aiReport?.status === 'ok' ? (
              <span className="text-[11px] font-mono text-emerald-400">
                ● {aiReport.modelName ?? 'Gemini Vision'} Active
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setAiNonce((n) => n + 1)}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-[#0B1324] px-2 py-0.5 text-[11px] font-mono text-cyan-300 hover:bg-slate-800 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Retry AI Vision</span>
              </button>
            )}
          </div>

          {/* Quantitative Satellite Forecast Summary (Always Available) */}
          {metrics && (
            <div className="rounded-lg border border-slate-800 bg-[#0B1324] p-3 text-xs space-y-1.5">
              <div className="font-mono text-[11px] text-teal-300">
                Quantitative Pixel-Change Forecast · {aoi.name}
              </div>
              <p className="text-slate-200 leading-relaxed">
                Between {baseLabel} and {latestLabel}, <span className="font-semibold text-cyan-300">{metrics.observedChangePct}%</span> of the {aoi.name} AOI experienced measurable spectral land-cover change, with built-up coverage shifting from {metrics.builtUp2011Pct}% to {metrics.builtUp2022Pct}% and projected to reach <span className="font-semibold text-cyan-300">{metrics.builtUpFuturePct}%</span> by {targetYear}.
                {topQuadrant ? ` Highest activity concentrates in the ${topQuadrant.label} (${topQuadrant.observedPct}% observed, +${topQuadrant.projectedPct}% projected).` : ''}
              </p>
            </div>
          )}

          {/* Gemini Vision Narrative (when available) or transparent notice */}
          {aiReport?.status === 'ok' ? (
            <div className="space-y-3 text-xs text-slate-300">
              <div>
                <div className="font-mono text-[11px] text-teal-300 mb-1">
                  Visual Interpretation ({baseLabel} → {latestLabel})
                </div>
                <p className="leading-relaxed text-slate-200">{aiReport.observed2011To2022Summary}</p>
              </div>
              <div>
                <div className="font-mono text-[11px] text-cyan-300 mb-1">
                  Predicted Horizon ({aiReport.targetYear})
                </div>
                <p className="leading-relaxed text-slate-200">{aiReport.predictedFutureSummary}</p>
              </div>
              {aiReport.keyDrivers.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                  <div>
                    <div className="font-mono text-[11px] text-slate-400 mb-1">Key Spatial Drivers</div>
                    <ul className="space-y-1 text-slate-300">
                      {aiReport.keyDrivers.slice(0, 3).map((d, i) => (
                        <li key={i}>• {d}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <div className="font-mono text-[11px] text-slate-400 mb-1">Planning Recommendations</div>
                    <ul className="space-y-1 text-emerald-200/90">
                      {aiReport.recommendations.slice(0, 3).map((rec, i) => (
                        <li key={i}>• {rec}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </div>
          ) : aiReport?.status === 'error' || aiReport?.status === 'unavailable' ? (
            <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-3 text-xs text-amber-200 flex items-start gap-2 overflow-hidden">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="font-semibold">Gemini Narrative Notice</div>
                <div className="mt-0.5 text-amber-300/90 break-words">{aiReport.errorMessage}</div>
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-400">
              {loadingImagery
                ? `Loading ${aoi.name} historical and latest satellite tiles...`
                : `Running Gemini Vision analysis on ${aoi.name} (${baseLabel} vs ${latestLabel}) imagery...`}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
