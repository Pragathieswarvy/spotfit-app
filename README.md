# SpotFit — Retail Location Suitability Engine (Chennai)

A zero-cost spatial intelligence web app built during a local-business hackathon and expanded into a full H3 hexagonal scoring engine for Chennai. SpotFit helps aspiring founders and commercial brokers evaluate street-level viability for **Cafés**, **Pharmacies**, and **Bakeries** using real OpenStreetMap data and live unit-economics math.

---

## Highlights & Metrics
- **7,063 real Chennai OpenStreetMap signals** harvested across 6 latitude bands (`1,632` competitors, `1,944` demand anchors, `3,487` arterial road midpoints) via the Overpass API.
- **3,235 Uber H3 Resolution-9 hexagons** (`~174m` cells) pre-computed in `public/data/chennai_h3_scores.json` for instant, zero-backend browser lookups.
- **Transparent scoring engine:** combines distance-decayed competition density (`0–40`), demand anchor footfall proxy (`0–35`), arterial road accessibility (`0–15`), and live rent-to-demand fit (`0–25`), paired with a **Data Confidence %** badge.
- **Interactive SaaS flow:** click-anywhere map auditing, H3 hexagon boundary rendering, real OSM POI popups, break-even daily customer calculator, locked preview → simulated checkout (`₹499`/report, `₹1,999`/mo broker plan) → print/PDF report.

## Tech Stack
- **Frontend:** React, Vite, Leaflet, `h3-js`
- **Data Pipeline:** Python (standard library), OpenStreetMap Overpass API, Uber H3 (`h3`)

## Architecture
1. **Phase 1 (`scripts/fetch_chennai_osm.py`):** Queries Overpass API across 6 Chennai latitude slices with automatic retry/backoff and deduplicates elements into `data/raw_chennai_osm.json`.
2. **Phase 2 (`scripts/build_h3_grid.py`):** Converts POIs and arterial roads to H3 Res-9 cells, applies exponential distance-decay ($e^{-\lambda d}$) via Haversine distance, computes data confidence, and exports `public/data/chennai_h3_scores.json`.
3. **Phase 3 (`src/`):** Loads the pre-computed H3 grid once on startup, handles click-anywhere map lookups with `latLngToCell` / `cellToBoundary`, and combines spatial scores with user-entered rent/margin inputs.

## Run Locally
```bash
npm install
npm run dev
