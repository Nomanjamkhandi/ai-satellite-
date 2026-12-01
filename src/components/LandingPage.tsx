import React, { useState } from 'react';
import { ArrowRight, Globe2, Layers, Compass, Radar } from 'lucide-react';

interface LandingPageProps {
  onEnterExplorer: () => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({ onEnterExplorer }) => {
  const [imgError, setImgError] = useState(false);

  return (
    <main className="relative min-h-[calc(100vh-3.5rem)] bg-[#060B16] text-slate-100 overflow-hidden">
      {/* Subtle coordinate grid backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-20"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(34, 211, 238, 0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(34, 211, 238, 0.08) 1px, transparent 1px)',
          backgroundSize: '64px 64px',
        }}
      />

      <div className="relative mx-auto max-w-[1440px] px-4 sm:px-8 pt-10 pb-16 lg:pt-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          {/* Left Hero Typography & CTA */}
          <div className="lg:col-span-6 flex flex-col justify-center">
            <div className="flex items-center gap-2 text-xs font-mono tracking-wider text-cyan-400 mb-5">
              <span>Global Geospatial Intelligence</span>
              <span aria-hidden="true">·</span>
              <span>Sentinel-2 &amp; Landsat Archive</span>
              <span aria-hidden="true">·</span>
              <span>2026–2040 Horizon</span>
            </div>

            <h1 className="font-display text-3xl sm:text-4xl lg:text-[46px] font-bold tracking-tight text-slate-50 leading-[1.12] text-balance">
              AI LAND TRANSFORMATION &amp; FUTURE PREDICTION SYSTEM
            </h1>

            <p className="mt-5 text-lg sm:text-xl font-medium text-teal-300 leading-relaxed max-w-2xl">
              Explore Earth&apos;s changing landscapes using satellite imagery, AI and geospatial intelligence.
            </p>

            <p className="mt-4 text-base text-slate-300 leading-relaxed max-w-xl">
              Analyze present land conditions, detect historical transformations and explore possible future environmental and urban changes anywhere on Earth.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={onEnterExplorer}
                data-testid="enter-earth-explorer-btn"
                className="inline-flex items-center gap-3 rounded-lg bg-gradient-to-r from-cyan-500 to-emerald-500 px-7 py-4 text-sm sm:text-base font-bold tracking-wide text-slate-950 shadow-lg shadow-cyan-500/20 hover:from-cyan-400 hover:to-emerald-400 transition-all cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
              >
                <span>ENTER EARTH EXPLORER</span>
                <ArrowRight className="w-5 h-5" />
              </button>
            </div>

            {/* Clean unboxed scientific capability metadata */}
            <div className="mt-10 pt-6 border-t border-slate-800/80 grid grid-cols-2 sm:grid-cols-4 gap-6">
              <div>
                <div className="text-xs font-mono text-slate-400">Coverage</div>
                <div className="mt-1 text-base font-semibold text-slate-100 font-mono">Global Earth</div>
              </div>
              <div>
                <div className="text-xs font-mono text-slate-400">Forecast Span</div>
                <div className="mt-1 text-base font-semibold text-cyan-300 font-mono">2026 – 2040</div>
              </div>
              <div>
                <div className="text-xs font-mono text-slate-400">Prediction Model</div>
                <div className="mt-1 text-base font-semibold text-slate-100 font-mono">CA-Markov</div>
              </div>
              <div>
                <div className="text-xs font-mono text-slate-400">Imagery Scale</div>
                <div className="mt-1 text-base font-semibold text-emerald-300 font-mono">10 m Optical</div>
              </div>
            </div>
          </div>

          {/* Right Orbital Satellite Visual Frame */}
          <div className="lg:col-span-6 flex items-stretch">
            <div className="relative w-full min-h-[340px] lg:min-h-[460px] rounded-xl border border-slate-800 bg-[#0A1120] overflow-hidden">
              {!imgError ? (
                <img
                  src="/src/assets/images/earth_observation_hero_1796063708274.jpg"
                  alt="Low Earth orbit satellite view of Earth coastlines with calibrated cyan geospatial coordinate grid"
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="h-full w-full object-cover object-center"
                />
              ) : (
                <div className="h-full w-full bg-gradient-to-br from-[#081226] via-[#0B253A] to-[#06181E] flex items-center justify-center p-8">
                  <Globe2 className="w-28 h-28 text-cyan-400/50" />
                </div>
              )}

              {/* Subtle calibrated AI telemetry overlay lines */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#060B16] via-[#060B16]/25 to-transparent"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-cyan-500/10 to-transparent animate-scanline"
              />

              {/* Precision vector reticle */}
              <svg
                aria-hidden="true"
                viewBox="0 0 600 340"
                className="pointer-events-none absolute inset-0 h-full w-full opacity-55"
              >
                <path
                  d="M40 240 Q 220 120 560 190"
                  fill="none"
                  stroke="#22D3EE"
                  strokeWidth="1.2"
                  strokeDasharray="4 6"
                />
                <path
                  d="M90 290 Q 310 175 540 120"
                  fill="none"
                  stroke="#10B981"
                  strokeWidth="1.2"
                  strokeDasharray="3 5"
                />
                <circle cx="315" cy="176" r="24" fill="none" stroke="#22D3EE" strokeWidth="1" />
                <circle cx="315" cy="176" r="4" fill="#22D3EE" />
              </svg>

              {/* Bottom caption inside visual */}
              <div className="absolute inset-x-0 bottom-0 p-5 sm:p-6 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <div className="text-xs font-mono text-cyan-300">Multi-Spectral Land-Cover Pipeline</div>
                  <div className="mt-1 text-sm text-slate-200 font-medium">
                    Select any city, village, watershed, or forest anywhere on Earth
                  </div>
                </div>
                <div className="flex items-center gap-3 text-xs font-mono text-slate-300">
                  <span>5-Step Workflow</span>
                  <span aria-hidden="true">/</span>
                  <span>Synchronized Maps</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Clean 4-step workflow overview strip */}
        <section aria-label="System capabilities" className="mt-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <div className="rounded-lg border border-slate-800/90 bg-[#0B1324] p-5">
            <Globe2 className="w-5 h-5 text-cyan-400" />
            <h2 className="mt-3 text-sm font-semibold text-slate-100">01. Interactive Earth Explorer</h2>
            <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
              Navigate the entire globe in Hybrid or Satellite view, search any locality, and draw custom AOI polygons.
            </p>
          </div>
          <div className="rounded-lg border border-slate-800/90 bg-[#0B1324] p-5">
            <Radar className="w-5 h-5 text-teal-400" />
            <h2 className="mt-3 text-sm font-semibold text-slate-100">02. Multi-Category Configuration</h2>
            <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
              Verify historical satellite availability, set baseline epochs, and select target horizons from 2026 to 2040.
            </p>
          </div>
          <div className="rounded-lg border border-slate-800/90 bg-[#0B1324] p-5">
            <Layers className="w-5 h-5 text-emerald-400" />
            <h2 className="mt-3 text-sm font-semibold text-slate-100">03. Synchronized 4-Map Comparison</h2>
            <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
              Inspect Baseline, Latest, Predicted Future, and Change Detection maps locked to the same coordinates.
            </p>
          </div>
          <div className="rounded-lg border border-slate-800/90 bg-[#0B1324] p-5">
            <Compass className="w-5 h-5 text-cyan-300" />
            <h2 className="mt-3 text-sm font-semibold text-slate-100">04. Environmental Impact &amp; Action</h2>
            <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
              Review quantified km² transitions, scenario-based flood exposure, and tailored planning actions.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
};
