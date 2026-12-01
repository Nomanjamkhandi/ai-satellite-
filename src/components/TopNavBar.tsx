import React from 'react';
import type { AppPage } from '../lib/types.ts';

interface TopNavBarProps {
  currentPage: AppPage;
  onNavigate: (page: AppPage) => void;
  hasAoi: boolean;
  hasPrediction: boolean;
}

const NAV_ITEMS: { id: AppPage; label: string }[] = [
  { id: 'landing', label: 'Overview' },
  { id: 'explorer', label: 'Earth Explorer' },
  { id: 'configure', label: 'Configure' },
  { id: 'results', label: 'Results' },
  { id: 'impact', label: 'Impact' },
];

export const TopNavBar: React.FC<TopNavBarProps> = ({
  currentPage,
  onNavigate,
  hasAoi,
  hasPrediction,
}) => {
  const isDisabled = (id: AppPage) => {
    if (id === 'configure') return !hasAoi;
    if (id === 'results' || id === 'impact') return !hasPrediction;
    return false;
  };

  const primaryAction = () => {
    if (currentPage === 'landing') {
      return { label: 'Earth Explorer', onClick: () => onNavigate('explorer') };
    }
    if (currentPage === 'explorer' && hasAoi) {
      return { label: 'Continue Setup', onClick: () => onNavigate('configure') };
    }
    return { label: 'New Analysis', onClick: () => onNavigate('explorer') };
  };

  const cta = primaryAction();

  return (
    <header className="relative z-40 border-b border-slate-800/90 bg-[#060B16]/95 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-8 px-4 sm:px-6">
        <button
          type="button"
          onClick={() => onNavigate('landing')}
          className="font-display text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 hover:text-cyan-300 transition-colors cursor-pointer"
        >
          TerraVision AI
        </button>

        <nav aria-label="Workflow navigation" className="hidden md:flex items-center gap-6">
          {NAV_ITEMS.map((item) => {
            const active = currentPage === item.id;
            const disabled = isDisabled(item.id);
            return (
              <button
                key={item.id}
                type="button"
                disabled={disabled}
                onClick={() => onNavigate(item.id)}
                className={`relative py-1.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'text-cyan-300'
                    : disabled
                      ? 'text-slate-600 cursor-not-allowed'
                      : 'text-slate-400 hover:text-slate-100 cursor-pointer'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute inset-x-0 -bottom-[11px] h-[2px] bg-cyan-400" />
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={cta.onClick}
            className="rounded-lg bg-cyan-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
          >
            {cta.label}
          </button>
        </div>
      </div>

      {/* Compact mobile step navigation */}
      <nav
        aria-label="Mobile workflow steps"
        className="flex md:hidden items-center gap-4 overflow-x-auto border-t border-slate-800/70 px-4 py-2"
      >
        {NAV_ITEMS.map((item) => {
          const active = currentPage === item.id;
          const disabled = isDisabled(item.id);
          return (
            <button
              key={item.id}
              type="button"
              disabled={disabled}
              onClick={() => onNavigate(item.id)}
              className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                active
                  ? 'text-cyan-300 underline underline-offset-4'
                  : disabled
                    ? 'text-slate-600 cursor-not-allowed'
                    : 'text-slate-400'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
};
