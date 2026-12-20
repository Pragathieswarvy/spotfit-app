import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { latLngToCell, cellToBoundary } from 'h3-js';
import MapView from './components/MapView.jsx';
import {
  evaluateSpotFitH3,
  evaluateSpotFitLegacy,
} from './utils/spotfitEngine.js';
import zones from './data/zones.json';

const CATEGORIES = ['Cafe', 'Pharmacy', 'Bakery'];

const QUICK_NEIGHBORHOODS = [
  { label: 'T. Nagar', lat: 13.0418, lng: 80.2341 },
  { label: 'Adyar', lat: 13.0012, lng: 80.2565 },
  { label: 'Anna Nagar', lat: 13.085, lng: 80.2101 },
  { label: 'Velachery', lat: 12.9815, lng: 80.2180 },
  { label: 'OMR / Sholinganallur', lat: 12.9010, lng: 80.2279 },
  { label: 'Nungambakkam', lat: 13.0569, lng: 80.2425 },
];

const PLANS = [
  {
    id: 'solo',
    label: 'Solo Founder — Single Site Audit (₹499)',
    price: '₹499',
    detail: 'Full suitability score, break-even math & interactive POI map',
  },
  {
    id: 'broker',
    label: 'Commercial Broker — Unlimited Monthly (₹1,999/mo)',
    price: '₹1,999/mo',
    detail: 'Unlimited zone comparisons & client-ready PDF exports',
  },
];

const formatINR = (amount) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);

export default function App() {
  // --- Journey state ---
  const [step, setStep] = useState('landing');
  const [hasEvaluated, setHasEvaluated] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isUnlocked, setIsUnlocked] = useState(false);

  // --- Checkout modal ---
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState('solo');
  const [customerName, setCustomerName] = useState('Ananya Raman');
  const [customerEmail, setCustomerEmail] = useState('ananya@chennaicafe.in');
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);

  // --- H3 data ---
  const [h3Data, setH3Data] = useState(null);
  const [h3Loading, setH3Loading] = useState(false);
  const [h3Error, setH3Error] = useState(null);

  // --- User inputs ---
  const [category, setCategory] = useState('Cafe');
  const [rent, setRent] = useState(50000);
  const [overhead, setOverhead] = useState(35000);
  const [marginPerCustomer, setMarginPerCustomer] = useState(110);

  // --- Map click state ---
  const [clickedLatLng, setClickedLatLng] = useState(null);
  const [outsideCoverage, setOutsideCoverage] = useState(false);
  const [currentH3Index, setCurrentH3Index] = useState(null);

  const auditTimerRef = useRef(null);
  const paymentTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (auditTimerRef.current) window.clearTimeout(auditTimerRef.current);
      if (paymentTimerRef.current)
        window.clearTimeout(paymentTimerRef.current);
    };
  }, []);

  // --- Load H3 data once on mount ---
  useEffect(() => {
    setH3Loading(true);
    fetch('/data/chennai_h3_scores.json')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        setH3Data(data);
        setH3Loading(false);
      })
      .catch((err) => {
        console.warn('H3 data load failed, falling back to sample zones:', err);
        setH3Error(err.message);
        setH3Loading(false);
      });
  }, []);

  const totalCells = h3Data?.metadata?.totalCells ?? 0;
  const totalPois = h3Data?.metadata?.totalIndexedPois ?? 0;

  // --- Handle map click → compute H3 index ---
  const handleMapClick = useCallback(
    (latLng) => {
      setClickedLatLng(latLng);
      setHasEvaluated(false);
      setOutsideCoverage(false);
      setCurrentH3Index(null);

      if (!h3Data) return;

      try {
        const h3Index = latLngToCell(latLng[0], latLng[1], 9);
        if (h3Data.cells[h3Index]) {
          setCurrentH3Index(h3Index);
          setOutsideCoverage(false);
        } else {
          setOutsideCoverage(true);
        }
      } catch (e) {
        setOutsideCoverage(true);
      }
    },
    [h3Data]
  );

  // --- Quick neighborhood jump ---
  const handleNeighborhoodJump = useCallback(
    (nb) => {
      handleMapClick([nb.lat, nb.lng]);
    },
    [handleMapClick]
  );

  // --- Evaluation (H3-based or legacy fallback) ---
  const evaluation = useMemo(() => {
    if (!hasEvaluated) return null;

    if (currentH3Index && h3Data?.cells?.[currentH3Index]) {
      return evaluateSpotFitH3({
        cellData: h3Data.cells[currentH3Index],
        category,
        rent,
        overhead,
        marginPerCustomer,
        h3Index: currentH3Index,
        poisIndex: h3Data.pois ?? {},
      });
    }

    // Legacy fallback: pick closest demo zone
    const zone = zones[0];
    return evaluateSpotFitLegacy({
      zone,
      category,
      rent,
      overhead,
      marginPerCustomer,
    });
  }, [
    hasEvaluated,
    currentH3Index,
    h3Data,
    category,
    rent,
    overhead,
    marginPerCustomer,
  ]);

  // --- H3 boundary for map polygon ---
  const h3Boundary = useMemo(() => {
    if (!currentH3Index) return null;
    try {
      // cellToBoundary returns [[lat, lng], ...] in h3-js v4
      return cellToBoundary(currentH3Index);
    } catch {
      return null;
    }
  }, [currentH3Index]);

  // --- Presets ---
  const applyHighFitPreset = () => {
    setCategory('Cafe');
    setRent(38000);
    setOverhead(25000);
    setMarginPerCustomer(120);
    handleMapClick([13.0012, 80.2565]); // Adyar
  };

  const applyHighRiskPreset = () => {
    setCategory('Cafe');
    setRent(160000);
    setOverhead(65000);
    setMarginPerCustomer(90);
    handleMapClick([13.0418, 80.2341]); // T. Nagar
  };

  const handleNumberInput = (setter) => (event) => {
    const raw = event.target.value;
    if (raw === '') {
      setter(0);
      return;
    }
    const parsed = Number(raw);
    setter(Number.isFinite(parsed) ? Math.max(0, parsed) : 0);
  };

  const handleRunAudit = () => {
    if (isAnalyzing) return;
    if (!clickedLatLng && !currentH3Index) return;
    if (auditTimerRef.current) window.clearTimeout(auditTimerRef.current);
    setIsAnalyzing(true);
    auditTimerRef.current = window.setTimeout(() => {
      setIsAnalyzing(false);
      setHasEvaluated(true);
    }, 600);
  };

  const handleResetDemoLock = () => {
    setIsUnlocked(false);
    setShowCheckoutModal(false);
  };

  const handlePayAndUnlock = (event) => {
    event.preventDefault();
    if (isProcessingPayment) return;
    if (paymentTimerRef.current)
      window.clearTimeout(paymentTimerRef.current);
    setIsProcessingPayment(true);
    paymentTimerRef.current = window.setTimeout(() => {
      setIsProcessingPayment(false);
      setIsUnlocked(true);
      setShowCheckoutModal(false);
    }, 500);
  };

  const activePlan = PLANS.find((p) => p.id === selectedPlan) ?? PLANS[0];

  // Location label for display
  const locationLabel = clickedLatLng
    ? `${clickedLatLng[0].toFixed(4)}, ${clickedLatLng[1].toFixed(4)}`
    : 'No location selected';

  const nearestNeighborhood = clickedLatLng
    ? QUICK_NEIGHBORHOODS.reduce(
        (best, nb) => {
          const d = Math.abs(nb.lat - clickedLatLng[0]) + Math.abs(nb.lng - clickedLatLng[1]);
          return d < best.d ? { ...nb, d } : best;
        },
        { label: '', d: Infinity }
      )
    : null;
  const areaLabel =
    nearestNeighborhood && nearestNeighborhood.d < 0.03
      ? nearestNeighborhood.label
      : clickedLatLng
        ? 'Chennai'
        : '';

  // ================================================================
  // LANDING VIEW
  // ================================================================
  if (step === 'landing') {
    return (
      <div className="app-shell">
        <div className="live-banner" role="note">
          {h3Loading
            ? 'Loading Chennai Spatial Engine…'
            : h3Error
              ? 'Simulated / Sample MVP Data — Chennai Demo Zones'
              : `Live Chennai Spatial Engine — ${totalCells.toLocaleString()} H3 Hexagons • ${totalPois.toLocaleString()} Real OSM Signals`}
        </div>

        <header className="landing-nav">
          <div className="brand-lockup">
            <span className="brand-mark" aria-hidden="true">
              SF
            </span>
            <span className="brand-name">SpotFit</span>
          </div>
          <button
            type="button"
            className="btn-primary btn-sm"
            onClick={() => setStep('workspace')}
          >
            Start Free Location Check
          </button>
        </header>

        <main className="landing-main">
          <section className="hero-card">
            <span className="hero-eyebrow">
              Street-Level Retail Intelligence • Chennai
            </span>
            <h1>
              Validate Street-Level Retail Viability Before Signing a Lease
            </h1>
            <p className="hero-subtitle">
              Built for local shop founders and commercial real estate brokers.
              Combine micro-zone competitor density, footfall demand anchors, and
              unit-economics break-even math — powered by {totalCells.toLocaleString()} real
              H3 hexagons from OpenStreetMap.
            </p>
            <div className="hero-actions">
              <button
                type="button"
                className="btn-primary btn-lg"
                onClick={() => setStep('workspace')}
              >
                Start Free Location Check
              </button>
              <span className="hero-note">
                No signup required • Click any Chennai street
              </span>
            </div>
          </section>

          <section className="value-grid" aria-label="Core Capabilities">
            <article className="card value-card">
              <span className="value-pill">01 • 40% Weight</span>
              <h2>Competitor Mapping</h2>
              <p>
                Real-time OSM competitor density with exponential distance decay
                scoring across {totalCells.toLocaleString()} H3 resolution-9 hexagons.
              </p>
            </article>

            <article className="card value-card">
              <span className="value-pill">02 • 35% Weight</span>
              <h2>Footfall Anchor Index</h2>
              <p>
                Score proximity to metro stations, transit hubs, college
                campuses, hospitals, and commercial markets using {totalPois.toLocaleString()} real
                OSM signals.
              </p>
            </article>

            <article className="card value-card">
              <span className="value-pill">03 • 25% Weight</span>
              <h2>Rent Break-Even Math</h2>
              <p>
                Translate monthly rent, fixed overhead, and customer margin into
                exact daily customer targets and a 0–100 Fit Score.
              </p>
            </article>
          </section>

          <section
            className="card pricing-preview"
            aria-label="Pricing Preview"
          >
            <div>
              <span className="field-label">Transparent Pricing</span>
              <h2>Pay per site audit or unlock unlimited broker access</h2>
            </div>
            <div className="pricing-tiers">
              <div className="pricing-chip">
                <strong>₹499</strong>
                <span>Single Report</span>
              </div>
              <div className="pricing-chip pricing-chip-pro">
                <strong>₹1,999/mo</strong>
                <span>Broker Pro</span>
              </div>
            </div>
          </section>
        </main>
      </div>
    );
  }

  // ================================================================
  // WORKSPACE VIEW
  // ================================================================
  return (
    <div className="app-shell">
      <nav
        className="workspace-nav no-print"
        aria-label="Workspace Navigation"
      >
        <div className="workspace-nav-left">
          <div className="brand-lockup">
            <span className="brand-mark" aria-hidden="true">
              SF
            </span>
            <span className="brand-name">SpotFit</span>
          </div>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setStep('landing')}
          >
            &larr; Home
          </button>
        </div>

        <div className="workspace-nav-right">
          <span className="nav-badge-live" role="note">
            {h3Loading
              ? 'Loading H3 data…'
              : h3Error
                ? 'Sample MVP Data'
                : `Live • ${totalCells.toLocaleString()} H3 Cells`}
          </span>
          {isUnlocked && (
            <button
              type="button"
              className="btn-reset-lock"
              onClick={handleResetDemoLock}
            >
              Reset Demo Lock
            </button>
          )}
        </div>
      </nav>

      <header className="app-header">
        <div>
          <h1>Location Audit Workspace</h1>
          <p className="subtitle">
            Click any Chennai street to audit — real H3 spatial scoring with{' '}
            {totalPois.toLocaleString()} OpenStreetMap signals
          </p>
        </div>
        {hasEvaluated && isUnlocked && (
          <button
            type="button"
            className="btn-print no-print"
            onClick={() => window.print()}
          >
            Print / Save PDF Report
          </button>
        )}
      </header>

      {/* Loading indicator */}
      {h3Loading && (
        <div className="h3-loading-banner" role="status">
          <div className="spinner" aria-hidden="true" />
          Loading Chennai spatial dataset (3.6 MB)…
        </div>
      )}

      {hasEvaluated && !isUnlocked && (
        <div className="teaser-strip no-print" role="status">
          Audit Complete for{' '}
          <strong>
            {areaLabel} ({locationLabel})
          </strong>{' '}
          (<strong>{category}</strong>) &mdash; real OSM signals &amp; rent
          feasibility analyzed. Unlock your Suitability Score, Break-Even Target
          &amp; Interactive Map.
        </div>
      )}

      <main className="dashboard-grid">
        <aside
          className="card controls-panel"
          aria-label="Location & Unit Economics Inputs"
        >
          <h2>Site &amp; Economics Inputs</h2>

          {/* Quick neighborhood jumps */}
          <div className="preset-group no-print">
            <span className="field-label">Quick Neighborhood Jump</span>
            <div className="neighborhood-buttons">
              {QUICK_NEIGHBORHOODS.map((nb) => (
                <button
                  key={nb.label}
                  type="button"
                  className={`btn-neighborhood ${
                    areaLabel === nb.label ? 'btn-neighborhood-active' : ''
                  }`}
                  onClick={() => handleNeighborhoodJump(nb)}
                >
                  {nb.label}
                </button>
              ))}
            </div>
          </div>

          <div className="preset-group no-print">
            <span className="field-label">Demo Presets</span>
            <div className="preset-buttons">
              <button
                type="button"
                className="btn-preset btn-preset-good"
                onClick={applyHighFitPreset}
              >
                High Fit Scenario
              </button>
              <button
                type="button"
                className="btn-preset btn-preset-risk"
                onClick={applyHighRiskPreset}
              >
                High Rent / Risky Scenario
              </button>
            </div>
          </div>

          {/* Selected location display */}
          {clickedLatLng && (
            <div className="selected-location-box">
              <span className="field-label">Selected Location</span>
              <div className="location-display">
                <span className="location-pin-icon">📍</span>
                <div>
                  <strong>{areaLabel || 'Chennai'}</strong>
                  <span className="location-coords">{locationLabel}</span>
                  {currentH3Index && (
                    <span className="h3-index-display">
                      H3: {currentH3Index}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="form-field">
            <label htmlFor="category-select">Business Category</label>
            <select
              id="category-select"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label htmlFor="rent-input">Monthly Rent (INR)</label>
            <input
              id="rent-input"
              type="number"
              min="0"
              step="1000"
              value={rent}
              onChange={handleNumberInput(setRent)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="overhead-input">Fixed Monthly Overhead (INR)</label>
            <input
              id="overhead-input"
              type="number"
              min="0"
              step="1000"
              value={overhead}
              onChange={handleNumberInput(setOverhead)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="margin-input">Gross Margin per Customer (INR)</label>
            <input
              id="margin-input"
              type="number"
              min="0"
              step="5"
              value={marginPerCustomer}
              onChange={handleNumberInput(setMarginPerCustomer)}
            />
          </div>

          <button
            type="button"
            className="btn-primary btn-audit no-print"
            onClick={handleRunAudit}
            disabled={isAnalyzing || (!clickedLatLng && !currentH3Index)}
          >
            {isAnalyzing
              ? 'Analyzing competitors, demand anchors & rent fit...'
              : !clickedLatLng
                ? 'Click the map to select a location'
                : outsideCoverage
                  ? 'Run Location Audit (outside H3 coverage)'
                  : 'Run Location Audit'}
          </button>
        </aside>

        <div className="right-column">
          <div className="lockable-surface">
            <MapView
              category={category}
              evaluation={evaluation}
              isUnlocked={isUnlocked}
              h3Boundary={h3Boundary}
              clickedLatLng={clickedLatLng}
              onMapClick={handleMapClick}
              outsideCoverage={outsideCoverage}
            />

            {isAnalyzing && (
              <div className="analysis-overlay" role="status">
                <div className="spinner" aria-hidden="true" />
                <span>
                  Analyzing competitors, demand anchors &amp; rent fit...
                </span>
              </div>
            )}

            {!isAnalyzing && hasEvaluated && !isUnlocked && (
              <div className="frosted-overlay">
                <div className="lock-card">
                  <span className="lock-badge">Interactive Map Locked</span>
                  <h3>
                    Pinpoint Competitors &amp; Demand Anchors
                  </h3>
                  <p>
                    Unlock the interactive Leaflet map with clickable pins for{' '}
                    {areaLabel || 'this location'}.
                  </p>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => setShowCheckoutModal(true)}
                  >
                    Unlock Full Audit &amp; Map &mdash; ₹499
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="lockable-surface">
            {hasEvaluated && isUnlocked && evaluation ? (
              <section
                className="card report-card"
                aria-label="SpotFit Report Summary"
              >
                <div className="report-top">
                  <div>
                    <span className="report-kicker">
                      {areaLabel} ({locationLabel}) &bull; {category}
                    </span>
                    <h2>Site Suitability &amp; Break-Even Report</h2>
                  </div>
                  <span className={`tier-badge tier-${evaluation.tier.tone}`}>
                    {evaluation.tier.label}
                  </span>
                </div>

                {/* Confidence badge */}
                {evaluation.confidence != null && (
                  <div className="confidence-row">
                    <span className="confidence-badge">
                      {evaluation.confidence}% Data Confidence
                    </span>
                    <span className="confidence-detail">
                      Real OpenStreetMap + H3 Res-9
                      {evaluation.nearestRoadMeters != null &&
                        ` • Nearest arterial road: ${evaluation.nearestRoadMeters}m`}
                    </span>
                  </div>
                )}

                <div className="kpi-row">
                  <div className="kpi-box">
                    <span className="kpi-label">Suitability Score</span>
                    <div className="kpi-value">
                      {evaluation.totalScore}
                      <span className="kpi-denom"> / 100</span>
                    </div>
                  </div>

                  <div className="kpi-box">
                    <span className="kpi-label">
                      Break-Even Customers / Day
                    </span>
                    <div className="kpi-value">
                      {evaluation.breakEvenCustomersPerDay === null ? (
                        <span className="kpi-invalid">N/A</span>
                      ) : (
                        <>
                          {evaluation.breakEvenCustomersPerDay}
                          <span className="kpi-denom"> customers/day</span>
                        </>
                      )}
                    </div>
                    <span className="kpi-hint">
                      {evaluation.breakEvenCustomersPerDay === null
                        ? 'Enter a positive gross margin (> ₹0) to calculate break-even.'
                        : `Covers ${formatINR(rent + overhead)}/mo across 30 days`}
                    </span>
                  </div>
                </div>

                <div className="subscores-section">
                  <h3>Score Breakdown</h3>

                  <div className="subscore-row">
                    <div className="subscore-meta">
                      <span>
                        Competition Density (
                        {evaluation.subScores.competition.weightLabel})
                      </span>
                      <strong>
                        {evaluation.subScores.competition.score} /{' '}
                        {evaluation.subScores.competition.max}
                      </strong>
                    </div>
                    <div className="progress-track">
                      <div
                        className="progress-fill fill-competition"
                        style={{
                          width: `${(evaluation.subScores.competition.score / evaluation.subScores.competition.max) * 100}%`,
                        }}
                      />
                    </div>
                    <span className="subscore-detail">
                      {evaluation.subScores.competition.matchingCompetitors}{' '}
                      matching {category} competitor
                      {evaluation.subScores.competition.matchingCompetitors === 1
                        ? ''
                        : 's'}{' '}
                      within 1.5km
                    </span>
                  </div>

                  <div className="subscore-row">
                    <div className="subscore-meta">
                      <span>
                        Demand Anchors (
                        {evaluation.subScores.anchors.weightLabel})
                      </span>
                      <strong>
                        {evaluation.subScores.anchors.score} /{' '}
                        {evaluation.subScores.anchors.max}
                      </strong>
                    </div>
                    <div className="progress-track">
                      <div
                        className="progress-fill fill-anchors"
                        style={{
                          width: `${(evaluation.subScores.anchors.score / evaluation.subScores.anchors.max) * 100}%`,
                        }}
                      />
                    </div>
                    <span className="subscore-detail">
                      {evaluation.subScores.anchors.anchorCount} demand anchors
                      (metro, campus, market, hospital)
                    </span>
                  </div>

                  <div className="subscore-row">
                    <div className="subscore-meta">
                      <span>
                        Rent-to-Demand Fit (
                        {evaluation.subScores.rentFit.weightLabel})
                      </span>
                      <strong>
                        {evaluation.subScores.rentFit.score} /{' '}
                        {evaluation.subScores.rentFit.max}
                      </strong>
                    </div>
                    <div className="progress-track">
                      <div
                        className="progress-fill fill-rent"
                        style={{
                          width: `${(evaluation.subScores.rentFit.score / evaluation.subScores.rentFit.max) * 100}%`,
                        }}
                      />
                    </div>
                    <span className="subscore-detail">
                      Entered {formatINR(rent)}/mo vs. estimated benchmark{' '}
                      {formatINR(evaluation.subScores.rentFit.benchmarkRent)}/mo
                    </span>
                  </div>

                  {/* Street Access sub-score */}
                  {evaluation.streetAccessScore != null && (
                    <div className="subscore-row">
                      <div className="subscore-meta">
                        <span>Arterial Road Accessibility</span>
                        <strong>
                          {evaluation.streetAccessScore} / 15
                        </strong>
                      </div>
                      <div className="progress-track">
                        <div
                          className="progress-fill fill-road"
                          style={{
                            width: `${(evaluation.streetAccessScore / 15) * 100}%`,
                          }}
                        />
                      </div>
                      <span className="subscore-detail">
                        Proximity to primary/secondary arterial roads
                        {evaluation.nearestRoadMeters != null &&
                          ` (nearest: ${evaluation.nearestRoadMeters}m)`}
                      </span>
                    </div>
                  )}
                </div>

                <p className="transparency-note">
                  Spatial scores from {totalCells.toLocaleString()} H3 res-9 cells,{' '}
                  {totalPois.toLocaleString()} real Chennai OSM signals. Rent benchmark
                  is estimated from spatial score.
                </p>
              </section>
            ) : (
              <section
                className="card report-card report-masked"
                aria-label="Locked SpotFit Report Preview"
              >
                <div className="report-top">
                  <div>
                    <span className="report-kicker">
                      {areaLabel || 'Chennai'} &bull; {category}
                    </span>
                    <h2>Site Suitability &amp; Break-Even Report</h2>
                  </div>
                  <span className="tier-badge tier-locked">
                    {hasEvaluated ? 'Locked' : 'Pending Audit'}
                  </span>
                </div>

                <div className="kpi-row">
                  <div className="kpi-box">
                    <span className="kpi-label">Suitability Score</span>
                    <div className="kpi-value masked-value">
                      ?? <span className="kpi-denom">/ 100</span>
                    </div>
                  </div>
                  <div className="kpi-box">
                    <span className="kpi-label">
                      Break-Even Customers / Day
                    </span>
                    <div className="kpi-value masked-value">
                      ?? <span className="kpi-denom">customers/day</span>
                    </div>
                  </div>
                </div>

                <div
                  className="subscores-section masked-bars"
                  aria-hidden="true"
                >
                  <h3>Score Breakdown</h3>
                  <div className="subscore-row">
                    <div className="subscore-meta">
                      <span>Competition Density (40%)</span>
                      <strong>?? / 40</strong>
                    </div>
                    <div className="progress-track">
                      <div
                        className="progress-fill fill-masked"
                        style={{ width: '55%' }}
                      />
                    </div>
                  </div>
                  <div className="subscore-row">
                    <div className="subscore-meta">
                      <span>Demand Anchors (35%)</span>
                      <strong>?? / 35</strong>
                    </div>
                    <div className="progress-track">
                      <div
                        className="progress-fill fill-masked"
                        style={{ width: '70%' }}
                      />
                    </div>
                  </div>
                  <div className="subscore-row">
                    <div className="subscore-meta">
                      <span>Rent-to-Demand Fit (25%)</span>
                      <strong>?? / 25</strong>
                    </div>
                    <div className="progress-track">
                      <div
                        className="progress-fill fill-masked"
                        style={{ width: '45%' }}
                      />
                    </div>
                  </div>
                </div>

                {hasEvaluated && !isUnlocked && (
                  <div className="frosted-overlay">
                    <div className="lock-card">
                      <span className="lock-badge">Report Locked</span>
                      <h3>Unlock Your Full Site Audit</h3>
                      <p>
                        View exact Suitability Score (0&ndash;100), Risk Tier,
                        Daily Break-Even target, and 3-factor breakdown.
                      </p>
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => setShowCheckoutModal(true)}
                      >
                        Unlock Full Audit &amp; Map &mdash; ₹499
                      </button>
                    </div>
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      </main>

      {/* Checkout Modal */}
      {showCheckoutModal && (
        <div
          className="modal-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="checkout-modal-title"
        >
          <div className="modal-card">
            <div className="modal-header">
              <div>
                <span className="sim-checkout-badge">
                  Simulated Checkout — Demo Payment Flow (No Payment Gateway
                  Connected)
                </span>
                <h2 id="checkout-modal-title">
                  Unlock {areaLabel || 'Chennai'} ({category}) Audit
                </h2>
              </div>
              <button
                type="button"
                className="modal-close"
                aria-label="Close checkout modal"
                disabled={isProcessingPayment}
                onClick={() => setShowCheckoutModal(false)}
              >
                &times;
              </button>
            </div>

            <form onSubmit={handlePayAndUnlock}>
              <div
                className="plan-selector"
                role="radiogroup"
                aria-label="Select Plan"
              >
                {PLANS.map((plan) => (
                  <label
                    key={plan.id}
                    className={`plan-option ${
                      selectedPlan === plan.id ? 'plan-option-active' : ''
                    }`}
                  >
                    <input
                      type="radio"
                      name="plan"
                      value={plan.id}
                      checked={selectedPlan === plan.id}
                      onChange={() => setSelectedPlan(plan.id)}
                    />
                    <div>
                      <strong>{plan.label}</strong>
                      <span>{plan.detail}</span>
                    </div>
                  </label>
                ))}
              </div>

              <div className="modal-fields">
                <div className="form-field">
                  <label htmlFor="checkout-name">Name (Optional)</label>
                  <input
                    id="checkout-name"
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Your name"
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="checkout-email">Email (Optional)</label>
                  <input
                    id="checkout-email"
                    type="email"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    placeholder="you@company.com"
                  />
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={isProcessingPayment}
                  onClick={() => setShowCheckoutModal(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={isProcessingPayment}
                >
                  {isProcessingPayment
                    ? 'Processing simulated payment...'
                    : `Pay & Unlock Report (${activePlan.price})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
