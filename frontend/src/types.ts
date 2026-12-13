export type RiskLevel = 'low' | 'moderate' | 'high' | 'severe' | 'no_travel';

export interface Weather {
  wind_mph: number;
  rain_in_hr: number;
  snow_in_hr: number;
}

export interface Risk {
  level: RiskLevel;
  score: number;
  drivers: Array<'wind' | 'rain' | 'snow'>;
  components: Record<'wind' | 'rain' | 'snow', RiskLevel>;
}

export interface Checkpoint {
  mile: number;
  lon: number;
  lat: number;
  eta: string;
  weather: Weather;
  risk: Risk;
}

export interface RouteSummary {
  miles_by_risk: Record<RiskLevel, number>;
  severe_miles: number;
  high_miles: number;
  average_risk: number;
  no_travel: boolean;
  duration_minutes: number;
}

export interface RoutePlan {
  id: string;
  name: string;
  distance_miles: number;
  duration_minutes: number;
  arrival_at: string;
  geometry: [number, number][];
  checkpoints: Checkpoint[];
  summary: RouteSummary;
  recommended: boolean;
}

export interface PlanResponse {
  mode: 'live' | 'demo';
  generated_at: string;
  origin: { label: string; lat: number; lon: number };
  destination: { label: string; lat: number; lon: number };
  departure_at: string;
  load_lbs: number;
  checkpoint_miles: 10 | 25 | 50;
  routes: RoutePlan[];
  recommended_route_id: string | null;
  recommendation_reason: string;
  heatmap: { base_time: string; frames: { hour: number; points: [number, number, number][] }[] };
  notice: string | null;
}

export interface PlanRequest {
  origin: string;
  destination: string;
  departure_at: string;
  load_lbs: number;
  checkpoint_miles: 10 | 25 | 50;
  mode: 'live' | 'demo';
}

