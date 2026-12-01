import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  TerraDraw,
  TerraDrawPolygonMode,
  TerraDrawRectangleMode,
  TerraDrawSelectMode,
} from 'terra-draw';
import { TerraDrawGoogleMapsAdapter } from 'terra-draw-google-maps-adapter';
import {
  ArrowRight,
  Crosshair,
  Hexagon,
  Images,
  MapPin,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { LocationImageryPredictionPanel } from './LocationImageryPredictionPanel.tsx';
import {
  calculatePolygonAreaKm2,
  createBoundingBoxRing,
  formatCoordinates,
  getBoundsFromPolygon,
  parseCoordinateInput,
} from '../lib/geodesic.ts';
import type { AOISelection, GeoPoint, MapViewType } from '../lib/types.ts';

interface EarthExplorerPageProps {
  aoi: AOISelection | null;
  onSelectAoi: (aoi: AOISelection | null) => void;
  onContinue: () => void;
}

type DrawToolMode = 'point' | 'polygon' | 'rectangle';

interface ReverseGeoResult {
  name: string;
  formattedAddress: string;
  region: string;
  country: string;
}

async function reverseGeocodePoint(pt: GeoPoint): Promise<ReverseGeoResult> {
  try {
    const res = await fetch(`/api/geocode/reverse?lat=${pt.lat}&lng=${pt.lng}`);
    if (res.status === 429) {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
    if (res.ok) {
      return (await res.json()) as ReverseGeoResult;
    }
  } catch {
    // Fallback below
  }
  return {
    name: `Location (${pt.lat.toFixed(3)}, ${pt.lng.toFixed(3)})`,
    formattedAddress: `${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)}`,
    region: '',
    country: '',
  };
}

/**
 * Renders the currently active AOI boundary polygon when not actively drawing with Terra Draw.
 */
const AoiPolygonOverlay: React.FC<{ polygon: GeoPoint[]; visible: boolean }> = ({
  polygon,
  visible,
}) => {
  const map = useMap();
  const polyRef = useRef<google.maps.Polygon | null>(null);

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;
    if (polyRef.current) {
      polyRef.current.setMap(null);
      polyRef.current = null;
    }
    if (!visible || polygon.length < 3) return;

    const poly = new google.maps.Polygon({
      paths: polygon,
      strokeColor: '#22D3EE',
      strokeOpacity: 0.95,
      strokeWeight: 2.5,
      fillColor: '#06B6D4',
      fillOpacity: 0.16,
      clickable: false,
      map,
    });
    polyRef.current = poly;

    return () => {
      poly.setMap(null);
      polyRef.current = null;
    };
  }, [map, polygon, visible]);

  return null;
};

/**
 * Terra Draw integration following the deferred projection_changed initialization pattern.
 */
const TerraDrawManager: React.FC<{
  mode: DrawToolMode;
  clearSignal: number;
  onPolygonCompleted: (ring: GeoPoint[], drawMode: 'polygon' | 'rectangle') => void;
}> = ({ mode, clearSignal, onPolygonCompleted }) => {
  const map = useMap();
  const drawRef = useRef<TerraDraw | null>(null);
  const callbackRef = useRef(onPolygonCompleted);
  const modeRef = useRef(mode);

  useEffect(() => {
    callbackRef.current = onPolygonCompleted;
  }, [onPolygonCompleted]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;
    let cancelled = false;
    let listener: google.maps.MapsEventListener | null = null;

    const initialize = () => {
      if (cancelled || drawRef.current) return;
      try {
        const adapter = new TerraDrawGoogleMapsAdapter({
          map,
          lib: google.maps,
          coordinatePrecision: 9,
        });

        const instance = new TerraDraw({
          adapter,
          modes: [
            new TerraDrawPolygonMode(),
            new TerraDrawRectangleMode(),
            new TerraDrawSelectMode(),
          ],
        });

        instance.on('finish', (id) => {
          const snapshot = instance.getSnapshot();
          const feature = snapshot.find((f) => f.id === id);
          if (feature && feature.geometry.type === 'Polygon') {
            const rawCoords = feature.geometry.coordinates[0] ?? [];
            // Keep only the latest drawn feature
            for (const f of snapshot) {
              if (f.id !== id && f.id !== undefined) {
                try {
                  instance.removeFeatures([f.id]);
                } catch {
                  // ignore
                }
              }
            }
            const ring: GeoPoint[] = rawCoords
              .slice(0, rawCoords.length > 3 ? rawCoords.length - 1 : rawCoords.length)
              .map((coord: number[]) => ({ lat: Number(coord[1]), lng: Number(coord[0]) }));
            if (ring.length >= 3) {
              const kind = modeRef.current === 'rectangle' ? 'rectangle' : 'polygon';
              callbackRef.current(ring, kind);
            }
          }
        });

        instance.start();
        drawRef.current = instance;
        if (modeRef.current === 'polygon' || modeRef.current === 'rectangle') {
          instance.setMode(modeRef.current);
        } else {
          instance.setMode('select');
        }
      } catch (err) {
        console.warn('TerraDraw initialization deferred:', err);
      }
    };

    if (map.getProjection()) {
      initialize();
    } else {
      listener = map.addListener('projection_changed', () => {
        if (!map.getProjection()) return;
        listener?.remove();
        initialize();
      });
    }

    return () => {
      cancelled = true;
      listener?.remove();
      if (drawRef.current) {
        try {
          drawRef.current.stop();
        } catch {
          // ignore
        }
        drawRef.current = null;
      }
    };
  }, [map]);

  useEffect(() => {
    const draw = drawRef.current;
    if (!draw) return;
    try {
      if (mode === 'polygon' || mode === 'rectangle') {
        draw.setMode(mode);
      } else {
        draw.setMode('select');
      }
    } catch {
      // ignore
    }
  }, [mode]);

  useEffect(() => {
    const draw = drawRef.current;
    if (!draw || clearSignal === 0) return;
    try {
      draw.clear();
    } catch {
      // ignore
    }
  }, [clearSignal]);

  return null;
};

/**
 * Syncs programmatic camera fly-to actions on the Earth Explorer map.
 */
const CameraController: React.FC<{
  target: { center: GeoPoint; zoom: number; nonce: number } | null;
}> = ({ target }) => {
  const map = useMap();

  useEffect(() => {
    if (!map || !target) return;
    map.panTo(target.center);
    map.setZoom(target.zoom);
  }, [map, target]);

  return null;
};

export const EarthExplorerPage: React.FC<EarthExplorerPageProps> = ({
  aoi,
  onSelectAoi,
  onContinue,
}) => {
  const placesLib = useMapsLibrary('places');

  const [mapType, setMapType] = useState<MapViewType>('hybrid');
  const [drawMode, setDrawMode] = useState<DrawToolMode>('point');
  const [boxHalfKm, setBoxHalfKm] = useState<number>(4);
  const [clearSignal, setClearSignal] = useState(0);
  const [hasCustomDraw, setHasCustomDraw] = useState(false);

  const [searchInput, setSearchInput] = useState('');
  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const [fallbackResults, setFallbackResults] = useState<
    Array<{ name: string; formattedAddress: string; lat: number; lng: number; region: string; country: string }>
  >([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [isResolvingLocation, setIsResolvingLocation] = useState(false);
  const [cameraFly, setCameraFly] = useState<{ center: GeoPoint; zoom: number; nonce: number } | null>(null);
  const [showRefModal, setShowRefModal] = useState(false);

  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const searchWrapperRef = useRef<HTMLDivElement | null>(null);
  const suppressAutocompleteRef = useRef(false);

  // Close suggestions dropdown on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchWrapperRef.current && !searchWrapperRef.current.contains(e.target as Node)) {
        setSuggestions([]);
        setFallbackResults([]);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Fetch Places API (New) Autocomplete suggestions
  useEffect(() => {
    if (suppressAutocompleteRef.current) {
      suppressAutocompleteRef.current = false;
      setSuggestions([]);
      return;
    }

    const trimmed = searchInput.trim();
    if (!trimmed) {
      setSuggestions([]);
      setFallbackResults([]);
      return;
    }

    // If direct coordinates, skip Places Autocomplete
    if (parseCoordinateInput(trimmed)) {
      setSuggestions([]);
      return;
    }

    if (!placesLib) return;

    const timer = setTimeout(async () => {
      try {
        const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
        if (!sessionTokenRef.current) {
          sessionTokenRef.current = new AutocompleteSessionToken();
        }
        setIsSearching(true);
        const res = await AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: trimmed,
          sessionToken: sessionTokenRef.current,
        });
        setSuggestions(res.suggestions ?? []);
        setSearchError(null);
      } catch (err: unknown) {
        const msg = String(err);
        if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT') || msg.includes('429')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        setSuggestions([]);
      } finally {
        setIsSearching(false);
      }
    }, 220);

    return () => clearTimeout(timer);
  }, [placesLib, searchInput]);

  const applySelectedPoint = useCallback(
    async (
      pt: GeoPoint,
      presetMeta?: Partial<ReverseGeoResult>,
      mode: AOISelection['selectionMode'] = 'point',
      flyZoom = 12
    ) => {
      setHasCustomDraw(false);
      setClearSignal((n) => n + 1);
      setCameraFly({ center: pt, zoom: flyZoom, nonce: Date.now() });

      const ring = createBoundingBoxRing(pt, boxHalfKm);
      const areaKm2 = calculatePolygonAreaKm2(ring);
      const bounds = getBoundsFromPolygon(ring);

      // Optimistic selection before reverse geocode resolves
      onSelectAoi({
        name: presetMeta?.name || `Coordinates (${pt.lat.toFixed(3)}, ${pt.lng.toFixed(3)})`,
        formattedAddress: presetMeta?.formattedAddress || formatCoordinates(pt),
        country: presetMeta?.country || '',
        region: presetMeta?.region || '',
        center: pt,
        polygon: ring,
        bounds,
        areaKm2,
        selectionMode: mode,
      });

      if (!presetMeta?.name || !presetMeta?.country) {
        setIsResolvingLocation(true);
        const geo = await reverseGeocodePoint(pt);
        setIsResolvingLocation(false);
        onSelectAoi({
          name: presetMeta?.name || geo.name,
          formattedAddress: presetMeta?.formattedAddress || geo.formattedAddress,
          country: presetMeta?.country || geo.country,
          region: presetMeta?.region || geo.region,
          center: pt,
          polygon: ring,
          bounds,
          areaKm2,
          selectionMode: mode,
        });
      }
    },
    [boxHalfKm, onSelectAoi]
  );

  const handleSuggestionClick = async (suggestion: google.maps.places.AutocompleteSuggestion) => {
    if (!suggestion.placePrediction) return;
    try {
      const place = suggestion.placePrediction.toPlace();
      await place.fetchFields({
        fields: ['displayName', 'formattedAddress', 'location', 'addressComponents'],
      });
      sessionTokenRef.current = null;
      setSuggestions([]);
      setFallbackResults([]);

      const loc = place.location;
      if (!loc) return;
      const pt = { lat: loc.lat(), lng: loc.lng() };

      let country = '';
      let region = '';
      for (const comp of place.addressComponents ?? []) {
        if (comp.types.includes('country')) country = comp.longText ?? '';
        if (comp.types.includes('administrative_area_level_1')) region = comp.longText ?? '';
      }

      const label = place.displayName || suggestion.placePrediction.text.text;
      suppressAutocompleteRef.current = true;
      setSearchInput(label);
      await applySelectedPoint(
        pt,
        {
          name: label,
          formattedAddress: place.formattedAddress ?? label,
          country,
          region,
        },
        'search',
        12
      );
    } catch (err: unknown) {
      const msg = String(err);
      if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT') || msg.includes('429')) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      setSearchError('Could not load details for the selected place.');
    }
  };

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchInput.trim();
    if (!trimmed) return;
    suppressAutocompleteRef.current = true;
    setSearchError(null);
    setSuggestions([]);
    setFallbackResults([]);

    const coord = parseCoordinateInput(trimmed);
    if (coord) {
      setSuggestions([]);
      setFallbackResults([]);
      await applySelectedPoint(coord, undefined, 'search', 12);
      return;
    }

    if (suggestions.length > 0) {
      await handleSuggestionClick(suggestions[0]);
      return;
    }

    setIsSearching(true);
    try {
      const res = await fetch(`/api/geocode/search?q=${encodeURIComponent(trimmed)}`);
      if (res.status === 429) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      if (res.ok) {
        const data = (await res.json()) as {
          results: Array<{
            name: string;
            formattedAddress: string;
            lat: number;
            lng: number;
            region: string;
            country: string;
          }>;
        };
        if (data.results.length > 0) {
          const top = data.results[0];
          setFallbackResults(data.results.slice(1));
          await applySelectedPoint(
            { lat: top.lat, lng: top.lng },
            {
              name: top.name,
              formattedAddress: top.formattedAddress,
              region: top.region,
              country: top.country,
            },
            'search',
            12
          );
        } else {
          setSearchError('No matching location found. Try another city, village, or lat, lng coordinates.');
        }
      }
    } catch {
      setSearchError('Location search failed. Check network connection.');
    } finally {
      setIsSearching(false);
    }
  };

  const handlePolygonCompleted = useCallback(
    async (ring: GeoPoint[], mode: 'polygon' | 'rectangle') => {
      setHasCustomDraw(true);
      setDrawMode('point');
      const areaKm2 = calculatePolygonAreaKm2(ring);
      const bounds = getBoundsFromPolygon(ring);
      const center = {
        lat: (bounds.north + bounds.south) / 2,
        lng: (bounds.east + bounds.west) / 2,
      };

      onSelectAoi({
        name: `Custom AOI (${center.lat.toFixed(3)}, ${center.lng.toFixed(3)})`,
        formattedAddress: formatCoordinates(center),
        country: '',
        region: '',
        center,
        polygon: ring,
        bounds,
        areaKm2,
        selectionMode: mode,
      });

      setIsResolvingLocation(true);
      const geo = await reverseGeocodePoint(center);
      setIsResolvingLocation(false);
      onSelectAoi({
        name: geo.name,
        formattedAddress: geo.formattedAddress,
        country: geo.country,
        region: geo.region,
        center,
        polygon: ring,
        bounds,
        areaKm2,
        selectionMode: mode,
      });
    },
    [onSelectAoi]
  );

  const handleBoxSpanChange = (halfKm: number) => {
    setBoxHalfKm(halfKm);
    if (!aoi) return;
    setHasCustomDraw(false);
    setClearSignal((n) => n + 1);
    const ring = createBoundingBoxRing(aoi.center, halfKm);
    onSelectAoi({
      ...aoi,
      polygon: ring,
      bounds: getBoundsFromPolygon(ring),
      areaKm2: calculatePolygonAreaKm2(ring),
      selectionMode: 'rectangle',
    });
  };

  const handleResetSelection = () => {
    setHasCustomDraw(false);
    setClearSignal((n) => n + 1);
    setDrawMode('point');
    onSelectAoi(null);
  };

  return (
    <main className="mx-auto max-w-[1440px] px-4 sm:px-6 py-5">
      {/* Top Workspace Control Ribbon */}
      <div className="mb-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-100">
            Earth Explorer
          </h1>
          <p className="text-xs sm:text-sm text-slate-400">
            Search any village, city, or coordinates worldwide, click on the map, or draw an Area of Interest polygon.
          </p>
        </div>

        {/* Worldwide Search Form */}
        <div ref={searchWrapperRef} className="relative w-full lg:w-[480px]">
          <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => {
                  suppressAutocompleteRef.current = false;
                  setSearchInput(e.target.value);
                }}
                aria-label="Search worldwide location or coordinates"
                placeholder="Search city, village, country, or lat, lng..."
                className="w-full rounded-lg border border-slate-700 bg-[#0B1324] py-2.5 pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={isSearching}
              className="rounded-lg bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isSearching ? 'Locating...' : 'Search'}
            </button>
          </form>

          {/* Autocomplete Dropdown */}
          {suggestions.length > 0 && (
            <ul
              role="listbox"
              aria-label="Location suggestions"
              className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-lg border border-slate-700 bg-[#0B1324] shadow-xl divide-y divide-slate-800"
            >
              {suggestions.map((s, idx) => (
                <li key={idx}>
                  <button
                    type="button"
                    onClick={() => void handleSuggestionClick(s)}
                    className="flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left text-sm text-slate-200 hover:bg-slate-800/80 transition-colors cursor-pointer"
                  >
                    <MapPin className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
                    <span className="truncate">{s.placePrediction?.text.text}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {fallbackResults.length > 0 && suggestions.length === 0 && (
            <ul className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-700 bg-[#0B1324] shadow-xl divide-y divide-slate-800">
              {fallbackResults.map((item, idx) => (
                <li key={idx}>
                  <button
                    type="button"
                    onClick={() => {
                      suppressAutocompleteRef.current = true;
                      setSearchInput(item.name || item.formattedAddress);
                      setFallbackResults([]);
                      void applySelectedPoint(
                        { lat: item.lat, lng: item.lng },
                        {
                          name: item.name,
                          formattedAddress: item.formattedAddress,
                          region: item.region,
                          country: item.country,
                        },
                        'search',
                        12
                      );
                    }}
                    className="flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left text-xs text-slate-200 hover:bg-slate-800/80 cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5 text-cyan-400 mt-0.5 shrink-0" />
                    <span className="truncate">{item.formattedAddress}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {searchError && (
        <div role="alert" className="mb-3 rounded-lg border border-amber-500/40 bg-amber-950/30 px-4 py-2 text-xs text-amber-200">
          {searchError}
        </div>
      )}

      {/* Main Interactive Map + Inspector Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Map Stage (9 cols) */}
        <div className="lg:col-span-9 flex flex-col">
          {/* Map Toolbar */}
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#0B1324] px-3 py-2">
            {/* Map View Switcher */}
            <div className="flex items-center gap-1" role="group" aria-label="Map layer view">
              {(['hybrid', 'satellite', 'roadmap', 'terrain'] as MapViewType[]).map((view) => (
                <button
                  key={view}
                  type="button"
                  onClick={() => setMapType(view)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    mapType === view
                      ? 'bg-cyan-500 text-slate-950 font-semibold'
                      : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {view}
                </button>
              ))}
            </div>

            {/* AOI Selection Tools */}
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Area of Interest tools">
              <button
                type="button"
                onClick={() => setDrawMode('point')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  drawMode === 'point'
                    ? 'bg-teal-500/20 text-teal-300 border border-teal-500/40'
                    : 'text-slate-300 hover:bg-slate-800 border border-transparent'
                }`}
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>Click Location</span>
              </button>
              <button
                type="button"
                onClick={() => setDrawMode('polygon')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  drawMode === 'polygon'
                    ? 'bg-teal-500/20 text-teal-300 border border-teal-500/40'
                    : 'text-slate-300 hover:bg-slate-800 border border-transparent'
                }`}
              >
                <Hexagon className="w-3.5 h-3.5" />
                <span>Draw Polygon</span>
              </button>
              <button
                type="button"
                onClick={() => setDrawMode('rectangle')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  drawMode === 'rectangle'
                    ? 'bg-teal-500/20 text-teal-300 border border-teal-500/40'
                    : 'text-slate-300 hover:bg-slate-800 border border-transparent'
                }`}
              >
                <Square className="w-3.5 h-3.5" />
                <span>Draw Rectangle</span>
              </button>
              {aoi && (
                <button
                  type="button"
                  onClick={handleResetSelection}
                  className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-950/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
              )}
            </div>
          </div>

          {drawMode !== 'point' && (
            <div className="mb-2 rounded-lg border border-cyan-500/30 bg-cyan-950/30 px-3.5 py-2 text-xs text-cyan-200">
              {drawMode === 'polygon'
                ? 'Polygon AOI mode active: Click vertices on the map to outline your study area, then double-click or click the starting vertex to finish.'
                : 'Rectangle AOI mode active: Click two opposite corners on the map to define your rectangular study boundary.'}
            </div>
          )}

          {/* Explicit sized map container (CF2) */}
          <div
            data-testid="earth-explorer-map"
            className="relative w-full h-[540px] lg:h-[620px] rounded-xl border border-slate-800 overflow-hidden bg-[#0A1120]"
          >
            <GoogleMap
              mapId="DEMO_MAP_ID"
              defaultCenter={aoi?.center ?? { lat: 20, lng: 10 }}
              defaultZoom={aoi ? 11 : 2.5}
              mapTypeId={mapType}
              gestureHandling="greedy"
              streetViewControl={false}
              mapTypeControl={false}
              fullscreenControl={true}
              zoomControl={true}
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              onClick={(ev) => {
                if (drawMode !== 'point') return;
                const latLng = ev.detail?.latLng;
                if (!latLng) return;
                void applySelectedPoint({ lat: latLng.lat, lng: latLng.lng }, undefined, 'point', 12);
              }}
              style={{ width: '100%', height: '100%' }}
            >
              <CameraController target={cameraFly} />
              <TerraDrawManager
                mode={drawMode}
                clearSignal={clearSignal}
                onPolygonCompleted={(ring, mode) => void handlePolygonCompleted(ring, mode)}
              />
              <AoiPolygonOverlay polygon={aoi?.polygon ?? []} visible={!hasCustomDraw} />
              {aoi && (
                <AdvancedMarker position={aoi.center} title={aoi.name}>
                  <Pin background="#06B6D4" borderColor="#083344" glyphColor="#060B16" />
                </AdvancedMarker>
              )}
            </GoogleMap>
          </div>
        </div>

        {/* Right Inspector Panel (3 cols) */}
        <aside className="lg:col-span-3 flex flex-col justify-between rounded-xl border border-slate-800 bg-[#0B1324] p-5">
          <div>
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h2 className="font-display text-base font-semibold text-slate-100">
                Selected Area Details
              </h2>
              <span className="text-xs font-mono text-cyan-400 capitalize">{mapType}</span>
            </div>

            {!aoi ? (
              <div className="py-10 text-center">
                <MapPin className="mx-auto w-8 h-8 text-slate-600" />
                <p className="mt-3 text-sm font-medium text-slate-300">
                  No location selected yet
                </p>
                <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                  Click anywhere on Earth, search for a village or city above, or draw a polygon/rectangle AOI to begin.
                </p>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                <div>
                  <div className="text-xs font-mono text-slate-400">Location Name</div>
                  <div className="mt-0.5 text-base font-semibold text-slate-100">
                    {isResolvingLocation ? 'Resolving place name...' : aoi.name}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-400 leading-snug">
                    {aoi.formattedAddress}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800/80">
                  <div>
                    <div className="text-xs font-mono text-slate-400">Country</div>
                    <div className="mt-0.5 text-sm font-medium text-slate-200">
                      {aoi.country || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-mono text-slate-400">Region</div>
                    <div className="mt-0.5 text-sm font-medium text-slate-200">
                      {aoi.region || '—'}
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-800/80">
                  <div className="text-xs font-mono text-slate-400">Coordinates</div>
                  <div className="mt-0.5 text-sm font-mono text-cyan-300">
                    {formatCoordinates(aoi.center)}
                  </div>
                  <div className="mt-0.5 text-xs font-mono text-slate-400">
                    {aoi.center.lat.toFixed(5)}, {aoi.center.lng.toFixed(5)}
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-800/80">
                  <div className="text-xs font-mono text-slate-400">Selected Geographical Area</div>
                  <div className="mt-0.5 text-xl font-bold font-mono text-emerald-300">
                    {aoi.areaKm2.toFixed(2)}{' '}
                    <span className="text-xs font-normal text-slate-400">km²</span>
                  </div>
                  <div className="mt-1 text-xs text-slate-400">
                    Mode: <span className="capitalize text-slate-200">{aoi.selectionMode}</span> ·{' '}
                    {aoi.polygon.length} boundary vertices
                  </div>
                </div>

                {!hasCustomDraw && (
                  <div className="pt-2 border-t border-slate-800/80">
                    <div className="text-xs font-mono text-slate-400 mb-2">
                      Quick AOI Span Radius
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {[2, 4, 8].map((km) => (
                        <button
                          key={km}
                          type="button"
                          onClick={() => handleBoxSpanChange(km)}
                          className={`rounded-md py-1.5 text-xs font-mono transition-colors cursor-pointer ${
                            boxHalfKm === km
                              ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/50'
                              : 'border border-slate-700 text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          {km * 2}×{km * 2} km
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-800/80">
                  <div className="text-xs font-mono text-slate-400">Current Map View</div>
                  <div className="mt-0.5 text-sm font-medium capitalize text-slate-200">
                    {mapType === 'hybrid'
                      ? 'Hybrid Satellite (Roads & Labels)'
                      : mapType === 'satellite'
                        ? 'Pure Satellite Imagery'
                        : mapType}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="mt-6 pt-4 border-t border-slate-800 space-y-2.5">
            <button
              type="button"
              disabled={!aoi}
              onClick={onContinue}
              data-testid="continue-to-prediction-btn"
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-cyan-500 to-emerald-500 px-4 py-3 text-sm font-bold text-slate-950 hover:from-cyan-400 hover:to-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer whitespace-nowrap"
            >
              <span>CONTINUE TO PREDICTION</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={!aoi}
              onClick={() => setShowRefModal(true)}
              data-testid="open-ref-image-prediction-btn"
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-[#060B16] px-4 py-2 text-xs font-medium text-cyan-300 hover:border-cyan-400/50 hover:bg-slate-800/80 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <Images className="w-3.5 h-3.5" />
              <span>{aoi ? `Multi-Epoch Imagery (${aoi.name})` : 'Select Place for Multi-Epoch Preview'}</span>
            </button>
          </div>
        </aside>
      </div>

      {showRefModal && aoi && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Multi-epoch satellite imagery prediction for ${aoi.name}`}
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/90 p-4 sm:p-6"
        >
          <div className="w-full max-w-[1200px] my-4">
            <div className="mb-2 flex justify-end">
              <button
                type="button"
                onClick={() => setShowRefModal(false)}
                aria-label="Close multi-epoch imagery preview"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0B1324] px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Close Preview</span>
              </button>
            </div>
            <LocationImageryPredictionPanel aoi={aoi} baselineYear={2016} defaultTargetYear={2032} />
          </div>
        </div>
      )}
    </main>
  );
};

