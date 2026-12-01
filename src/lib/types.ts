export type AppPage = 'landing' | 'explorer' | 'configure' | 'results' | 'impact';

export type MapViewType = 'hybrid' | 'satellite' | 'roadmap' | 'terrain';

export type PredictionCategoryId =
  | 'deforestation_vegetation'
  | 'flood_risk'
  | 'water_body'
  | 'land_transformation'
  | 'urban_expansion'
  | 'agricultural_land';

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface GeoBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface AOISelection {
  name: string;
  formattedAddress: string;
  country: string;
  region: string;
  center: GeoPoint;
  polygon: GeoPoint[];
  bounds: GeoBounds;
  areaKm2: number;
  selectionMode: 'point' | 'polygon' | 'rectangle' | 'search';
}

export interface SatelliteFeatureSignals {
  urbanCount: number;
  agricultureCount: number;
  forestCount: number;
  waterCount: number;
  barrenCount: number;
  buildingCount: number;
  waterPoints: GeoPoint[];
  urbanPoints: GeoPoint[];
  forestPoints: GeoPoint[];
  agriculturePoints: GeoPoint[];
}

export interface SatelliteAvailability {
  latestObservationDate: string;
  sensor: string;
  cloudCoverPct: number;
  spatialResolutionMeters: number;
  availableBaselineYears: number[];
  recommendedBaselineYear: number;
  dataStatus: 'READY' | 'INSUFFICIENT_HISTORICAL_DATA';
  statusReason: string;
  elevationMinM: number;
  elevationMaxM: number;
  elevationMeanM: number;
  elevationGrid: number[]; // 5x5 sampled elevation grid (row-major north->south, west->east)
  annualRainfallMm: number;
  meanTempC: number;
  soilMoistureIndex: number;
  osmSignals: SatelliteFeatureSignals;
  dataSources: string[];
}

// 0: Urban/Built-up, 1: Agricultural, 2: Forest/Vegetation, 3: Water, 4: Barren
export type LandCoverCode = 0 | 1 | 2 | 3 | 4;

// 0: No Change, 1: Urban Expansion, 2: Vegetation Loss, 3: Vegetation Growth, 4: Agricultural Conversion, 5: Water Change, 6: Flood-Susceptible Lowland
export type ChangeCode = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface LandClassStat {
  code: LandCoverCode;
  label: string;
  color: string;
  areaKm2: number;
  percentage: number;
}

export interface ChangeClassStat {
  code: ChangeCode;
  label: string;
  color: string;
  areaKm2: number;
  percentage: number;
}

export interface EpochResult {
  year: number;
  label: string;
  grid: number[]; // gridSize x gridSize flattened, -1 outside polygon
  stats: LandClassStat[];
}

export interface TransitionRecord {
  fromCode: LandCoverCode;
  toCode: LandCoverCode;
  fromLabel: string;
  toLabel: string;
  areaKm2: number;
  percentageOfAoi: number;
  dominantQuadrant: string;
}

export interface QuadrantHotspot {
  quadrant: 'North-West' | 'North-East' | 'South-West' | 'South-East';
  changedAreaKm2: number;
  changeRatePct: number;
  primaryDriver: string;
  meanElevationM: number;
}

export interface FloodSusceptibilityMetrics {
  enabled: boolean;
  lowLyingAreaKm2: number;
  lowLyingPct: number;
  highSusceptibilityKm2: number;
  highSusceptibilityPct: number;
  annualRainfallMm: number;
  meanElevationM: number;
  scenarioNote: string;
}

export interface AINarrativeReport {
  status: 'ok' | 'unavailable' | 'error';
  errorMessage?: string;
  modelName?: string;
  locationAlertTitle: string;
  locationAlertBullets: string[];
  environmentalImpactSummary: string;
  impactFactors: {
    title: string;
    severity: 'High' | 'Moderate' | 'Low';
    detail: string;
  }[];
  areasRequiringAttention: {
    zone: string;
    issue: string;
    metric: string;
  }[];
  sustainablePlanningActions: string[];
  environmentalProtectionRecommendations: string[];
}

export interface PredictionResult {
  id: string;
  createdAt: string;
  aoi: AOISelection;
  baselineYear: number;
  latestObservationDate: string;
  targetYear: number;
  categories: PredictionCategoryId[];
  gridSize: number;
  modelMethod: string;
  baseline: EpochResult;
  current: EpochResult;
  future: EpochResult;
  differenceGrid: number[]; // ChangeCode or -1 outside AOI
  changeStats: ChangeClassStat[];
  transitions: TransitionRecord[];
  quadrantHotspots: QuadrantHotspot[];
  floodMetrics: FloodSusceptibilityMetrics;
  aiReport: AINarrativeReport;
}
