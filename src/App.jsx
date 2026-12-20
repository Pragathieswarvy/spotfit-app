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
  { label: 'Velachery', lat: 12.9815, lng: 80.218 },
  { label: 'OMR', lat: 12.901, lng: 80.2279 },
  { label: 'Nungambakkam', lat: 13.0569, lng: 80.2425 },
];

const PLANS = [
  {
    id: 'solo',
    label: 'Solo Founder — Single Site Check (₹499)',
    price: '₹499',
    detail: 'Full suitability score, break-even math & interactive street map',
  },
  {
    id: 'broker',
    label: 'Commercial Broker — Unlimited Monthly (₹1,999/mo)',
    price: '₹1,999/mo',
    detail: 'Unlimited location checks & client-ready PDF exports',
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

  // --- Location lookup data ---
  const [h3Data, setH3Data] = useState(null);
  const [h3Loading, setH3Loading] = useState(false);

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

  // --- Load Chennai street dataset once on mount ---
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
      .catch(() => {
        setH3Loading(false);
      });
  }, []);

  // --- Handle map click ---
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
      } catch {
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

  // --- Evaluation ---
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

  // --- Selected area boundary for map polygon ---
  const h3Boundary = useMemo(() => {
    if (!currentH3Index) return null;
    try {
      return cellToBoundary(currentH3Index);
    } catch {
      return null;
    }
  }, [currentH3Index]);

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

  const locationLabel = clickedLatLng
    ? `${clickedLatLng[0].toFixed(4)}, ${clickedLatLng[1].toFixed(4)}`
    : 'No location selected';

  const nearestNeighborhood = clickedLatLng
    ? QUICK_NEIGHBORHOODS.reduce(
        (best, nb) => {
          const d =
            Math.abs(nb.lat - clickedLatLng[0]) +
            Math.abs(nb.lng - clickedLatLng[1]);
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
        <header className="landing-nav">
          <div className="brand-lockup">
            <span className="brand-mark" aria-hidden="true">
              SF
            </span>
            <span className="brand-name">SpotFit</span>
            <span className="nav-badge-city">Chennai</span>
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
              Chennai Retail Location Check
            </span>
            <h1>
              Validate Street-Level Retail Viability Before Signing a Lease
            </h1>
            <p className="hero-subtitle">
              Check whether a Chennai street fits your business before signing a
              lease. Compare nearby competitors, crowd pullers, and your monthly
              break-even target in seconds.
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
              <h2>Nearby Competitors</h2>
              <p>
                See how many similar shops are already operating within walking
                distance.
              </p>
            </article>

            <article className="card value-card">
              <span className="value-pill">02 • 35% Weight</span>
              <h2>Crowd &amp; Footfall</h2>
              <p>
                Measure proximity to stations, colleges, hospitals, offices, and
                bus stops.
              </p>
            </article>

            <article className="card value-card">
              <span className="value-pill">03 • 25% Weight</span>
              <h2>Rent Break-Even</h2>
              <p>
                Turn monthly rent, overhead, and customer margin into daily
                sales targets.
              </p>
            </article>
          </section>

          <section
            className="card pricing-preview"
            aria-label="Pricing Preview"
          >
            <div>
              <span className="field-label">Transparent Pricing</span>
              <h2>Pay per site check or unlock unlimited broker access</h2>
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
            <span className="nav-badge-city">Chennai</span>
          </div>
        </div>

        <div className="workspace-nav-right">
          {isUnlocked && (
            <button
              type="button"
              className="btn-reset-lock"
              onClick={handleResetDemoLock}
            >
              Reset Demo Lock
            </button>
          )}
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setStep('landing')}
          >
            &larr; Home
          </button>
        </div>
      </nav>

      <header className="app-header">
        <div>
          <h1>Location Check Workspace</h1>
          <p className="subtitle">
            Click any Chennai street on the map to check competitor crowding,
            nearby footfall, and rent fit.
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

      {h3Loading && (
        <div className="h3-loading-banner" role="status">
          <div className="spinner" aria-hidden="true" />
          Loading Chennai map data…
        </div>
      )}

      {hasEvaluated && !isUnlocked && (
        <div className="teaser-strip no-print" role="status">
          Check Complete for{' '}
          <strong>
            {areaLabel} ({locationLabel})
          </strong>{' '}
          (<strong>{category}</strong>) &mdash; nearby shops, crowd pullers
          &amp; rent fit analyzed. Unlock your Suitability Score, Break-Even
          Target &amp; Interactive Map.
        </div>
      )}

      <main className="dashboard-grid">
        <aside
          className="card controls-panel"
          aria-label="Site and Economics Inputs"
        >
          <h2>Site &amp; Economics</h2>

          {/* Quick neighborhood jumps */}
          <div className="preset-group no-print">
            <span className="field-label">Jump to Neighborhood</span>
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

          {/* Selected location display */}
          {clickedLatLng && (
            <div className="selected-location-box">
              <span className="field-label">Selected Location</span>
              <div className="location-display">
                <span className="location-pin-icon" aria-hidden="true">
                  📍
                </span>
                <div>
                  <strong>{areaLabel || 'Chennai'}</strong>
                  <span className="location-coords">{locationLabel}</span>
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
              ? 'Checking nearby shops, footfall & rent fit...'
              : !clickedLatLng
                ? 'Click the map to select a location'
                : 'Run Location Check'}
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
                <span>Checking nearby shops, footfall &amp; rent fit...</span>
              </div>
            )}

            {!isAnalyzing && hasEvaluated && !isUnlocked && (
              <div className="frosted-overlay">
                <div className="lock-card">
                  <span className="lock-badge">Interactive Map Locked</span>
                  <h3>See Nearby Competitors &amp; Crowd Pullers</h3>
                  <p>
                    Unlock the interactive map with clickable pins around{' '}
                    {areaLabel || 'this location'}.
                  </p>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => setShowCheckoutModal(true)}
                  >
                    Unlock Full Report &amp; Map &mdash; ₹499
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

                {evaluation.confidence != null && (
                  <div className="confidence-row">
                    <span className="confidence-badge">
                      {evaluation.confidence}% Data Confidence
                    </span>
                    <span className="confidence-detail">
                      Based on local Chennai street data
                      {evaluation.nearestRoadMeters != null &&
                        ` • Nearest main road: ${evaluation.nearestRoadMeters}m`}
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
                        Nearby Competitors (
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
                      similar {category} shop
                      {evaluation.subScores.competition.matchingCompetitors === 1
                        ? ''
                        : 's'}{' '}
                      within walking distance
                    </span>
                  </div>

                  <div className="subscore-row">
                    <div className="subscore-meta">
                      <span>
                        Crowd &amp; Footfall (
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
                      {evaluation.subScores.anchors.anchorCount} nearby crowd
                      pullers (stations, colleges, markets, hospitals)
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
                      Entered {formatINR(rent)}/mo vs. estimated area benchmark{' '}
                      {formatINR(evaluation.subScores.rentFit.benchmarkRent)}/mo
                    </span>
                  </div>

                  {evaluation.streetAccessScore != null && (
                    <div className="subscore-row">
                      <div className="subscore-meta">
                        <span>Main Road Accessibility</span>
                        <strong>{evaluation.streetAccessScore} / 15</strong>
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
                        Proximity to main arterial roads
                        {evaluation.nearestRoadMeters != null &&
                          ` (nearest: ${evaluation.nearestRoadMeters}m)`}
                      </span>
                    </div>
                  )}
                </div>

                <p className="transparency-note">
                  Scores combine local Chennai street data with your entered
                  rent and margin assumptions.
                </p>
              </section>
            ) : (
              <section
                className="card report-card report-masked"
                aria-label="SpotFit Report Preview"
              >
                <div className="report-top">
                  <div>
                    <span className="report-kicker">
                      {areaLabel || 'Chennai'} &bull; {category}
                    </span>
                    <h2>Site Suitability &amp; Break-Even Report</h2>
                  </div>
                  <span className="tier-badge tier-locked">
                    {hasEvaluated ? 'Locked' : 'Select a Spot'}
                  </span>
                </div>

                <div className="kpi-row">
                  <div className="kpi-box">
                    <span className="kpi-label">Suitability Score</span>
                    <div className="kpi-value masked-value">
                      — <span className="kpi-denom">/ 100</span>
                    </div>
                  </div>
                  <div className="kpi-box">
                    <span className="kpi-label">
                      Break-Even Customers / Day
                    </span>
                    <div className="kpi-value masked-value">
                      — <span className="kpi-denom">customers/day</span>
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
                      <span>Nearby Competitors (40%)</span>
                      <strong>— / 40</strong>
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
                      <span>Crowd &amp; Footfall (35%)</span>
                      <strong>— / 35</strong>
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
                      <strong>— / 25</strong>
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
                      <h3>Unlock Your Full Site Report</h3>
                      <p>
                        View exact Suitability Score (0&ndash;100), Risk Tier,
                        Daily Break-Even target, and 3-factor breakdown.
                      </p>
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => setShowCheckoutModal(true)}
                      >
                        Unlock Full Report &amp; Map &mdash; ₹499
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
                  Unlock {areaLabel || 'Chennai'} ({category}) Report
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
