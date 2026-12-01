import React, { useEffect, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { TopNavBar } from './components/TopNavBar.tsx';
import { LandingPage } from './components/LandingPage.tsx';
import { EarthExplorerPage } from './components/EarthExplorerPage.tsx';
import { PredictionConfigPage } from './components/PredictionConfigPage.tsx';
import { PredictionResultsPage } from './components/PredictionResultsPage.tsx';
import { EnvironmentalImpactPage } from './components/EnvironmentalImpactPage.tsx';
import type {
  AOISelection,
  AppPage,
  PredictionCategoryId,
  PredictionResult,
  SatelliteAvailability,
} from './lib/types.ts';

export default function App() {
  const [currentPage, setCurrentPage] = useState<AppPage>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1') return 'explorer';
    }
    return 'landing';
  });

  const [mapsApiKey, setMapsApiKey] = useState<string>(
    import.meta.env.VITE_GOOGLE_MAPS_API_KEY || ''
  );
  const [mapsKeyLoaded, setMapsKeyLoaded] = useState<boolean>(
    Boolean(import.meta.env.VITE_GOOGLE_MAPS_API_KEY)
  );
  const [quotaExceeded, setQuotaExceeded] = useState<boolean>(false);

  // Core multi-page workflow state
  const [aoi, setAoi] = useState<AOISelection | null>(null);
  const [satellite, setSatellite] = useState<SatelliteAvailability | null>(null);
  const [baselineYear, setBaselineYear] = useState<number>(2018);
  const [targetYear, setTargetYear] = useState<number>(2032);
  const [selectedCategories, setSelectedCategories] = useState<PredictionCategoryId[]>([
    'land_transformation',
    'urban_expansion',
    'deforestation_vegetation',
  ]);
  const [predictionResult, setPredictionResult] = useState<PredictionResult | null>(null);
  const [isRunningPrediction, setIsRunningPrediction] = useState(false);
  const [predictionError, setPredictionError] = useState<string | null>(null);

  // Fetch Maps API key from backend config if Vite env wasn't inlined
  useEffect(() => {
    if (mapsApiKey) return;
    fetch('/api/config/maps')
      .then((res) => res.json())
      .then((data: { available?: boolean; apiKey?: string }) => {
        if (data.apiKey) setMapsApiKey(data.apiKey);
      })
      .catch(() => {
        // ignore
      })
      .finally(() => setMapsKeyLoaded(true));
  }, [mapsApiKey]);

  // Listen for Case A Demo Key quota / auth failures
  useEffect(() => {
    const handler = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handler);
    return () => window.removeEventListener('gmp-quota-exceeded', handler);
  }, []);

  const handleSelectAoi = (nextAoi: AOISelection | null) => {
    setAoi(nextAoi);
    // Reset downstream cached inspection/results when location changes
    setSatellite(null);
    setPredictionResult(null);
    setPredictionError(null);
  };

  const handleRunPrediction = async () => {
    if (!aoi || !satellite) return;
    setIsRunningPrediction(true);
    setPredictionError(null);

    try {
      const res = await fetch('/api/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aoi,
          satellite,
          baselineYear,
          targetYear,
          categories: selectedCategories,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Prediction request failed.');
      }
      setPredictionResult(data as PredictionResult);
      setCurrentPage('results');
    } catch (err) {
      setPredictionError(
        err instanceof Error ? err.message : 'Unable to complete land prediction.'
      );
    } finally {
      setIsRunningPrediction(false);
    }
  };

  const handleNavigate = (page: AppPage) => {
    if (page === 'configure' && !aoi) return;
    if ((page === 'results' || page === 'impact') && !predictionResult) return;
    setCurrentPage(page);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const renderPage = () => {
    if (currentPage === 'landing') {
      return <LandingPage onEnterExplorer={() => handleNavigate('explorer')} />;
    }

    if (currentPage === 'explorer') {
      return (
        <EarthExplorerPage
          aoi={aoi}
          onSelectAoi={handleSelectAoi}
          onContinue={() => handleNavigate('configure')}
        />
      );
    }

    if (currentPage === 'configure' && aoi) {
      return (
        <PredictionConfigPage
          aoi={aoi}
          satellite={satellite}
          onSatelliteLoaded={setSatellite}
          baselineYear={baselineYear}
          onBaselineYearChange={setBaselineYear}
          targetYear={targetYear}
          onTargetYearChange={setTargetYear}
          selectedCategories={selectedCategories}
          onCategoriesChange={setSelectedCategories}
          isRunningPrediction={isRunningPrediction}
          predictionError={predictionError}
          onBackToExplorer={() => handleNavigate('explorer')}
          onRunPrediction={() => void handleRunPrediction()}
        />
      );
    }

    if (currentPage === 'results' && predictionResult) {
      return (
        <PredictionResultsPage
          result={predictionResult}
          onBackToConfig={() => handleNavigate('configure')}
          onContinueToImpact={() => handleNavigate('impact')}
        />
      );
    }

    if (currentPage === 'impact' && predictionResult) {
      return (
        <EnvironmentalImpactPage
          result={predictionResult}
          onBackToResults={() => handleNavigate('results')}
          onStartNewAnalysis={() => handleNavigate('explorer')}
        />
      );
    }

    return <LandingPage onEnterExplorer={() => handleNavigate('explorer')} />;
  };

  const content = (
    <div className="min-h-screen bg-[#060B16] text-slate-100">
      {quotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      <TopNavBar
        currentPage={currentPage}
        onNavigate={handleNavigate}
        hasAoi={Boolean(aoi)}
        hasPrediction={Boolean(predictionResult)}
      />

      {renderPage()}
    </div>
  );

  // Wrap entire app in APIProvider when Maps key is ready (or while key loads on landing page)
  if (mapsApiKey) {
    return (
      <APIProvider apiKey={mapsApiKey} language="en" region="US">
        {content}
      </APIProvider>
    );
  }

  if (!mapsKeyLoaded) {
    return content;
  }

  return (
    <APIProvider apiKey="" language="en" region="US">
      {content}
    </APIProvider>
  );
}
