import React from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  Globe2,
  MapPin,
  ShieldCheck,
  Waves,
} from 'lucide-react';
import { LAND_COVER_META } from '../lib/caMarkov.ts';
import type { LandCoverCode, PredictionResult } from '../lib/types.ts';

interface EnvironmentalImpactPageProps {
  result: PredictionResult;
  onBackToResults: () => void;
  onStartNewAnalysis: () => void;
}

export const EnvironmentalImpactPage: React.FC<EnvironmentalImpactPageProps> = ({
  result,
  onBackToResults,
  onStartNewAnalysis,
}) => {
  const landCodes: LandCoverCode[] = [0, 1, 2, 3, 4];
  const maxClassKm2 = Math.max(
    1,
    ...result.baseline.stats.map((s) => s.areaKm2),
    ...result.current.stats.map((s) => s.areaKm2),
    ...result.future.stats.map((s) => s.areaKm2)
  );

  const handleDownloadJson = () => {
    const payload = {
      location: result.aoi.name,
      coordinates: result.aoi.center,
      areaKm2: result.aoi.areaKm2,
      baselineYear: result.baselineYear,
      latestObservationDate: result.latestObservationDate,
      targetYear: result.targetYear,
      categories: result.categories,
      baselineStats: result.baseline.stats,
      currentStats: result.current.stats,
      futureStats: result.future.stats,
      transitions: result.transitions,
      quadrantHotspots: result.quadrantHotspots,
      floodSusceptibility: result.floodMetrics,
      aiReport: result.aiReport,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `terravision_${result.aoi.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${result.targetYear}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="mx-auto max-w-[1320px] px-4 sm:px-6 py-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <button
            type="button"
            onClick={onBackToResults}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-400 hover:text-cyan-300 mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Synchronized Maps</span>
          </button>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-100">
            FUTURE LAND IMPACT &amp; RECOMMENDATIONS
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            {result.aoi.name} ({result.aoi.areaKm2.toFixed(2)} km²) · Baseline {result.baselineYear} vs. Target {result.targetYear}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleDownloadJson}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-[#0B1324] px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4 text-cyan-400" />
            <span>Export Report JSON</span>
          </button>
          <button
            type="button"
            onClick={onStartNewAnalysis}
            className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400 transition-colors cursor-pointer"
          >
            <Globe2 className="w-4 h-4" />
            <span>Explore Another Location</span>
          </button>
        </div>
      </div>

      {/* Section 1: Current vs Future Land Statistics + Visual Comparison Chart */}
      <section aria-label="Current vs Future Land Statistics" className="mt-7 grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0B1324] p-5">
          <h2 className="font-display text-base font-semibold text-slate-100 border-b border-slate-800 pb-3">
            1. Current vs. Future Land Statistics
          </h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 font-mono text-slate-400">
                  <th className="py-2 pr-3">Land Category</th>
                  <th className="py-2 px-3 text-right">{result.baselineYear} Baseline</th>
                  <th className="py-2 px-3 text-right">Latest Obs.</th>
                  <th className="py-2 px-3 text-right">{result.targetYear} Forecast</th>
                  <th className="py-2 pl-3 text-right">Net Delta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {landCodes.map((code) => {
                  const meta = LAND_COVER_META[code];
                  const b = result.baseline.stats.find((s) => s.code === code)!;
                  const c = result.current.stats.find((s) => s.code === code)!;
                  const f = result.future.stats.find((s) => s.code === code)!;
                  const delta = Math.round((f.areaKm2 - c.areaKm2) * 100) / 100;
                  return (
                    <tr key={code} className="text-slate-200">
                      <td className="py-2.5 pr-3 font-medium">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: meta.color }}
                          />
                          <span>{meta.label}</span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">
                        {b.areaKm2.toFixed(2)} km²
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">
                        {c.areaKm2.toFixed(2)} km²
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold text-cyan-300">
                        {f.areaKm2.toFixed(2)} km²
                      </td>
                      <td
                        className={`py-2.5 pl-3 text-right font-mono font-semibold ${
                          delta > 0
                            ? 'text-emerald-400'
                            : delta < 0
                              ? 'text-rose-400'
                              : 'text-slate-400'
                        }`}
                      >
                        {delta > 0 ? `+${delta.toFixed(2)}` : delta.toFixed(2)} km²
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* SVG Comparative Bar Chart */}
        <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0B1324] p-5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h2 className="font-display text-base font-semibold text-slate-100">
              Multi-Epoch Area Trajectory (km²)
            </h2>
            <div className="flex items-center gap-3 text-[11px] font-mono text-slate-400">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 bg-slate-500 inline-block" /> Current
              </span>
              <span className="inline-flex items-center gap-1 text-cyan-300">
                <span className="h-2 w-2 bg-cyan-400 inline-block" /> {result.targetYear}
              </span>
            </div>
          </div>

          <div className="mt-4 space-y-4">
            {landCodes.map((code) => {
              const meta = LAND_COVER_META[code];
              const c = result.current.stats.find((s) => s.code === code)!;
              const f = result.future.stats.find((s) => s.code === code)!;
              const curPctWidth = Math.min(100, (c.areaKm2 / maxClassKm2) * 100);
              const futPctWidth = Math.min(100, (f.areaKm2 / maxClassKm2) * 100);

              return (
                <div key={code}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-slate-200 font-medium">{meta.short}</span>
                    <span className="font-mono text-slate-400">
                      {c.areaKm2.toFixed(1)} → <span className="text-cyan-300">{f.areaKm2.toFixed(1)} km²</span>
                    </span>
                  </div>
                  <div className="space-y-1">
                    <div className="h-2 w-full rounded bg-slate-900 overflow-hidden">
                      <div
                        className="h-full bg-slate-500 transition-all"
                        style={{ width: `${curPctWidth}%` }}
                      />
                    </div>
                    <div className="h-2 w-full rounded bg-slate-900 overflow-hidden">
                      <div
                        className="h-full transition-all"
                        style={{ width: `${futPctWidth}%`, backgroundColor: meta.color }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Section 2: Land Transformation Summary & Quadrant Hotspots */}
      <section aria-label="Land Transformation Summary" className="mt-7 rounded-xl border border-slate-800 bg-[#0B1324] p-5">
        <h2 className="font-display text-base font-semibold text-slate-100 border-b border-slate-800 pb-3">
          2. Spatial Quadrant Transformation Summary
        </h2>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {result.quadrantHotspots.map((q) => (
            <div key={q.quadrant} className="rounded-lg border border-slate-800 bg-[#060B16] p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono text-cyan-400">{q.quadrant}</span>
                <span className="text-xs font-mono text-slate-400">{q.meanElevationM} m elev</span>
              </div>
              <div className="mt-2 text-xl font-bold font-mono text-slate-100">
                {q.changedAreaKm2.toFixed(2)} <span className="text-xs font-normal text-slate-400">km²</span>
              </div>
              <div className="mt-1 text-xs font-mono text-emerald-400">
                {q.changeRatePct}% sector change rate
              </div>
              <div className="mt-2 text-xs text-slate-300">{q.primaryDriver}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Flood Susceptibility Summary (when applicable) */}
      {result.floodMetrics.enabled && (
        <section aria-label="Flood susceptibility assessment" className="mt-7 rounded-xl border border-sky-500/30 bg-sky-950/20 p-5">
          <div className="flex items-center gap-2 text-sky-300 font-display text-base font-semibold">
            <Waves className="w-5 h-5" />
            <h2>Scenario-Based Flood Susceptibility Overview</h2>
          </div>
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs font-mono">
            <div>
              <div className="text-slate-400">Low-Lying Basin Area</div>
              <div className="mt-1 text-lg font-bold text-slate-100">
                {result.floodMetrics.lowLyingAreaKm2.toFixed(2)} km² ({result.floodMetrics.lowLyingPct}%)
              </div>
            </div>
            <div>
              <div className="text-slate-400">Elevated Susceptibility Zone</div>
              <div className="mt-1 text-lg font-bold text-sky-300">
                {result.floodMetrics.highSusceptibilityKm2.toFixed(2)} km² ({result.floodMetrics.highSusceptibilityPct}%)
              </div>
            </div>
            <div>
              <div className="text-slate-400">Annual Rainfall Norm</div>
              <div className="mt-1 text-lg font-bold text-slate-100">
                {result.floodMetrics.annualRainfallMm} mm/yr
              </div>
            </div>
            <div>
              <div className="text-slate-400">Mean Terrain Elevation</div>
              <div className="mt-1 text-lg font-bold text-slate-100">
                {result.floodMetrics.meanElevationM} m
              </div>
            </div>
          </div>
          <p className="mt-3 text-xs text-sky-200/80 leading-relaxed">
            {result.floodMetrics.scenarioNote}
          </p>
        </section>
      )}

      {/* Sections 3–6: Environmental Impact, Attention Zones & Sustainable Actions */}
      {result.aiReport.status !== 'ok' ? (
        <div className="mt-7 space-y-6">
          <section className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-4 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-amber-200">
                Gemini AI Policy Narrative Unavailable
              </h2>
              <p className="mt-1 text-xs text-amber-300/90 leading-relaxed break-words">
                {result.aiReport.errorMessage ||
                  'Gemini API narrative could not be generated. Quantitative CA-Markov environmental indicators below remain active.'}
              </p>
            </div>
          </section>

          <section className="rounded-xl border border-slate-800 bg-[#0B1324] p-5">
            <h2 className="font-display text-base font-semibold text-slate-100 border-b border-slate-800 pb-3">
              3. Quantitative Environmental Attention Zones ({result.aoi.name})
            </h2>
            <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              {result.quadrantHotspots.map((q) => (
                <div key={q.quadrant} className="flex items-start gap-3 rounded-lg border border-slate-800 bg-[#060B16] p-4">
                  <MapPin className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-100">{q.quadrant}</span>
                      <span className="text-xs font-mono text-cyan-300">
                        {q.changedAreaKm2.toFixed(2)} km² ({q.changeRatePct}%)
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                      Primary modeled pressure: {q.primaryDriver} around {q.meanElevationM} m mean elevation.
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : (
        <div className="mt-7 space-y-6">
          {/* 3. Potential Environmental Impact */}
          <section className="rounded-xl border border-slate-800 bg-[#0B1324] p-5">
            <h2 className="font-display text-base font-semibold text-slate-100 border-b border-slate-800 pb-3">
              3. Potential Environmental Impact ({result.aoi.name})
            </h2>
            <p className="mt-3 text-sm text-slate-300 leading-relaxed">
              {result.aiReport.environmentalImpactSummary}
            </p>
            <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4">
              {result.aiReport.impactFactors.map((factor, i) => (
                <div key={i} className="rounded-lg border border-slate-800 bg-[#060B16] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-100">{factor.title}</h3>
                    <span
                      className={`text-[11px] font-mono font-semibold ${
                        factor.severity === 'High'
                          ? 'text-rose-400'
                          : factor.severity === 'Moderate'
                            ? 'text-amber-300'
                            : 'text-emerald-400'
                      }`}
                    >
                      {factor.severity}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-slate-400 leading-relaxed">{factor.detail}</p>
                </div>
              ))}
            </div>
          </section>

          {/* 4. Areas Requiring Attention */}
          <section className="rounded-xl border border-slate-800 bg-[#0B1324] p-5">
            <h2 className="font-display text-base font-semibold text-slate-100 border-b border-slate-800 pb-3">
              4. Areas Requiring Environmental Attention
            </h2>
            <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              {result.aiReport.areasRequiringAttention.map((area, i) => (
                <div key={i} className="flex items-start gap-3 rounded-lg border border-slate-800 bg-[#060B16] p-4">
                  <MapPin className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-100">{area.zone}</span>
                      <span className="text-xs font-mono text-cyan-300">{area.metric}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-400 leading-relaxed">{area.issue}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* 5 & 6. Sustainable Planning Actions & Protection Recommendations */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <section className="rounded-xl border border-slate-800 bg-[#0B1324] p-5">
              <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                <CheckCircle2 className="w-4 h-4 text-teal-400" />
                <h2 className="font-display text-base font-semibold text-slate-100">
                  5. Suggested Sustainable Planning Actions
                </h2>
              </div>
              <ul className="mt-4 space-y-2.5 text-sm text-slate-300">
                {result.aiReport.sustainablePlanningActions.map((act, i) => (
                  <li key={i} className="leading-relaxed">
                    {i + 1}. {act}
                  </li>
                ))}
              </ul>
            </section>

            <section className="rounded-xl border border-slate-800 bg-[#0B1324] p-5">
              <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <h2 className="font-display text-base font-semibold text-slate-100">
                  6. Environmental Protection Recommendations
                </h2>
              </div>
              <ul className="mt-4 space-y-2.5 text-sm text-slate-300">
                {result.aiReport.environmentalProtectionRecommendations.map((rec, i) => (
                  <li key={i} className="leading-relaxed">
                    {i + 1}. {rec}
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      )}
    </main>
  );
};
