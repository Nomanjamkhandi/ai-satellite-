import React, { useCallback, useEffect, useState } from 'react';
import {
  Map as GoogleMap,
  MapCameraChangedEvent,
  MapCameraProps,
} from '@vis.gl/react-google-maps';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Columns2,
  Compass,
  Grid2x2,
  RotateCcw,
  SlidersHorizontal,
  SplitSquareHorizontal,
} from 'lucide-react';
import { CHANGE_CATEGORY_META, LAND_COVER_META } from '../lib/caMarkov.ts';
import { formatCoordinates } from '../lib/geodesic.ts';
import type { ChangeCode, LandCoverCode, PredictionCategoryId, PredictionResult } from '../lib/types.ts';
import { MapGeoOverlay } from './RasterOverlay.tsx';
import { LocationImageryPredictionPanel } from './LocationImageryPredictionPanel.tsx';

interface PredictionResultsPageProps {
  result: PredictionResult;
  onBackToConfig: () => void;
  onContinueToImpact: () => void;
}

const CATEGORY_LABELS: Record<PredictionCategoryId, string> = {
  deforestation_vegetation: 'Deforestation & Vegetation',
  flood_risk: 'Flood Susceptibility',
  water_body: 'Water Body Changes',
  land_transformation: 'Land Transformation',
  urban_expansion: 'Urban Expansion',
  agricultural_land: 'Agricultural Land',
};

function computeIdealZoom(areaKm2: number): number {
  if (areaKm2 < 8) return 14;
  if (areaKm2 < 35) return 13;
  if (areaKm2 < 120) return 12;
  if (areaKm2 < 450) return 11;
  return 10;
}

export const PredictionResultsPage: React.FC<PredictionResultsPageProps> = ({
  result,
  onBackToConfig,
  onContinueToImpact,
}) => {
  const initialCamera = useCallback(
    (): MapCameraProps => ({
      center: result.aoi.center,
      zoom: computeIdealZoom(result.aoi.areaKm2),
      heading: 0,
      tilt: 0,
    }),
    [result.aoi.center, result.aoi.areaKm2]
  );

  const [cameraState, setCameraState] = useState<MapCameraProps>(initialCamera);
  const [activeMap, setActiveMap] = useState<number>(0);
  const [overlayOpacity, setOverlayOpacity] = useState<number>(0.76);
  const [baseMapType, setBaseMapType] = useState<'hybrid' | 'satellite'>('hybrid');
  const [comparisonView, setComparisonView] = useState<'4panel' | 'sidebyside' | 'split'>('4panel');
  const [splitPercent, setSplitPercent] = useState<number>(50);
  const [cleanSatelliteMode, setCleanSatelliteMode] = useState<boolean>(false);

  useEffect(() => {
    setCameraState(initialCamera());
  }, [initialCamera]);

  const handleCameraChange = useCallback((ev: MapCameraChangedEvent) => {
    setCameraState({
      center: ev.detail.center,
      zoom: ev.detail.zoom,
      heading: ev.detail.heading,
      tilt: ev.detail.tilt,
    });
  }, []);

  const panels = [
    {
      id: 'panel-baseline',
      stepTag: 'Baseline Epoch',
      pillYear: String(result.baselineYear),
      pillClass: 'border-teal-500',
      title: `Historical Land Map (${result.baselineYear})`,
      subtitle: 'Archive reference classification',
      grid: result.baseline.grid,
      mode: 'landcover' as const,
    },
    {
      id: 'panel-current',
      stepTag: 'Latest Satellite',
      pillYear: result.latestObservationDate.slice(0, 4),
      pillClass: 'border-purple-700',
      title: `Current Land Map (${result.latestObservationDate})`,
      subtitle: 'Observed present land cover',
      grid: result.current.grid,
      mode: 'landcover' as const,
    },
    {
      id: 'panel-future',
      stepTag: `Predicted ${result.targetYear}`,
      pillYear: `${result.targetYear} Pred.`,
      pillClass: 'border-cyan-500',
      title: `${result.targetYear} Predicted Land Map`,
      subtitle: 'CA-Markov projected distribution',
      grid: result.future.grid,
      mode: 'landcover' as const,
    },
    {
      id: 'panel-diff',
      stepTag: 'Change Detection',
      pillYear: `${result.baselineYear}→${result.targetYear}`,
      pillClass: 'border-rose-500',
      title: `Transformation Map (${result.baselineYear} → ${result.targetYear})`,
      subtitle: 'Geographic transition & hotspot zones',
      grid: result.differenceGrid,
      mode: 'difference' as const,
    },
  ];

  const landCodes: LandCoverCode[] = [0, 1, 2, 3, 4];

  return (
    <main className="mx-auto max-w-[1440px] px-4 sm:px-6 py-7">
      {/* Header Result Summary */}
      <div className="border-b border-slate-800 pb-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <button
              type="button"
              onClick={onBackToConfig}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-400 hover:text-cyan-300 mb-2 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Modify Configuration</span>
            </button>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-100">
              AI Land Prediction &amp; Change Detection Results
            </h1>
          </div>

          <button
            type="button"
            onClick={onContinueToImpact}
            data-testid="view-impact-btn"
            className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-cyan-500 to-emerald-500 px-5 py-2.5 text-sm font-bold text-slate-950 hover:from-cyan-400 hover:to-emerald-400 transition-all cursor-pointer whitespace-nowrap"
          >
            <span>ENVIRONMENTAL IMPACT &amp; RECOMMENDATIONS</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* Key Metadata Row */}
        <div className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-4 rounded-xl border border-slate-800 bg-[#0B1324] p-4">
          <div>
            <div className="text-xs font-mono text-slate-400">Selected Location</div>
            <div className="mt-0.5 text-sm font-semibold text-slate-100">{result.aoi.name}</div>
            <div className="text-xs font-mono text-slate-400">
              {formatCoordinates(result.aoi.center)} · {result.aoi.areaKm2.toFixed(2)} km²
            </div>
          </div>
          <div>
            <div className="text-xs font-mono text-slate-400">Selected Target Year</div>
            <div className="mt-0.5 text-lg font-bold font-mono text-cyan-300">
              {result.targetYear}
            </div>
            <div className="text-xs text-slate-400">CA-Markov Projection</div>
          </div>
          <div>
            <div className="text-xs font-mono text-slate-400">Baseline / Latest Obs.</div>
            <div className="mt-0.5 text-sm font-mono font-semibold text-slate-100">
              {result.baselineYear} → {result.latestObservationDate}
            </div>
            <div className="text-xs text-slate-400">Aligned spatial boundary</div>
          </div>
          <div>
            <div className="text-xs font-mono text-slate-400">Selected Categories</div>
            <div className="mt-0.5 text-xs text-emerald-300 leading-relaxed">
              {result.categories.map((c) => CATEGORY_LABELS[c]).join(' · ')}
            </div>
          </div>
        </div>
      </div>

      {/* Synchronized Map Comparison */}
      <section aria-label="Synchronized map comparison" className="mt-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-100">
              Current vs. Future Synchronized Map Comparison
            </h2>
            <p className="text-xs text-slate-400">
              Switch between 4-panel classification, side-by-side clean imagery with year pills, or an interactive before/after split wipe slider.
            </p>
          </div>

          {/* Map Comparison Controls */}
          <div className="flex flex-wrap items-center gap-2.5 rounded-lg border border-slate-800 bg-[#0B1324] px-3 py-2">
            {/* View Mode Selector */}
            <div className="flex items-center gap-1" role="group" aria-label="Map comparison layout">
              <button
                type="button"
                onClick={() => setComparisonView('4panel')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  comparisonView === '4panel'
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Grid2x2 className="w-3.5 h-3.5" />
                <span>4-Panel</span>
              </button>
              <button
                type="button"
                onClick={() => setComparisonView('sidebyside')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  comparisonView === 'sidebyside'
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>Side-by-Side</span>
              </button>
              <button
                type="button"
                onClick={() => setComparisonView('split')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  comparisonView === 'split'
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <SplitSquareHorizontal className="w-3.5 h-3.5" />
                <span>Split Slider</span>
              </button>
            </div>

            <div className="h-4 w-px bg-slate-700" aria-hidden="true" />

            <div className="flex items-center gap-2 text-xs text-slate-300">
              <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400" />
              <label htmlFor="overlay-opacity-range" className="whitespace-nowrap">
                Overlay
              </label>
              <input
                id="overlay-opacity-range"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={cleanSatelliteMode ? 0 : overlayOpacity}
                onChange={(e) => {
                  setCleanSatelliteMode(false);
                  setOverlayOpacity(Number(e.target.value));
                }}
                className="w-20 accent-cyan-400 cursor-pointer"
              />
              <span className="font-mono text-cyan-300 w-9 text-right">
                {cleanSatelliteMode ? '0%' : `${Math.round(overlayOpacity * 100)}%`}
              </span>
            </div>

            <div className="h-4 w-px bg-slate-700" aria-hidden="true" />

            <div className="flex items-center gap-1">
              {(['hybrid', 'satellite'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setBaseMapType(mode)}
                  className={`rounded px-2.5 py-1 text-xs font-medium capitalize cursor-pointer ${
                    baseMapType === mode
                      ? 'bg-cyan-500 text-slate-950 font-semibold'
                      : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setCameraState(initialCamera())}
              className="inline-flex items-center gap-1 rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Fit AOI</span>
            </button>
          </div>
        </div>

        {/* Map Panels + Right/Bottom Legend */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <div className="xl:col-span-9">
            {comparisonView === '4panel' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {panels.map((panel, idx) => {
                  const isActive = activeMap === idx;
                  return (
                    <div
                      key={panel.id}
                      data-testid={panel.id}
                      onMouseOver={() => setActiveMap(idx)}
                      onTouchStart={() => setActiveMap(idx)}
                      className="rounded-xl border border-slate-800 bg-[#0B1324] overflow-hidden"
                    >
                      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5">
                        <div>
                          <div className="text-[11px] font-mono text-cyan-400">{panel.stepTag}</div>
                          <h3 className="text-sm font-semibold text-slate-100">{panel.title}</h3>
                        </div>
                        <span className="text-[11px] font-mono text-slate-400">{panel.subtitle}</span>
                      </div>

                      {/* Synchronized Google Map with Geo-Anchored Classification Overlay */}
                      <div className="relative h-[290px] w-full bg-[#060B16]">
                        <GoogleMap
                          id={`sync-map-${panel.id}`}
                          mapTypeId={baseMapType}
                          disableDefaultUI={true}
                          gestureHandling="greedy"
                          onCameraChanged={isActive ? handleCameraChange : undefined}
                          center={cameraState.center}
                      zoom={cameraState.zoom}
                      heading={cameraState.heading ?? 0}
                      tilt={cameraState.tilt ?? 0}
                          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                          style={{ width: '100%', height: '100%' }}
                        >
                          <MapGeoOverlay
                            grid={panel.grid}
                            gridSize={result.gridSize}
                            bounds={result.aoi.bounds}
                            polygon={result.aoi.polygon}
                            mode={panel.mode}
                            opacity={cleanSatelliteMode ? 0 : overlayOpacity}
                          />
                        </GoogleMap>

                        {/* Clean Year Badge Pill (matching reference visual style) */}
                        <div className={`pointer-events-none absolute left-3 top-3 rounded-xl border-[2.5px] ${panel.pillClass} bg-white px-3 py-0.5 text-xs font-bold text-slate-900 shadow-md`}>
                          {panel.pillYear}
                        </div>

                        {/* Target Year / Epoch watermark badge */}
                        <div className="pointer-events-none absolute left-2.5 bottom-2.5 rounded bg-[#060B16]/85 border border-slate-700/80 px-2.5 py-1 text-[11px] font-mono text-slate-200">
                          {panel.stepTag} · {result.aoi.name}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {comparisonView === 'sidebyside' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0B1324] px-3.5 py-2 text-xs">
                  <span className="text-slate-300">
                    Side-by-side paired imagery mode ({result.baselineYear} vs. {result.latestObservationDate.slice(0, 4)} vs. {result.targetYear} predicted)
                  </span>
                  <button
                    type="button"
                    onClick={() => setCleanSatelliteMode((v) => !v)}
                    className={`rounded px-2.5 py-1 font-medium cursor-pointer border ${
                      cleanSatelliteMode
                        ? 'border-teal-400 bg-teal-500/20 text-teal-200'
                        : 'border-slate-700 bg-[#060B16] text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {cleanSatelliteMode ? 'Pure Clean Satellite (Active)' : 'Toggle Pure Clean Satellite'}
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                  {panels.slice(0, 3).map((panel, idx) => {
                    const isActive = activeMap === idx;
                    const effOpacity = cleanSatelliteMode ? 0 : idx === 2 ? Math.max(0.45, overlayOpacity * 0.7) : overlayOpacity * 0.35;
                    return (
                      <div
                        key={panel.id}
                        onMouseOver={() => setActiveMap(idx)}
                        onTouchStart={() => setActiveMap(idx)}
                        className="rounded-xl border border-slate-700 bg-[#0B1324] overflow-hidden"
                      >
                        <div className="relative h-[430px] w-full bg-[#060B16]">
                          <GoogleMap
                            id={`sbs-map-${panel.id}`}
                            mapTypeId={baseMapType}
                            disableDefaultUI={true}
                            gestureHandling="greedy"
                            onCameraChanged={isActive ? handleCameraChange : undefined}
                            center={cameraState.center}
                      zoom={cameraState.zoom}
                      heading={cameraState.heading ?? 0}
                      tilt={cameraState.tilt ?? 0}
                            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                            style={{ width: '100%', height: '100%' }}
                          >
                            <MapGeoOverlay
                              grid={idx === 2 ? result.differenceGrid : panel.grid}
                              gridSize={result.gridSize}
                              bounds={result.aoi.bounds}
                              polygon={result.aoi.polygon}
                              mode={idx === 2 ? 'difference' : 'landcover'}
                              opacity={effOpacity}
                            />
                          </GoogleMap>
                          <div className={`pointer-events-none absolute left-3 top-3 rounded-xl border-[3px] ${panel.pillClass} bg-white px-4 py-1 text-sm font-bold text-slate-900 shadow-md`}>
                            {panel.pillYear}
                          </div>
                          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#060B16]/90 via-[#060B16]/40 to-transparent px-3 py-2 text-xs text-slate-200">
                            <div className="font-semibold">{panel.title}</div>
                            <div className="text-[11px] font-mono text-slate-400">{panel.subtitle}</div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {comparisonView === 'split' && (
              <div className="rounded-xl border border-slate-800 bg-[#0B1324] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-300">
                    Drag wipe slider to compare <span className="font-semibold text-teal-300">{result.baselineYear} Baseline Satellite</span> vs. <span className="font-semibold text-cyan-300">{result.targetYear} Predicted Transformation</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <label htmlFor="live-map-split" className="text-slate-400">Wipe</label>
                    <input
                      id="live-map-split"
                      type="range"
                      min={10}
                      max={90}
                      value={splitPercent}
                      onChange={(e) => setSplitPercent(Number(e.target.value))}
                      className="w-36 accent-cyan-400 cursor-pointer"
                    />
                    <span className="font-mono text-cyan-300 w-9 text-right">{splitPercent}%</span>
                  </div>
                </div>

                <div className="relative h-[470px] w-full overflow-hidden rounded-xl border border-slate-700 bg-[#060B16]">
                  {/* Right Layer: Predicted Target Year Transformation */}
                  <div className="absolute inset-0">
                    <GoogleMap
                      id="split-map-right"
                      mapTypeId={baseMapType}
                      disableDefaultUI={true}
                      gestureHandling="greedy"
                      onCameraChanged={handleCameraChange}
                      center={cameraState.center}
                      zoom={cameraState.zoom}
                      heading={cameraState.heading ?? 0}
                      tilt={cameraState.tilt ?? 0}
                      internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                      style={{ width: '100%', height: '100%' }}
                    >
                      <MapGeoOverlay
                        grid={result.differenceGrid}
                        gridSize={result.gridSize}
                        bounds={result.aoi.bounds}
                        polygon={result.aoi.polygon}
                        mode="difference"
                        opacity={Math.max(0.55, overlayOpacity)}
                      />
                    </GoogleMap>
                  </div>

                  {/* Left Clipped Layer: Clean Historical Satellite */}
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }}
                  >
                    <GoogleMap
                      id="split-map-left"
                      mapTypeId="satellite"
                      disableDefaultUI={true}
                      gestureHandling="none"
                      center={cameraState.center}
                      zoom={cameraState.zoom}
                      heading={cameraState.heading ?? 0}
                      tilt={cameraState.tilt ?? 0}
                      internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                      style={{ width: '100%', height: '100%' }}
                    >
                      <MapGeoOverlay
                        grid={result.baseline.grid}
                        gridSize={result.gridSize}
                        bounds={result.aoi.bounds}
                        polygon={result.aoi.polygon}
                        mode="landcover"
                        opacity={0.18}
                      />
                    </GoogleMap>
                  </div>

                  {/* Vertical Divider */}
                  <div
                    className="pointer-events-none absolute inset-y-0 w-0.5 bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.85)]"
                    style={{ left: `${splitPercent}%` }}
                  >
                    <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-cyan-300 bg-[#060B16] px-2 py-1 text-[10px] font-mono font-bold text-cyan-300">
                      ↔
                    </div>
                  </div>

                  <div className="pointer-events-none absolute left-3 top-3 rounded-xl border-[3px] border-teal-500 bg-white px-4 py-1 text-sm font-bold text-slate-900 shadow-md">
                    {result.baselineYear}
                  </div>
                  <div className="pointer-events-none absolute right-3 top-3 rounded-xl border-[3px] border-purple-700 bg-white px-4 py-1 text-sm font-bold text-slate-900 shadow-md">
                    {result.targetYear} Pred.
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Consistent Legend & Area Table */}
          <aside className="xl:col-span-3 space-y-4">
            <div className="rounded-xl border border-slate-800 bg-[#0B1324] p-4">
              <h3 className="font-display text-sm font-semibold text-slate-100 border-b border-slate-800 pb-2.5">
                Land-Cover Legend &amp; Area
              </h3>
              <div className="mt-3 space-y-3">
                {landCodes.map((code) => {
                  const meta = LAND_COVER_META[code];
                  const baseStat = result.baseline.stats.find((s) => s.code === code);
                  const curStat = result.current.stats.find((s) => s.code === code);
                  const futStat = result.future.stats.find((s) => s.code === code);
                  return (
                    <div key={code} className="text-xs border-b border-slate-800/60 pb-2.5 last:border-b-0 last:pb-0">
                      <div className="flex items-center gap-2 font-medium text-slate-100">
                        <span
                          aria-hidden="true"
                          className="h-3 w-3 rounded-sm shrink-0"
                          style={{ backgroundColor: meta.color }}
                        />
                        <span>{meta.label}</span>
                      </div>
                      <div className="mt-1.5 grid grid-cols-3 gap-1 font-mono text-[11px] text-slate-300">
                        <div>
                          <span className="text-slate-500">{result.baselineYear}: </span>
                          {baseStat?.areaKm2.toFixed(1)} km² ({baseStat?.percentage}%)
                        </div>
                        <div>
                          <span className="text-slate-500">Latest: </span>
                          {curStat?.areaKm2.toFixed(1)} km² ({curStat?.percentage}%)
                        </div>
                        <div className="text-cyan-300">
                          <span className="text-slate-500">{result.targetYear}: </span>
                          {futStat?.areaKm2.toFixed(1)} km² ({futStat?.percentage}%)
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#0B1324] p-4">
              <h3 className="font-display text-sm font-semibold text-slate-100 border-b border-slate-800 pb-2.5">
                Difference Map Legend
              </h3>
              <div className="mt-3 space-y-2">
                {result.changeStats.map((item) => (
                  <div key={item.code} className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-slate-200 min-w-0">
                      <span
                        aria-hidden="true"
                        className="h-3 w-3 rounded-sm shrink-0"
                        style={{ backgroundColor: CHANGE_CATEGORY_META[item.code as ChangeCode].color }}
                      />
                      <span className="truncate">{item.label}</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-300 shrink-0">
                      {item.areaKm2.toFixed(2)} km² ({item.percentage}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </aside>
        </div>
      </section>

      {/* Change Detection Breakdown & Location-Specific Alert */}
      <section className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Change Detection Transitions Table */}
        <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0B1324] p-5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h2 className="font-display text-base font-semibold text-slate-100">
              Change Detection Transitions ({result.baselineYear} → {result.targetYear})
            </h2>
            <span className="text-xs font-mono text-slate-400">
              Total AOI: {result.aoi.areaKm2.toFixed(2)} km²
            </span>
          </div>

          {result.transitions.length === 0 ? (
            <p className="py-6 text-sm text-slate-400">
              Minimal land-cover class transitions detected across the selected boundary and horizon.
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 font-mono">
                    <th className="py-2 pr-3">Transformation</th>
                    <th className="py-2 px-3 text-right">Changed Area</th>
                    <th className="py-2 px-3 text-right">% of AOI</th>
                    <th className="py-2 pl-3">Primary Zone</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {result.transitions.slice(0, 8).map((t, idx) => (
                    <tr key={idx} className="text-slate-200">
                      <td className="py-2.5 pr-3 font-medium">
                        {t.fromLabel} <span className="text-cyan-400">→</span> {t.toLabel}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-cyan-300">
                        {t.areaKm2.toFixed(2)} km²
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">
                        {t.percentageOfAoi.toFixed(1)}%
                      </td>
                      <td className="py-2.5 pl-3 text-slate-300">{t.dominantQuadrant}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Location-Specific Map Alert */}
        <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0B1324] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
              <Compass className="w-4 h-4 text-cyan-400" />
              <h2 className="font-display text-base font-semibold text-slate-100">
                Location-Specific Prediction Alert
              </h2>
            </div>

            <div className="mt-4 space-y-2 text-xs font-mono text-slate-300">
              <div>
                <span className="text-slate-500">Selected Location: </span>
                <span className="text-slate-100 font-semibold">{result.aoi.name}</span>
              </div>
              <div>
                <span className="text-slate-500">Target Year: </span>
                <span className="text-cyan-300 font-semibold">{result.targetYear}</span>
              </div>
            </div>

            {/* Quantitative CA-Markov Findings (always available for selected location) */}
            <div className="mt-4">
              <div className="text-xs font-semibold text-teal-300 mb-2">
                Predicted Land Changes ({result.baselineYear} → {result.targetYear}):
              </div>
              <ul className="space-y-1.5 text-xs text-slate-200">
                {result.aiReport.status === 'ok' && result.aiReport.locationAlertBullets.length > 0 ? (
                  result.aiReport.locationAlertBullets.map((bullet, i) => (
                    <li key={i} className="leading-relaxed">
                      • {bullet}
                    </li>
                  ))
                ) : (
                  <>
                    {result.transitions[0] && (
                      <li className="leading-relaxed">
                        • Dominant shift in {result.aoi.name}: <span className="font-semibold text-cyan-300">{result.transitions[0].fromLabel} → {result.transitions[0].toLabel}</span> ({result.transitions[0].areaKm2.toFixed(2)} km², {result.transitions[0].percentageOfAoi.toFixed(1)}% of AOI) concentrated in the {result.transitions[0].dominantQuadrant}.
                      </li>
                    )}
                    {(() => {
                      const topQuad = [...result.quadrantHotspots].sort((a, b) => b.changeRatePct - a.changeRatePct)[0];
                      const urbanCur = result.current.stats.find((s) => s.code === 0);
                      const urbanFut = result.future.stats.find((s) => s.code === 0);
                      const vegCur = result.current.stats.find((s) => s.code === 2);
                      const vegFut = result.future.stats.find((s) => s.code === 2);
                      const urbanDelta = urbanCur && urbanFut ? Math.round((urbanFut.areaKm2 - urbanCur.areaKm2) * 100) / 100 : 0;
                      const vegDelta = vegCur && vegFut ? Math.round((vegFut.areaKm2 - vegCur.areaKm2) * 100) / 100 : 0;
                      return (
                        <>
                          {topQuad && (
                            <li className="leading-relaxed">
                              • Primary hotspot zone: <span className="font-semibold text-emerald-300">{topQuad.quadrant}</span> ({topQuad.changeRatePct}% sector change rate · {topQuad.changedAreaKm2.toFixed(2)} km² · mean elev {topQuad.meanElevationM} m), driven by {topQuad.primaryDriver.toLowerCase()}.
                            </li>
                          )}
                          <li className="leading-relaxed">
                            • Modeled {result.targetYear} trajectory vs. latest observation: Urban/Built-up {urbanDelta >= 0 ? `+${urbanDelta.toFixed(2)}` : urbanDelta.toFixed(2)} km²; Forest/Vegetation {vegDelta >= 0 ? `+${vegDelta.toFixed(2)}` : vegDelta.toFixed(2)} km².
                          </li>
                        </>
                      );
                    })()}
                  </>
                )}
              </ul>
            </div>

            {result.aiReport.status !== 'ok' && (
              <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-950/30 p-2.5 text-[11px] text-amber-200 flex items-start gap-2 overflow-hidden">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <span className="font-semibold">Gemini Narrative Notice: </span>
                  <span className="text-amber-300/90 break-words">
                    {result.aiReport.errorMessage ||
                      'Gemini API narrative could not be generated. All CA-Markov findings above remain active.'}
                  </span>
                </div>
              </div>
            )}

            {result.floodMetrics.enabled && (
              <div className="mt-4 rounded-lg border border-sky-500/30 bg-sky-950/25 p-3 text-xs text-sky-200">
                <div className="font-semibold">
                  Flood Susceptibility Exposure: {result.floodMetrics.highSusceptibilityKm2.toFixed(2)} km² ({result.floodMetrics.highSusceptibilityPct}%)
                </div>
                <p className="mt-1 text-sky-300/80 leading-relaxed">
                  {result.floodMetrics.scenarioNote}
                </p>
              </div>
            )}
          </div>

          <div className="mt-5 pt-4 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
            <span>{result.modelMethod}</span>
          </div>
        </div>
      </section>

      {/* Location-Specific Multi-Epoch Satellite Imagery Prediction */}
      <LocationImageryPredictionPanel
        aoi={result.aoi}
        baselineYear={result.baselineYear}
        defaultTargetYear={result.targetYear}
      />
    </main>
  );
};

