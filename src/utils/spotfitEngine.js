/**
 * SpotFit Scoring Engine — Hybrid H3 Spatial + User Economics
 *
 * Combines pre-computed H3 resolution-9 spatial sub-scores from real Chennai
 * OpenStreetMap data with live user-entered rent/overhead/margin inputs.
 *
 * Sub-score composition (0-100 total):
 *   - Competition Density:  0-40  (from H3 cell, category-specific)
 *   - Demand Anchor Index:  0-35  (from H3 cell, shared across categories)
 *   - Rent-to-Demand Fit:   0-25  (live user input vs. zone benchmark)
 *
 * The H3 cell also provides:
 *   - Street Accessibility Score (0-15) — baked into the spatial score
 *   - Data Confidence % (0-100) — transparency signal
 *   - Up to 12 nearest competitors & 12 nearest anchors with real OSM names
 */

const toFiniteNumber = (value) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
};

/**
 * Calculates required daily customers to cover monthly rent + fixed overhead.
 * Safely guards against non-positive costs or margin without returning NaN/Infinity.
 */
export function calculateBreakEvenCustomersPerDay({
  rent,
  overhead,
  marginPerCustomer,
}) {
  const safeRent = Math.max(0, toFiniteNumber(rent));
  const safeOverhead = Math.max(0, toFiniteNumber(overhead));
  const totalMonthlyCost = safeRent + safeOverhead;

  if (totalMonthlyCost <= 0) {
    return 0;
  }

  const safeMargin = toFiniteNumber(marginPerCustomer);
  if (safeMargin <= 0) {
    return null;
  }

  return Math.ceil(totalMonthlyCost / (safeMargin * 30));
}

/**
 * Rent-to-Demand Fit sub-score (0-25 points, 25% weight).
 * Compares entered monthly rent against a benchmark.
 */
export function calculateRentFitScore(rent, benchmarkRent) {
  const safeRent = toFiniteNumber(rent);
  const safeBenchmark = Math.max(0, toFiniteNumber(benchmarkRent));

  if (safeRent <= 0) {
    return 25;
  }
  if (safeBenchmark <= 0) {
    return 0;
  }

  return Math.max(0, Math.min(25, Math.round(25 * (safeBenchmark / safeRent))));
}

/**
 * Maps total suitability score (0-100) to a transparent risk tier.
 */
export function getRiskTier(totalScore) {
  if (totalScore >= 70) {
    return { label: 'High Fit', tone: 'high-fit' };
  }
  if (totalScore >= 40) {
    return { label: 'Moderate Fit', tone: 'moderate-fit' };
  }
  return { label: 'High Risk', tone: 'high-risk' };
}

// ----- Legacy zone-based scoring (fallback for sample data) -----

export function calculateCompetitionScore(pois = [], category) {
  const matchingCompetitors = pois.filter(
    (poi) => poi.type === 'competitor' && poi.category === category
  ).length;

  const score = Math.max(0, 40 - matchingCompetitors * 10);
  return { score, matchingCompetitors };
}

export function calculateAnchorScore(pois = []) {
  const anchors = pois.filter((poi) => poi.type === 'anchor');
  const rawAnchorWeight = anchors.reduce(
    (sum, poi) => sum + Math.max(0, toFiniteNumber(poi.weight)),
    0
  );

  const score = Math.min(35, Math.max(0, Math.round(rawAnchorWeight)));
  return { score, anchorCount: anchors.length, rawAnchorWeight };
}

/**
 * Legacy evaluation using sample zone data (zones.json).
 */
export function evaluateSpotFitLegacy({
  zone,
  category,
  rent,
  overhead,
  marginPerCustomer,
}) {
  const pois = zone?.pois ?? [];
  const benchmarkRent = zone?.benchmarkRent ?? 0;

  const { score: competitionScore, matchingCompetitors } =
    calculateCompetitionScore(pois, category);
  const { score: anchorScore, anchorCount, rawAnchorWeight } =
    calculateAnchorScore(pois);
  const rentFitScore = calculateRentFitScore(rent, benchmarkRent);

  const totalScore = Math.min(
    100,
    Math.max(0, Math.round(competitionScore + anchorScore + rentFitScore))
  );
  const tier = getRiskTier(totalScore);
  const breakEvenCustomersPerDay = calculateBreakEvenCustomersPerDay({
    rent,
    overhead,
    marginPerCustomer,
  });

  return {
    totalScore,
    tier,
    breakEvenCustomersPerDay,
    confidence: null,
    streetAccessScore: null,
    nearestRoadMeters: null,
    h3Index: null,
    subScores: {
      competition: {
        score: competitionScore,
        max: 40,
        weightLabel: '40%',
        matchingCompetitors,
      },
      anchors: {
        score: anchorScore,
        max: 35,
        weightLabel: '35%',
        anchorCount,
        rawAnchorWeight,
      },
      rentFit: {
        score: rentFitScore,
        max: 25,
        weightLabel: '25%',
        benchmarkRent,
      },
    },
  };
}

// ----- H3 Spatial evaluation (real OSM data) -----

/**
 * Estimate a benchmark rent for an H3 cell based on its spatial score.
 * Better-scoring locations correlate with higher market rents in Chennai.
 * Range: ~₹20,000 (low-demand) to ~₹70,000 (prime high-street).
 */
function estimateBenchmarkRent(spatialScore) {
  // spatialScore is 0-75; map to ₹20k-₹70k
  return Math.round(20000 + (spatialScore / 75) * 50000);
}

/**
 * Primary evaluation using H3 pre-computed spatial scores + user economics.
 *
 * @param {object} cellData  - The H3 cell entry from chennai_h3_scores.json
 * @param {string} category  - "Cafe" | "Pharmacy" | "Bakery"
 * @param {number} rent      - Monthly rent in INR
 * @param {number} overhead  - Monthly fixed overhead in INR
 * @param {number} marginPerCustomer - Gross margin per customer in INR
 * @param {string} h3Index   - The H3 cell index string
 * @param {object} poisIndex - Full POI lookup { id: poiObj }
 */
export function evaluateSpotFitH3({
  cellData,
  category,
  rent,
  overhead,
  marginPerCustomer,
  h3Index,
  poisIndex,
}) {
  const catData = cellData.categories?.[category];
  if (!catData) {
    return null;
  }

  const competitionScore = catData.competitionScore ?? 0;
  const anchorScore = catData.anchorScore ?? 0;
  const matchingCompetitors = catData.matchingCompetitors ?? 0;
  const spatialScore = catData.spatialScore ?? 0;

  const benchmarkRent = estimateBenchmarkRent(spatialScore);
  const rentFitScore = calculateRentFitScore(rent, benchmarkRent);

  const totalScore = Math.min(
    100,
    Math.max(0, Math.round(competitionScore + anchorScore + rentFitScore))
  );
  const tier = getRiskTier(totalScore);
  const breakEvenCustomersPerDay = calculateBreakEvenCustomersPerDay({
    rent,
    overhead,
    marginPerCustomer,
  });

  // Resolve nearest competitors and anchors from POI index
  const nearestCompetitors = (cellData.nearestCompetitors ?? []).map(
    ([poiId, distM]) => {
      const poi = poisIndex?.[poiId];
      return poi
        ? { ...poi, distanceMeters: distM }
        : { id: poiId, name: poiId, distanceMeters: distM };
    }
  );

  const nearestAnchors = (cellData.nearestAnchors ?? []).map(
    ([poiId, distM]) => {
      const poi = poisIndex?.[poiId];
      return poi
        ? { ...poi, distanceMeters: distM }
        : { id: poiId, name: poiId, distanceMeters: distM };
    }
  );

  return {
    totalScore,
    tier,
    breakEvenCustomersPerDay,
    confidence: cellData.confidence ?? 0,
    streetAccessScore: cellData.streetAccessScore ?? 0,
    nearestRoadMeters: cellData.nearestRoadMeters ?? null,
    h3Index,
    nearestCompetitors,
    nearestAnchors,
    subScores: {
      competition: {
        score: competitionScore,
        max: 40,
        weightLabel: '40%',
        matchingCompetitors,
      },
      anchors: {
        score: anchorScore,
        max: 35,
        weightLabel: '35%',
        anchorCount: cellData.nearbyAnchorCount ?? 0,
        rawAnchorWeight: anchorScore,
      },
      rentFit: {
        score: rentFitScore,
        max: 25,
        weightLabel: '25%',
        benchmarkRent,
      },
    },
  };
}
