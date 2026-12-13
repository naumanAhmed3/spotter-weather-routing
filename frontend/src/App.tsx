import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Alert, Button, CircularProgress, Slider, Switch, TextField, ToggleButton, ToggleButtonGroup,
} from '@mui/material';
import {
  ArrowRight, Clock3, CloudSun, Droplets, MapPin, Navigation2, RotateCcw,
  Snowflake, Wind,
} from 'lucide-react';
import { createPlan, getStatus } from './api';
import type { Checkpoint, PlanRequest, PlanResponse, RiskLevel, RoutePlan } from './types';

const MapPanel = lazy(() => import('./MapPanel'));

const RISK_LABELS: Record<RiskLevel, string> = {
  low: 'Low', moderate: 'Moderate', high: 'High', severe: 'Severe', no_travel: 'No travel',
};
const RISK_ORDER: RiskLevel[] = ['low', 'moderate', 'high', 'severe', 'no_travel'];

function localDateTime(date: Date) {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
}

function initialDeparture() {
  const date = new Date(Date.now() + 2 * 60 * 60 * 1000);
  date.setMinutes(0, 0, 0);
  return localDateTime(date);
}

function formatDuration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return `${hours}h ${String(remainder).padStart(2, '0')}m`;
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value));
}

function shortPlace(label: string) {
  return label.split(',')[0];
}

function riskClass(level: RiskLevel) {
  return `risk-${level.replace('_', '-')}`;
}

function highestRiskCheckpoint(route: RoutePlan | undefined) {
  return route?.checkpoints.reduce<Checkpoint | null>(
    (worst, point) => !worst || point.risk.score > worst.risk.score ? point : worst,
    null,
  ) ?? null;
}

function RouteCard({ route, active, onSelect }: { route: RoutePlan; active: boolean; onSelect: () => void }) {
  const status = route.summary.no_travel ? 'No travel' : route.recommended ? 'Recommended' : 'Alternative';
  return (
    <button type="button" className={`route-card ${active ? 'route-card-active' : ''}`} onClick={onSelect}>
      <span className="route-card-top">
        <span className="route-name">{route.name}</span>
        <span className={`route-status ${route.summary.no_travel ? 'status-blocked' : route.recommended ? 'status-recommended' : ''}`}>{status}</span>
      </span>
      <span className="route-card-metrics">
        <span><strong>{route.distance_miles.toLocaleString()}</strong><small>miles</small></span>
        <span><strong>{formatDuration(route.duration_minutes)}</strong><small>drive</small></span>
        <span><strong>{route.checkpoints.length}</strong><small>checks</small></span>
      </span>
      <span className="risk-track" aria-label="Route miles by weather risk">
        {RISK_ORDER.map((level) => {
          const miles = route.summary.miles_by_risk[level];
          return miles > 0 ? <span key={level} className={riskClass(level)} style={{ width: `${(miles / route.distance_miles) * 100}%` }} /> : null;
        })}
      </span>
      <span className="route-card-bottom">
        <span><i className="risk-dot risk-severe" /> {route.summary.severe_miles} severe mi</span>
        <span><i className="risk-dot risk-high" /> {route.summary.high_miles} high mi</span>
        <ArrowRight size={16} aria-hidden="true" />
      </span>
    </button>
  );
}

export default function App() {
  const [origin, setOrigin] = useState('Kansas City, MO');
  const [destination, setDestination] = useState('Denver, CO');
  const [departure, setDeparture] = useState(initialDeparture);
  const [loadLbs, setLoadLbs] = useState(28_000);
  const [spacing, setSpacing] = useState<10 | 25 | 50>(25);
  const [liveEnabled, setLiveEnabled] = useState(false);
  const [mode, setMode] = useState<'live' | 'demo'>('demo');
  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [selectedCheckpoint, setSelectedCheckpoint] = useState<Checkpoint | null>(null);
  const [heatHour, setHeatHour] = useState(0);
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const makePayload = (requestedMode: 'live' | 'demo'): PlanRequest => {
    const date = new Date(departure);
    if (Number.isNaN(date.getTime())) throw new Error('Enter a valid departure date and time.');
    return {
      origin: requestedMode === 'demo' ? 'Kansas City, MO' : origin.trim(),
      destination: requestedMode === 'demo' ? 'Denver, CO' : destination.trim(),
      departure_at: date.toISOString(), load_lbs: loadLbs,
      checkpoint_miles: spacing, mode: requestedMode,
    };
  };

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    const sample: PlanRequest = {
      origin: 'Kansas City, MO', destination: 'Denver, CO',
      departure_at: new Date(initialDeparture()).toISOString(),
      load_lbs: 28_000, checkpoint_miles: 25, mode: 'demo',
    };
    Promise.allSettled([getStatus(controller.signal), createPlan(sample, controller.signal)]).then(([statusResult, planResult]) => {
      if (controller.signal.aborted) return;
      if (statusResult.status === 'fulfilled') setLiveEnabled(statusResult.value.live_enabled);
      if (planResult.status === 'fulfilled') {
        setPlan(planResult.value);
        setSelectedRouteId(planResult.value.recommended_route_id ?? planResult.value.routes[0]?.id ?? null);
      } else {
        setError('Could not load the sample trip. Check the Django API and try again.');
      }
      setLoading(false);
    });
    return () => controller.abort();
  }, []);

  const selectedRoute = useMemo(() => plan?.routes.find((route) => route.id === selectedRouteId), [plan, selectedRouteId]);
  const detailCheckpoint = selectedCheckpoint ?? highestRiskCheckpoint(selectedRoute);
  const recommendedRoute = plan?.routes.find((route) => route.id === plan.recommended_route_id);
  const currentHeatTime = plan ? new Date(new Date(plan.heatmap.base_time).getTime() + heatHour * 3_600_000).toISOString() : null;

  async function submit(requestedMode: 'live' | 'demo') {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const result = await createPlan(makePayload(requestedMode), controller.signal);
      if (controller.signal.aborted) return;
      setPlan(result);
      setSelectedRouteId(result.recommended_route_id ?? result.routes[0]?.id ?? null);
      setSelectedCheckpoint(null);
      setHeatHour(0);
    } catch (caught) {
      if (controller.signal.aborted) return;
      setError(caught instanceof Error ? caught.message : 'Could not compare routes.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit(mode);
  }

  function selectMode(nextMode: 'live' | 'demo') {
    setMode(nextMode);
    setError(null);
    if (nextMode === 'demo') {
      setOrigin('Kansas City, MO');
      setDestination('Denver, CO');
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark"><Navigation2 size={19} strokeWidth={2.4} /></span><span>Route desk<small>WEATHER PLANNING</small></span></div>
        <div className="sidebar-rule" />
        <div className="sidebar-heading"><span className="eyebrow">TRIP SETUP</span><h1>Plan a trip</h1><p>Compare the weather each route meets at the time the truck gets there.</p></div>

        {liveEnabled ? (
          <div className="mode-switch" role="group" aria-label="Trip data source">
            <button type="button" className={mode === 'demo' ? 'mode-active' : ''} onClick={() => selectMode('demo')}>Sample trip</button>
            <button type="button" className={mode === 'live' ? 'mode-active' : ''} onClick={() => selectMode('live')}>Live trip</button>
          </div>
        ) : <div className="sample-note"><span className="sample-note-dot" />Sample route data <span>·</span> Kansas City to Denver</div>}

        <form className="trip-form" onSubmit={handleSubmit}>
          <div className="field-pair">
            <TextField label="Origin" value={origin} onChange={(event) => setOrigin(event.target.value)} disabled={mode === 'demo'} required inputProps={{ maxLength: 200 }} />
            <span className="field-connector" aria-hidden="true" />
            <TextField label="Destination" value={destination} onChange={(event) => setDestination(event.target.value)} disabled={mode === 'demo'} required inputProps={{ maxLength: 200 }} />
          </div>
          <div className="form-row">
            <TextField label="Departure" type="datetime-local" value={departure} onChange={(event) => setDeparture(event.target.value)} required InputLabelProps={{ shrink: true }} />
            <span className="field-help">Time shown in your device’s local time zone.</span>
          </div>
          <div className="form-row">
            <TextField label="Load weight" type="number" value={loadLbs} onChange={(event) => setLoadLbs(Number(event.target.value))} required inputProps={{ min: 0, max: 80000, step: 1000 }} InputProps={{ endAdornment: <span className="unit-label">lb</span> }} />
            <span className="field-help">Load weight changes the wind risk thresholds.</span>
          </div>
          <div className="form-row spacing-row">
            <div className="form-label">Weather checkpoints <span>every</span></div>
            <ToggleButtonGroup exclusive value={spacing} onChange={(_event, value: 10 | 25 | 50 | null) => { if (value) setSpacing(value); }} fullWidth size="small" aria-label="Checkpoint spacing">
              <ToggleButton value={10}>10 mi</ToggleButton><ToggleButton value={25}>25 mi</ToggleButton><ToggleButton value={50}>50 mi</ToggleButton>
            </ToggleButtonGroup>
          </div>
          <Button variant="contained" fullWidth type="submit" disabled={loading} endIcon={loading ? <CircularProgress size={15} color="inherit" /> : <ArrowRight size={17} />}>
            {loading ? 'Comparing routes' : mode === 'demo' ? 'Recalculate sample' : 'Compare routes'}
          </Button>
        </form>
        {error ? <Alert severity="error" className="sidebar-alert">{error}</Alert> : null}
        <div className="sidebar-spacer" />
        <div className="sidebar-bottom">
          <div className="sidebar-bottom-title"><CloudSun size={16} /> How routes are ranked</div>
          <ol><li>Fewest severe miles</li><li>Fewest high miles</li><li>Lowest average risk</li><li>Shortest drive</li></ol>
          <p>Any No Travel condition removes that route from the recommendation.</p>
        </div>
      </aside>

      <main className="main-content">
        <header className="page-header">
          <div><span className="eyebrow">ROUTE REVIEW</span><h2>{plan ? `${shortPlace(plan.origin.label)} to ${shortPlace(plan.destination.label)}` : 'Weather-aware routing'}</h2>
            <p>{plan ? `Depart ${formatTime(plan.departure_at)} · ${plan.load_lbs.toLocaleString()} lb load` : 'Compare weather exposure along each truck route.'}</p>
          </div>
          <span className={`data-badge ${plan?.mode === 'live' ? 'data-live' : ''}`}><span />{plan?.mode === 'live' ? 'Live forecast' : 'Sample conditions'}</span>
        </header>

        {plan?.notice ? <div className="notice-bar"><span className="notice-line" />{plan.notice}</div> : null}

        <section className="map-section" aria-label="Trip map">
          <div className="map-toolbar">
            <div><span className="section-kicker">TRIP MAP</span><strong>{selectedRoute?.name ?? 'Route overview'}</strong></div>
            {selectedRoute ? <span className={`map-route-risk ${selectedRoute.summary.no_travel ? 'risk-no-travel' : ''}`}>
              {selectedRoute.summary.no_travel ? 'No travel on this route' : `${selectedRoute.summary.severe_miles} severe mi · ${selectedRoute.summary.high_miles} high mi`}
            </span> : null}
          </div>
          <Suspense fallback={<div className="map-loading">Loading map…</div>}>
            <MapPanel plan={plan} selectedRouteId={selectedRouteId} heatHour={heatHour} showHeatmap={showHeatmap} onCheckpointSelect={setSelectedCheckpoint} />
          </Suspense>
          <div className="forecast-bar">
            <div className="forecast-head"><div><span className="section-kicker">CORRIDOR FORECAST</span><strong>{currentHeatTime ? formatTime(currentHeatTime) : '0–48 hour outlook'}</strong></div><label className="heat-switch">Heatmap <Switch size="small" checked={showHeatmap} onChange={(event) => setShowHeatmap(event.target.checked)} inputProps={{ 'aria-label': 'Show weather heatmap' }} /></label></div>
            <div className="forecast-slider"><span>0h</span><Slider min={0} max={48} step={1} value={heatHour} onChange={(_event, value) => setHeatHour(value as number)} aria-label="Forecast hours after departure" marks={[{ value: 12 }, { value: 24 }, { value: 36 }]} /><span>48h</span></div>
            <div className="risk-legend">{RISK_ORDER.map((level) => <span key={level}><i className={`risk-dot ${riskClass(level)}`} />{RISK_LABELS[level]}</span>)}</div>
          </div>
        </section>

        <section className="comparison-section" aria-label="Route comparison">
          <div className="section-heading"><div><span className="section-kicker">COMPARISON</span><h3>Route options</h3></div><p>Risk is considered before travel time.</p></div>
          <div className="route-grid">{plan?.routes.map((route) => <RouteCard key={route.id} route={route} active={route.id === selectedRouteId} onSelect={() => { setSelectedRouteId(route.id); setSelectedCheckpoint(null); }} />) ?? <div className="empty-routes">{loading ? 'Calculating sample routes…' : 'No routes to show yet.'}</div>}</div>
        </section>

        <section className="detail-grid" aria-label="Route details">
          <div className="detail-card recommendation-card">
            <span className="section-kicker">RECOMMENDATION</span>
            <h3>{recommendedRoute ? recommendedRoute.name : plan ? 'No safe route found' : 'Awaiting route comparison'}</h3>
            <p>{plan?.recommendation_reason ?? 'Route reasoning will appear after the trip is calculated.'}</p>
            {recommendedRoute ? <div className="detail-stats"><span><strong>{recommendedRoute.summary.severe_miles} mi</strong><small>severe</small></span><span><strong>{recommendedRoute.summary.high_miles} mi</strong><small>high</small></span><span><strong>{formatDuration(recommendedRoute.duration_minutes)}</strong><small>drive</small></span></div> : null}
          </div>
          <div className="detail-card checkpoint-card">
            <div className="checkpoint-title"><span className="section-kicker">CHECKPOINT DETAIL</span>{detailCheckpoint ? <span className={`risk-pill ${riskClass(detailCheckpoint.risk.level)}`}>{RISK_LABELS[detailCheckpoint.risk.level]}</span> : null}</div>
            <h3>{detailCheckpoint ? `Mile ${detailCheckpoint.mile.toLocaleString()}` : 'Select a checkpoint'}</h3>
            <p>{detailCheckpoint ? `Estimated arrival ${formatTime(detailCheckpoint.eta)}. Risk driven by ${detailCheckpoint.risk.drivers.join(' and ')}.` : 'Click a checkpoint on the map to inspect its forecast.'}</p>
            {detailCheckpoint ? <div className="weather-readings"><span><Wind size={16} /><strong>{detailCheckpoint.weather.wind_mph}</strong><small>mph wind</small></span><span><Droplets size={16} /><strong>{detailCheckpoint.weather.rain_in_hr}</strong><small>in/hr rain</small></span><span><Snowflake size={16} /><strong>{detailCheckpoint.weather.snow_in_hr}</strong><small>in/hr snow</small></span></div> : null}
          </div>
        </section>
        <footer className="page-footer"><span><MapPin size={13} /> Route desk</span><span><Clock3 size={13} /> Forecasts are estimates; verify conditions before departure.</span><button type="button" onClick={() => void submit(mode)}><RotateCcw size={13} /> Refresh trip</button></footer>
      </main>
    </div>
  );
}
