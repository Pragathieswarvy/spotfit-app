#!/usr/bin/env python3
"""Zero-cost Overpass API ingestion script for Chennai retail & transit POIs."""

import http.client
import json
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
]

# Chennai bounding box: (south, west, north, east) = (12.90, 80.14, 13.16, 80.31)
# Split into 6 latitude bands so dense central zones stay fast on Overpass.
CHENNAI_SLICES = [
    ("Chennai Band 1 (12.90-12.94)", (12.90, 80.14, 12.94, 80.31)),
    ("Chennai Band 2 (12.94-12.98)", (12.94, 80.14, 12.98, 80.31)),
    ("Chennai Band 3 (12.98-13.03)", (12.98, 80.14, 13.03, 80.31)),
    ("Chennai Band 4 (13.03-13.07)", (13.03, 80.14, 13.07, 80.31)),
    ("Chennai Band 5 (13.07-13.11)", (13.07, 80.14, 13.11, 80.31)),
    ("Chennai Band 6 (13.11-13.16)", (13.11, 80.14, 13.16, 80.31)),
]

REQUEST_PAUSE_SECONDS = 2.0
MAX_RETRIES = 4
USER_AGENT = "SpotFit-MVP-Ingestion/1.0 (https://github.com/spotfit-mvp)"

OUTPUT_PATH = Path(__file__).resolve().parent.parent / "data" / "raw_chennai_osm.json"


def build_overpass_query(bbox):
    """Build a compact Overpass QL query for competitors, anchors, and arterial roads."""
    south, west, north, east = bbox
    b = f"{south},{west},{north},{east}"
    return f"""
[out:json][timeout:60][bbox:{b}];
(
  nw["amenity"~"^(cafe|pharmacy|restaurant|fast_food|college|university|hospital|marketplace)$"];
  nw["shop"="bakery"];
  nw["railway"="station"];
  nw["station"="subway"];
  node["highway"="bus_stop"];
  nw["office"="it"];
  way["highway"~"^(primary|secondary)$"];
);
out center tags qt;
""".strip()


def fetch_overpass_slice(slice_name, bbox):
    """Fetch a single bounding-box slice with retry logic on HTTP 429/504."""
    query = build_overpass_query(bbox)
    payload = urllib.parse.urlencode({"data": query}).encode("utf-8")

    for attempt in range(1, MAX_RETRIES + 1):
        endpoint = OVERPASS_ENDPOINTS[(attempt - 1) % len(OVERPASS_ENDPOINTS)]
        req = urllib.request.Request(
            endpoint,
            data=payload,
            headers={
                "User-Agent": USER_AGENT,
                "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=75) as resp:
                raw = resp.read().decode("utf-8")
                return json.loads(raw)
        except urllib.error.HTTPError as err:
            if err.code in (429, 504, 502, 503) and attempt < MAX_RETRIES:
                wait_sec = attempt * 3
                print(
                    f"  [Retry {attempt}/{MAX_RETRIES - 1}] {slice_name}: "
                    f"HTTP {err.code} from {endpoint}, waiting {wait_sec}s...",
                    flush=True,
                )
                time.sleep(wait_sec)
                continue
            raise
        except (
            OSError,
            http.client.HTTPException,
            json.JSONDecodeError,
        ) as err:
            if attempt < MAX_RETRIES:
                wait_sec = attempt * 3
                print(
                    f"  [Retry {attempt}/{MAX_RETRIES - 1}] {slice_name}: "
                    f"{err}, waiting {wait_sec}s...",
                    flush=True,
                )
                time.sleep(wait_sec)
                continue
            raise

    return {"elements": []}


def extract_coords(element):
    """Extract (lat, lng) from a node or `out center` way/relation."""
    if "lat" in element and "lon" in element:
        return float(element["lat"]), float(element["lon"])
    center = element.get("center")
    if isinstance(center, dict) and "lat" in center and "lon" in center:
        return float(center["lat"]), float(center["lon"])
    return None


def classify_element(element):
    """Classify an Overpass element into competitors, anchors, and/or roads."""
    tags = element.get("tags") or {}
    coords = extract_coords(element)
    if coords is None:
        return []

    lat, lng = coords
    osm_id = f"{element.get('type', 'node')}/{element.get('id')}"
    name = (
        tags.get("name")
        or tags.get("name:en")
        or tags.get("ref")
        or f"Unnamed ({osm_id})"
    )
    tags_count = len(tags)

    base = {
        "id": osm_id,
        "name": name,
        "lat": round(lat, 6),
        "lng": round(lng, 6),
        "tagsCount": tags_count,
    }

    results = []
    amenity = tags.get("amenity")
    shop = tags.get("shop")
    railway = tags.get("railway")
    station = tags.get("station")
    highway = tags.get("highway")
    office = tags.get("office")

    # 1. Competitors -> mapped cleanly to Cafe / Pharmacy / Bakery
    if amenity == "cafe":
        results.append(("competitors", {**base, "subType": "amenity=cafe", "category": "Cafe"}))
    elif amenity == "restaurant":
        results.append(("competitors", {**base, "subType": "amenity=restaurant", "category": "Cafe"}))
    elif amenity == "fast_food":
        results.append(("competitors", {**base, "subType": "amenity=fast_food", "category": "Cafe"}))
    elif amenity == "pharmacy":
        results.append(("competitors", {**base, "subType": "amenity=pharmacy", "category": "Pharmacy"}))
    elif shop == "bakery":
        results.append(("competitors", {**base, "subType": "shop=bakery", "category": "Bakery"}))

    # 2. Demand Anchors -> weighted by anchor type
    if railway == "station" or station == "subway":
        sub = "station=subway" if station == "subway" else "railway=station"
        results.append(
            (
                "anchors",
                {
                    **base,
                    "subType": sub,
                    "anchorType": "Metro / Railway",
                    "weight": 18,
                },
            )
        )
    elif amenity in ("college", "university"):
        results.append(
            (
                "anchors",
                {
                    **base,
                    "subType": f"amenity={amenity}",
                    "anchorType": "College / University",
                    "weight": 15,
                },
            )
        )
    elif amenity == "hospital":
        results.append(
            (
                "anchors",
                {
                    **base,
                    "subType": "amenity=hospital",
                    "anchorType": "Hospital",
                    "weight": 15,
                },
            )
        )
    elif amenity == "marketplace":
        results.append(
            (
                "anchors",
                {
                    **base,
                    "subType": "amenity=marketplace",
                    "anchorType": "Commercial Market",
                    "weight": 12,
                },
            )
        )
    elif office == "it":
        results.append(
            (
                "anchors",
                {
                    **base,
                    "subType": "office=it",
                    "anchorType": "IT / Office Park",
                    "weight": 12,
                },
            )
        )
    elif highway == "bus_stop":
        results.append(
            (
                "anchors",
                {
                    **base,
                    "subType": "highway=bus_stop",
                    "anchorType": "Bus Stop",
                    "weight": 6,
                },
            )
        )

    # 3. Arterial Roads (ways only)
    if element.get("type") == "way" and highway in ("primary", "secondary"):
        results.append(
            (
                "roads",
                {
                    **base,
                    "subType": f"highway={highway}",
                },
            )
        )

    return results


def main():
    print("SpotFit Chennai OSM Ingestion (Overpass API)", flush=True)
    print(
        f"Bounding box: (12.90, 80.14, 13.16, 80.31) split into {len(CHENNAI_SLICES)} slices",
        flush=True,
    )

    buckets = {
        "competitors": {},
        "anchors": {},
        "roads": {},
    }

    for idx, (slice_name, bbox) in enumerate(CHENNAI_SLICES, start=1):
        print(f"[{idx}/{len(CHENNAI_SLICES)}] Querying {slice_name} {bbox}...", flush=True)
        data = fetch_overpass_slice(slice_name, bbox)
        elements = data.get("elements", [])
        print(f"  Received {len(elements)} raw OSM elements.", flush=True)

        for el in elements:
            for bucket_name, record in classify_element(el):
                buckets[bucket_name][record["id"]] = record

        if idx < len(CHENNAI_SLICES):
            print(f"  Pausing {REQUEST_PAUSE_SECONDS:.0f}s before next slice...", flush=True)
            time.sleep(REQUEST_PAUSE_SECONDS)

    output = {
        "metadata": {
            "city": "Chennai",
            "boundingBox": [12.90, 80.14, 13.16, 80.31],
            "source": "OpenStreetMap Overpass API",
            "fetchedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "counts": {
                "competitors": len(buckets["competitors"]),
                "anchors": len(buckets["anchors"]),
                "roads": len(buckets["roads"]),
            },
        },
        "competitors": list(buckets["competitors"].values()),
        "anchors": list(buckets["anchors"].values()),
        "roads": list(buckets["roads"].values()),
    }

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT_PATH.open("w", encoding="utf-8") as f:
        json.dump(output, f, indent=2, ensure_ascii=False)

    print("\nIngestion complete!", flush=True)
    print(f"Saved to: {OUTPUT_PATH}", flush=True)
    print(
        f"Summary counts -> competitors: {len(output['competitors'])}, "
        f"anchors: {len(output['anchors'])}, roads: {len(output['roads'])}",
        flush=True,
    )


if __name__ == "__main__":
    main()
