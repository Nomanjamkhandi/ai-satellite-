import React, { useEffect, useMemo, useRef } from 'react';
import { useMap } from '@vis.gl/react-google-maps';
import { CHANGE_CATEGORY_META, LAND_COVER_META } from '../lib/caMarkov.ts';
import type { ChangeCode, GeoBounds, GeoPoint, LandCoverCode } from '../lib/types.ts';

interface RasterOverlayProps {
  grid: number[];
  gridSize: number;
  bounds: GeoBounds;
  polygon: GeoPoint[];
  mode: 'landcover' | 'difference';
  opacity: number;
}

export function renderGridToDataUrl(
  grid: number[],
  gridSize: number,
  mode: 'landcover' | 'difference'
): string {
  if (typeof document === 'undefined') return '';
  const scale = 6;
  const canvas = document.createElement('canvas');
  canvas.width = gridSize * scale;
  canvas.height = gridSize * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      const val = grid[r * gridSize + c];
      if (val < 0) continue;

      let color = '#000000';
      if (mode === 'landcover') {
        color = LAND_COVER_META[val as LandCoverCode]?.color ?? '#64748B';
      } else {
        if (val === 0) {
          // Subtle neutral tint for unchanged pixels so changed hotspots stand out cleanly
          ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
          ctx.fillRect(c * scale, r * scale, scale, scale);
          continue;
        }
        color = CHANGE_CATEGORY_META[val as ChangeCode]?.color ?? '#EF4444';
      }

      ctx.fillStyle = color;
      ctx.fillRect(c * scale, r * scale, scale, scale);
    }
  }

  return canvas.toDataURL('image/png');
}

/**
 * Renders a georeferenced GroundOverlay and exact AOI boundary Polygon on a Google Map instance.
 */
export const MapGeoOverlay: React.FC<RasterOverlayProps> = ({
  grid,
  gridSize,
  bounds,
  polygon,
  mode,
  opacity,
}) => {
  const map = useMap();
  const overlayRef = useRef<google.maps.GroundOverlay | null>(null);
  const polyRef = useRef<google.maps.Polygon | null>(null);

  const dataUrl = useMemo(
    () => renderGridToDataUrl(grid, gridSize, mode),
    [grid, gridSize, mode]
  );

  useEffect(() => {
    if (!map || !dataUrl || typeof google === 'undefined' || !google.maps) return;

    let cancelled = false;
    let idleListener: google.maps.MapsEventListener | null = null;

    const attachOverlay = () => {
      if (cancelled) return;
      const gBounds = new google.maps.LatLngBounds(
        { lat: bounds.south, lng: bounds.west },
        { lat: bounds.north, lng: bounds.east }
      );

      if (overlayRef.current) {
        try {
          overlayRef.current.setMap(null);
        } catch {
          // ignore already disposed map
        }
      }

      const overlay = new google.maps.GroundOverlay(dataUrl, gBounds, {
        opacity,
        clickable: false,
      });
      overlay.setMap(map);
      overlayRef.current = overlay;
    };

    if (map.getProjection()) {
      attachOverlay();
    } else {
      idleListener = google.maps.event.addListenerOnce(map, 'projection_changed', attachOverlay);
    }

    return () => {
      cancelled = true;
      if (idleListener) {
        google.maps.event.removeListener(idleListener);
      }
      if (overlayRef.current) {
        try {
          overlayRef.current.setMap(null);
        } catch {
          // ignore map teardown race
        }
        overlayRef.current = null;
      }
    };
  }, [map, dataUrl, bounds]);

  useEffect(() => {
    if (overlayRef.current) {
      try {
        overlayRef.current.setOpacity(opacity);
      } catch {
        // ignore if unmounting
      }
    }
  }, [opacity]);

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps || polygon.length < 3) return;

    let cancelled = false;
    let idleListener: google.maps.MapsEventListener | null = null;

    const attachPolygon = () => {
      if (cancelled) return;
      if (polyRef.current) {
        try {
          polyRef.current.setMap(null);
        } catch {
          // ignore
        }
      }

      const gPoly = new google.maps.Polygon({
        paths: polygon,
        strokeColor: '#22D3EE',
        strokeOpacity: 0.95,
        strokeWeight: 2,
        fillOpacity: 0,
        clickable: false,
        map,
      });
      polyRef.current = gPoly;
    };

    if (map.getProjection()) {
      attachPolygon();
    } else {
      idleListener = google.maps.event.addListenerOnce(map, 'projection_changed', attachPolygon);
    }

    return () => {
      cancelled = true;
      if (idleListener) {
        google.maps.event.removeListener(idleListener);
      }
      if (polyRef.current) {
        try {
          polyRef.current.setMap(null);
        } catch {
          // ignore map teardown race
        }
        polyRef.current = null;
      }
    };
  }, [map, polygon]);

  return null;
};

/**
 * Fallback/auxiliary canvas component for environments or initial paint where map tiles are loading.
 */
export const StaticRasterPreview: React.FC<{
  grid: number[];
  gridSize: number;
  mode: 'landcover' | 'difference';
  className?: string;
}> = ({ grid, gridSize, mode, className }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const scale = 6;
    canvas.width = gridSize * scale;
    canvas.height = gridSize * scale;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (let r = 0; r < gridSize; r++) {
      for (let c = 0; c < gridSize; c++) {
        const val = grid[r * gridSize + c];
        if (val < 0) continue;
        if (mode === 'landcover') {
          ctx.fillStyle = LAND_COVER_META[val as LandCoverCode]?.color ?? '#64748B';
        } else {
          ctx.fillStyle =
            val === 0
              ? 'rgba(30, 41, 59, 0.45)'
              : CHANGE_CATEGORY_META[val as ChangeCode]?.color ?? '#EF4444';
        }
        ctx.fillRect(c * scale, r * scale, scale, scale);
      }
    }
  }, [grid, gridSize, mode]);

  return <canvas ref={canvasRef} className={className} />;
};
