#!/usr/bin/env python3
"""Pre-computes Uber H3 resolution-9 spatial scores across Chennai from raw OSM data."""

import json
import math
from collections import defaultdict
from pathlib import Path

import h3

ROOT_DIR = Path(__file__).resolve().parent.parent
INPUT_PATH = ROOT_DIR / "data" / "raw_chennai_osm.json"
OUTPUT_PATH = ROOT_DIR / "tmp" / "chennai_h3_scores.json"

H3_RESOLUTION = 9
SEARCH_RADIUS_KM = 1.5
EARTH_RADIUS_KM = 6371.0
GRID_CELL_DEG = 0.015  # ~1.67 km spatial index bucket

CATEGORIES = ("Cafe", "Pharmacy", "Bakery")

# Category competition weights by OSM subType
CATEGORY_COMPETITION_WEIGHTS = {
    "Cafe": {
        "amenity=cafe": 1.0,
        "amenity=restaurant": 0.45,
        "amenity=fast_food": 0.45,
    },
    "Pharmacy": {
        "amenity=pharmacy": 1.0,
    },
    "Bakery": {
        "shop=bakery": 1.0,
        "amenity=cafe": 0.25,
    },
}

DEMO_ZONES = [
    ("T. Nagar", 13.0418, 80.2341),
    ("Adyar", 13.0012, 80.2565),
    ("Anna Nagar", 13.0850, 80.2101),
]


def haversine_km(lat1, lng1, lat2, lng2):
    """Great-circle distance in kilometers between two lat/lng points."""
    rlat1 = math.radians(lat1)
    rlat2 = math.radians(lat2)
    dlat = math.radians(lat2 - lat1)
    dlng = math.radians(lng2 - lng1)

    a = (
        math.sin(dlat / 2.0) ** 2
        + math.cos(rlat1) * math.cos(rlat2) * math.sin(dlng / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return EARTH_RADIUS_KM * c


def bucket_key(lat, lng):
    """Spatial hash bucket key (~1.67 km grid)."""
    return (int(math.floor(lat / GRID_CELL_DEG)), int(math.floor(lng / GRID_CELL_DEG)))


def build_spatial_index(items):
    """Group items into 0.015-deg grid buckets for fast 1.5 km neighbor lookups."""
    index = defaultdict(list)
    for item in items:
        index[bucket_key(item["lat"], item["lng"])].append(item)
    return index


def query_nearby(index, lat, lng, radius_km=SEARCH_RADIUS_KM):
    """Return list of (item, dist_km) within radius_km of (lat, lng)."""
    bi, bj = bucket_key(lat, lng)
    nearby = []
    for di in (-1, 0, 1):
        for dj in (-1, 0, 1):
            for item in index.get((bi + di, bj + dj), ()):
                d_km = haversine_km(lat, lng, item["lat"], item["lng"])
                if d_km <= radius_km:
                    nearby.append((item, d_km))
    return nearby


def score_cell(cell_lat, cell_lng, comp_index, anchor_index, road_index):
    """Compute category sub-scores, street access, confidence, and nearest POIs."""
    near_comp = query_nearby(comp_index, cell_lat, cell_lng)
    near_anch = query_nearby(anchor_index, cell_lat, cell_lng)
    near_road = query_nearby(road_index, cell_lat, cell_lng)

    # Street Accessibility (0-15) based on nearest primary/secondary road midpoint
    if near_road:
        nearest_road_km = min(d for _, d in near_road)
        street_access_score = round(math.exp(-4.0 * nearest_road_km) * 15.0, 2)
    else:
        nearest_road_km = None
        street_access_score = 0.0

    # Demand Anchor / Footfall Proxy (0-35) with exp(-2.2 * d_km) decay
    decayed_anchor_sum = sum(
        anchor["weight"] * math.exp(-2.2 * d_km) for anchor, d_km in near_anch
    )
    anchor_score = round(35.0 * (1.0 - math.exp(-decayed_anchor_sum / 45.0)))
    anchor_score = max(0, min(35, anchor_score))

    # Data Confidence (0-100%) from nearby POI/road count and OSM tag richness
    nearby_all_count = len(near_comp) + len(near_anch) + len(near_road)
    if nearby_all_count > 0:
        total_tags = (
            sum(c["tagsCount"] for c, _ in near_comp)
            + sum(a["tagsCount"] for a, _ in near_anch)
            + sum(r["tagsCount"] for r, _ in near_road)
        )
        avg_tags = total_tags / nearby_all_count
        count_factor = min(1.0, nearby_all_count / 45.0)
        tag_factor = min(1.0, avg_tags / 6.0)
        confidence = round(100.0 * (0.7 * count_factor + 0.3 * tag_factor))
        confidence = max(10, min(99, confidence))
    else:
        confidence = 5

    # Per-category Competition Penalty (0-40) & combined Spatial Score (0-75)
    categories_out = {}
    for category in CATEGORIES:
        weights_map = CATEGORY_COMPETITION_WEIGHTS[category]
        decayed_comp_load = 0.0
        matching_count = 0

        for comp, d_km in near_comp:
            w = weights_map.get(comp["subType"], 0.0)
            if w > 0.0:
                decayed_comp_load += w * math.exp(-3.5 * d_km)
                if comp["category"] == category:
                    matching_count += 1

        competition_score = round(40.0 * math.exp(-0.22 * decayed_comp_load))
        competition_score = max(0, min(40, competition_score))

        # Combine 0-40 competition + 0-35 anchors + 0-15 street access -> 0-75 spatial score
        spatial_score = round(
            competition_score
            + (anchor_score * (25.0 / 35.0))
            + (street_access_score * (10.0 / 15.0))
        )
        spatial_score = max(0, min(75, spatial_score))

        categories_out[category] = {
            "competitionScore": competition_score,
            "anchorScore": anchor_score,
            "spatialScore": spatial_score,
            "matchingCompetitors": matching_count,
        }

    # Nearest 12 competitors and 12 anchors for map inspection
    near_comp_sorted = sorted(near_comp, key=lambda x: x[1])[:12]
    near_anch_sorted = sorted(near_anch, key=lambda x: x[1])[:12]

    return {
        "lat": round(cell_lat, 6),
        "lng": round(cell_lng, 6),
        "streetAccessScore": round(street_access_score, 1),
        "nearestRoadMeters": round(nearest_road_km * 1000) if nearest_road_km is not None else None,
        "confidence": confidence,
        "nearbyAnchorCount": len(near_anch),
        "categories": categories_out,
        "nearestCompetitors": [
            [comp["id"], round(d_km * 1000)] for comp, d_km in near_comp_sorted
        ],
        "nearestAnchors": [
            [anch["id"], round(d_km * 1000)] for anch, d_km in near_anch_sorted
        ],
    }


def main():
    print(f"Loading raw OSM data from {INPUT_PATH}...")
    with INPUT_PATH.open("r", encoding="utf-8") as f:
        raw = json.load(f)

    competitors = raw.get("competitors", [])
    anchors = raw.get("anchors", [])
    roads = raw.get("roads", [])
    print(
        f"Loaded {len(competitors)} competitors, {len(anchors)} anchors, "
        f"{len(roads)} roads."
    )

    # 1. Collect candidate H3 resolution-9 cells + 1-ring neighbors
    candidate_cells = set()
    for item in (*competitors, *anchors, *roads):
        cell = h3.latlng_to_cell(item["lat"], item["lng"], H3_RESOLUTION)
        candidate_cells.update(h3.grid_disk(cell, 1))

    # Also ensure demo zone centers are always included
    for _, zlat, zlng in DEMO_ZONES:
        zcell = h3.latlng_to_cell(zlat, zlng, H3_RESOLUTION)
        candidate_cells.update(h3.grid_disk(zcell, 1))

    print(f"Scoring {len(candidate_cells)} candidate H3 resolution-{H3_RESOLUTION} cells...")

    comp_index = build_spatial_index(competitors)
    anchor_index = build_spatial_index(anchors)
    road_index = build_spatial_index(roads)

    cells_out = {}
    for cell_id in sorted(candidate_cells):
        clat, clng = h3.cell_to_latlng(cell_id)
        cells_out[cell_id] = score_cell(
            clat, clng, comp_index, anchor_index, road_index
        )

    # Compact POI lookup index referenced by cell nearestCompetitors/nearestAnchors
    pois_index = {}
    for comp in competitors:
        pois_index[comp["id"]] = {
            "id": comp["id"],
            "name": comp["name"],
            "type": "competitor",
            "category": comp["category"],
            "subType": comp["subType"],
            "anchorType": "Retail Competitor",
            "weight": 0,
            "lat": comp["lat"],
            "lng": comp["lng"],
        }
    for anch in anchors:
        pois_index[anch["id"]] = {
            "id": anch["id"],
            "name": anch["name"],
            "type": "anchor",
            "category": "All",
            "subType": anch["subType"],
            "anchorType": anch["anchorType"],
            "weight": anch["weight"],
            "lat": anch["lat"],
            "lng": anch["lng"],
        }

    output = {
        "metadata": {
            "city": "Chennai",
            "h3Resolution": H3_RESOLUTION,
            "searchRadiusKm": SEARCH_RADIUS_KM,
            "totalCells": len(cells_out),
            "totalIndexedPois": len(pois_index),
        },
        "pois": pois_index,
        "cells": cells_out,
    }

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT_PATH.open("w", encoding="utf-8") as f:
        json.dump(output, f, separators=(",", ":"), ensure_ascii=False)

    size_mb = OUTPUT_PATH.stat().st_size / (1024 * 1024)
    print(f"\nSaved H3 spatial grid to: {OUTPUT_PATH}")
    print(f"Total H3 cells: {len(cells_out)} | File size: {size_mb:.2f} MB")

    print("\nSample H3 Scores for Chennai Demo Zones (Cafe):")
    for zname, zlat, zlng in DEMO_ZONES:
        zcell = h3.latlng_to_cell(zlat, zlng, H3_RESOLUTION)
        cdata = cells_out[zcell]
        cafe = cdata["categories"]["Cafe"]
        print(
            f"  - {zname} ({zcell}): spatial={cafe['spatialScore']}/75 "
            f"[comp={cafe['competitionScore']}/40, anch={cafe['anchorScore']}/35, "
            f"road={cdata['streetAccessScore']}/15], confidence={cdata['confidence']}%"
        )


if __name__ == "__main__":
    main()
