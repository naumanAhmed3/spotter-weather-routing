import { useEffect, useRef, useState } from 'react';
import maplibregl, { type GeoJSONSource, type Map as MapLibreMap, type StyleSpecification } from 'maplibre-gl';
import type { Checkpoint, PlanResponse, RiskLevel } from './types';
import 'maplibre-gl/dist/maplibre-gl.css';

const COLORS: Record<RiskLevel, string> = {
  low: '#177867', moderate: '#c59835', high: '#de782d', severe: '#c9453f', no_travel: '#812733',
};

const emptyCollection = { type: 'FeatureCollection' as const, features: [] };
const mapStyle: StyleSpecification = {
      version: 8,
      sources: {
        osm: {
          type: 'raster',
          tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
          tileSize: 256,
          attribution: '© OpenStreetMap contributors',
        },
      },
      layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
    };

type Props = {
  plan: PlanResponse | null;
  selectedRouteId: string | null;
  heatHour: number;
  showHeatmap: boolean;
  onCheckpointSelect: (point: Checkpoint | null) => void;
};

export default function MapPanel({ plan, selectedRouteId, heatHour, showHeatmap, onCheckpointSelect }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const callbackRef = useRef(onCheckpointSelect);
  const planRef = useRef(plan);
  const selectedRef = useRef(selectedRouteId);
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState(false);

  useEffect(() => { callbackRef.current = onCheckpointSelect; }, [onCheckpointSelect]);
  useEffect(() => { planRef.current = plan; }, [plan]);
  useEffect(() => { selectedRef.current = selectedRouteId; }, [selectedRouteId]);

  useEffect(() => {
    if (!containerRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: mapStyle,
      center: [-99.2, 39.5],
      zoom: 4.4,
      attributionControl: false,
      maxZoom: 15,
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    map.on('error', (event) => {
      if (event.error?.message?.includes('style')) setMapError(true);
    });
    map.on('load', () => {
      map.addSource('weather', { type: 'geojson', data: emptyCollection });
      map.addLayer({
        id: 'weather-heat', type: 'heatmap', source: 'weather',
        paint: {
          'heatmap-weight': ['interpolate', ['linear'], ['get', 'score'], 0, 0, 1, 0.22, 2, 0.5, 3, 0.8, 4, 1],
          'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 3, 0.55, 9, 1.35],
          'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 3, 20, 9, 34],
          'heatmap-opacity': 0.56,
          'heatmap-color': [
            'interpolate', ['linear'], ['heatmap-density'],
            0, 'rgba(18,102,88,0)', 0.2, 'rgba(33,145,115,0.28)',
            0.42, 'rgba(230,184,65,0.55)', 0.65, 'rgba(228,115,51,0.7)',
            0.85, 'rgba(202,67,61,0.78)', 1, 'rgba(129,39,51,0.85)',
          ],
        },
      });
      map.addSource('routes', { type: 'geojson', data: emptyCollection });
      map.addLayer({
        id: 'route-outline', type: 'line', source: 'routes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': ['case', ['==', ['get', 'selected'], 1], 9, 6],
          'line-opacity': ['case', ['==', ['get', 'selected'], 1], 0.96, 0.64],
        },
      });
      map.addLayer({
        id: 'route-line', type: 'line', source: 'routes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['case', ['==', ['get', 'selected'], 1], 5, 3],
          'line-opacity': ['case', ['==', ['get', 'selected'], 1], 1, 0.7],
        },
      });
      map.addSource('checkpoints', { type: 'geojson', data: emptyCollection });
      map.addLayer({
        id: 'checkpoint-dots', type: 'circle', source: 'checkpoints',
        paint: {
          'circle-color': ['get', 'color'],
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 5, 9, 7],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#fff',
          'circle-opacity': 0.95,
        },
      });
      map.on('mouseenter', 'checkpoint-dots', () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', 'checkpoint-dots', () => { map.getCanvas().style.cursor = ''; });
      map.on('click', 'checkpoint-dots', (event) => {
        const index = Number(event.features?.[0]?.properties?.index);
        const selected = planRef.current?.routes.find((route) => route.id === selectedRef.current);
        const checkpoint = selected?.checkpoints[index];
        if (!checkpoint) return;
        callbackRef.current(checkpoint);
        const popup = document.createElement('div');
        popup.className = 'map-popup';
        const heading = document.createElement('strong');
        heading.textContent = `Mile ${checkpoint.mile.toLocaleString()}`;
        const detail = document.createElement('span');
        detail.textContent = `${checkpoint.risk.level.replace('_', ' ')} · ${checkpoint.weather.wind_mph} mph wind`;
        popup.append(heading, detail);
        new maplibregl.Popup({ closeButton: false, offset: 12 })
          .setLngLat([checkpoint.lon, checkpoint.lat]).setDOMContent(popup).addTo(map);
      });
      setReady(true);
    });
    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(containerRef.current);
    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !plan) return;
    const ordered = [...plan.routes].sort((a, b) => Number(a.id === selectedRouteId) - Number(b.id === selectedRouteId));
    const colors = ['#0c6d65', '#477fa7', '#aa7840'];
    const features = ordered.map((route) => ({
      type: 'Feature' as const,
      properties: {
        routeId: route.id,
        selected: route.id === selectedRouteId ? 1 : 0,
        color: colors[plan.routes.findIndex((item) => item.id === route.id) % colors.length],
      },
      geometry: { type: 'LineString' as const, coordinates: route.geometry },
    }));
    (map.getSource('routes') as GeoJSONSource).setData({ type: 'FeatureCollection', features });
    const selected = plan.routes.find((route) => route.id === selectedRouteId);
    const checkpoints = (selected?.checkpoints ?? []).map((point, index) => ({
      type: 'Feature' as const,
      properties: { index, color: COLORS[point.risk.level] },
      geometry: { type: 'Point' as const, coordinates: [point.lon, point.lat] },
    }));
    (map.getSource('checkpoints') as GeoJSONSource).setData({ type: 'FeatureCollection', features: checkpoints });
  }, [plan, selectedRouteId, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !plan) return;
    const frame = plan.heatmap.frames[heatHour];
    const features = (frame?.points ?? []).map(([lon, lat, score]) => ({
      type: 'Feature' as const,
      properties: { score },
      geometry: { type: 'Point' as const, coordinates: [lon, lat] },
    }));
    (map.getSource('weather') as GeoJSONSource).setData({ type: 'FeatureCollection', features });
    map.setLayoutProperty('weather-heat', 'visibility', showHeatmap ? 'visible' : 'none');
  }, [plan, heatHour, showHeatmap, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !plan) return;
    const bounds = new maplibregl.LngLatBounds();
    for (const route of plan.routes) for (const [lon, lat] of route.geometry) bounds.extend([lon, lat]);
    if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: { top: 70, right: 70, bottom: 90, left: 70 }, duration: 600, maxZoom: 8 });
  }, [plan, ready]);

  return (
    <div className="map-shell">
      <div className="map-canvas" ref={containerRef} aria-label="Map with route options and weather risk" role="img" />
      {mapError ? <div className="map-error">Map tiles could not load. Route summaries are still available below.</div> : null}
      <div className="map-source-tag">© OpenStreetMap contributors</div>
    </div>
  );
}
