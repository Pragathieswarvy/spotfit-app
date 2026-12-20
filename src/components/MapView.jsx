import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';

const OSM_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const SLOW_TILE_THRESHOLD_MS = 4500;

/**
 * Interactive Leaflet map with:
 *  - Click-to-audit: user clicks anywhere → parent receives [lat, lng]
 *  - H3 hexagon polygon overlay for the active cell
 *  - Real OSM competitor (red) & anchor (green/blue) markers with distance popups
 */
export default function MapView({
  category,
  evaluation,
  isUnlocked,
  h3Boundary,
  clickedLatLng,
  onMapClick,
  outsideCoverage,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markerLayerRef = useRef(null);
  const hexLayerRef = useRef(null);
  const pinLayerRef = useRef(null);
  const [tileStatus, setTileStatus] = useState('loading');

  // Initialize Leaflet map once — centered on Chennai
  useEffect(() => {
    if (!containerRef.current || mapRef.current) {
      return undefined;
    }

    const map = L.map(containerRef.current, {
      center: [13.06, 80.24],
      zoom: 12,
      scrollWheelZoom: true,
    });

    const tileLayer = L.tileLayer(OSM_TILE_URL, {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    });

    let slowTimerId = null;

    const clearSlowTimer = () => {
      if (slowTimerId !== null) {
        window.clearTimeout(slowTimerId);
        slowTimerId = null;
      }
    };

    const startSlowTimer = () => {
      clearSlowTimer();
      slowTimerId = window.setTimeout(() => {
        setTileStatus((prev) => (prev === 'ready' ? prev : 'slow'));
      }, SLOW_TILE_THRESHOLD_MS);
    };

    tileLayer.on('loading', () => {
      setTileStatus('loading');
      startSlowTimer();
    });

    tileLayer.on('load', () => {
      clearSlowTimer();
      setTileStatus('ready');
    });

    tileLayer.on('tileerror', () => {
      clearSlowTimer();
      setTileStatus('error');
    });

    tileLayer.addTo(map);
    startSlowTimer();

    const markerLayer = L.layerGroup().addTo(map);
    const hexLayer = L.layerGroup().addTo(map);
    const pinLayer = L.layerGroup().addTo(map);

    mapRef.current = map;
    markerLayerRef.current = markerLayer;
    hexLayerRef.current = hexLayer;
    pinLayerRef.current = pinLayer;

    return () => {
      clearSlowTimer();
      tileLayer.off();
      markerLayer.clearLayers();
      hexLayer.clearLayers();
      pinLayer.clearLayers();
      map.remove();
      mapRef.current = null;
      markerLayerRef.current = null;
      hexLayerRef.current = null;
      pinLayerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Wire up map click handler
  const onMapClickRef = useRef(onMapClick);
  onMapClickRef.current = onMapClick;

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const handler = (e) => {
      if (onMapClickRef.current) {
        onMapClickRef.current([e.latlng.lat, e.latlng.lng]);
      }
    };
    map.on('click', handler);
    return () => map.off('click', handler);
  }, []);

  // Draw clicked pin
  useEffect(() => {
    const pinLayer = pinLayerRef.current;
    if (!pinLayer) return;
    pinLayer.clearLayers();

    if (clickedLatLng) {
      L.marker(clickedLatLng, {
        icon: L.divIcon({
          className: 'clicked-pin-icon',
          html: '<div class="clicked-pin-dot"></div>',
          iconSize: [20, 20],
          iconAnchor: [10, 10],
        }),
      })
        .bindPopup(
          `<strong>Selected Location</strong><br/>${clickedLatLng[0].toFixed(5)}, ${clickedLatLng[1].toFixed(5)}`
        )
        .addTo(pinLayer);
    }
  }, [clickedLatLng]);

  // Draw H3 hexagon boundary
  useEffect(() => {
    const hexLayer = hexLayerRef.current;
    if (!hexLayer) return;
    hexLayer.clearLayers();

    if (h3Boundary && h3Boundary.length > 0) {
      const polygon = L.polygon(h3Boundary, {
        color: '#2563eb',
        weight: 2.5,
        fillColor: '#3b82f6',
        fillOpacity: 0.12,
        dashArray: '6 4',
      });
      polygon.addTo(hexLayer);
    }
  }, [h3Boundary]);

  // Draw POI markers when unlocked
  useEffect(() => {
    const markerLayer = markerLayerRef.current;
    if (!markerLayer) return;
    markerLayer.clearLayers();

    if (!isUnlocked || !evaluation) return;

    const competitors = evaluation.nearestCompetitors ?? [];
    const anchors = evaluation.nearestAnchors ?? [];

    // Filter competitors by selected category
    const visibleCompetitors = competitors.filter(
      (p) => p.category === category || !p.category
    );

    visibleCompetitors.forEach((poi) => {
      const marker = L.circleMarker([poi.lat, poi.lng], {
        radius: 8,
        color: '#ffffff',
        weight: 2,
        fillColor: '#dc2626',
        fillOpacity: 0.9,
      });

      const dist =
        poi.distanceMeters != null ? `${poi.distanceMeters}m away` : '';
      marker.bindPopup(
        `<strong>${poi.name || poi.id}</strong><br/>` +
          `Competitor (${poi.category || 'General'})<br/>` +
          `${poi.subType || ''} ${dist ? '• ' + dist : ''}`
      );
      marker.addTo(markerLayer);
    });

    anchors.forEach((poi) => {
      const isTransit =
        poi.anchorType?.includes('Transit') ||
        poi.anchorType?.includes('Metro') ||
        poi.anchorType?.includes('Railway') ||
        poi.anchorType?.includes('Bus');
      const isCampus =
        poi.anchorType?.includes('College') ||
        poi.anchorType?.includes('University') ||
        poi.anchorType?.includes('Campus');

      const color = isTransit || isCampus ? '#2563eb' : '#16a34a';

      const marker = L.circleMarker([poi.lat, poi.lng], {
        radius: 9,
        color: '#ffffff',
        weight: 2,
        fillColor: color,
        fillOpacity: 0.9,
      });

      const dist =
        poi.distanceMeters != null ? `${poi.distanceMeters}m away` : '';
      marker.bindPopup(
        `<strong>${poi.name || poi.id}</strong><br/>` +
          `Anchor (${poi.anchorType || 'Demand'})<br/>` +
          `Weight: +${poi.weight ?? 0} ${dist ? '• ' + dist : ''}`
      );
      marker.addTo(markerLayer);
    });
  }, [evaluation, isUnlocked, category]);

  // Fly to clicked location
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !clickedLatLng) return;
    const currentZoom = map.getZoom();
    map.flyTo(clickedLatLng, Math.max(currentZoom, 15), { duration: 0.6 });
  }, [clickedLatLng]);

  const competitorCount =
    evaluation?.nearestCompetitors?.filter(
      (p) => p.category === category || !p.category
    ).length ?? 0;
  const anchorCount = evaluation?.nearestAnchors?.length ?? 0;

  return (
    <section className="card map-card" aria-label="Chennai Map">
      <div className="map-header">
        <div>
          <h2>
            Chennai Spatial Map{' '}
            {evaluation?.h3Index ? (
              <span className="h3-cell-label">
                H3: {evaluation.h3Index.slice(0, 12)}…
              </span>
            ) : null}
          </h2>
          <p className="muted-text">
            Click anywhere on the map to audit that street location
            {isUnlocked && evaluation
              ? ` • ${competitorCount} competitor${competitorCount === 1 ? '' : 's'} & ${anchorCount} anchor${anchorCount === 1 ? '' : 's'} nearby`
              : ''}
          </p>
        </div>
        <div className="map-legend" aria-label="Map Legend">
          <span className="legend-item">
            <span className="legend-dot dot-hex" />
            H3 Hexagon
          </span>
          <span className="legend-item">
            <span className="legend-dot dot-competitor" />
            Competitor
          </span>
          <span className="legend-item">
            <span className="legend-dot dot-anchor-market" />
            Commercial Anchor
          </span>
          <span className="legend-item">
            <span className="legend-dot dot-anchor-transit" />
            Transit / Campus
          </span>
        </div>
      </div>

      {outsideCoverage && (
        <div className="tile-fallback-banner" role="status">
          Outside mapped Chennai H3 coverage — click inside city limits to get
          real spatial scores.
        </div>
      )}

      {(tileStatus === 'slow' || tileStatus === 'error') && (
        <div className="tile-fallback-banner" role="status">
          {tileStatus === 'error'
            ? 'OpenStreetMap tiles could not be loaded (network/offline restriction). Map interaction remains functional.'
            : 'OpenStreetMap tiles are loading slowly. Map interaction remains functional.'}
        </div>
      )}

      <div
        ref={containerRef}
        className="leaflet-map-container"
        style={{ height: '440px', width: '100%', cursor: 'crosshair' }}
      />
    </section>
  );
}
