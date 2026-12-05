"""Build display-only sea geometry from Natural Earth coastlines and OSM harbour water.

Requires numpy and shapely. Run from the repository root. Source downloads are cached;
the application only ships the generated, small JSON file and needs no Python runtime.
"""
import argparse
import heapq
import json
import math
from pathlib import Path
import urllib.request
import xml.etree.ElementTree as ET

import numpy as np
from shapely import contains_xy, make_valid, prepare
from shapely.geometry import LineString, Point, Polygon, box, shape
from shapely.ops import polygonize, unary_union

LAND_URL = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_land.geojson"
OSM_URL = "https://api.openstreetmap.org/api/0.6/map?bbox=110.38,1.54,110.56,1.73"
# Road access and waterfront positions are separate: trucks never drive into the sea.
PORTS = [
    {"id": "northport", "name": "Northport, Port Klang", "region": "peninsula", "access": [3.01815, 101.36465], "berth": [3.01815, 101.3628]},
    {"id": "westports", "name": "Westports, Port Klang", "region": "peninsula", "access": [2.9463, 101.3142], "berth": [2.948, 101.305]},
    {"id": "pending", "name": "Pending Terminal, Kuching", "region": "sarawak", "access": [1.5500, 110.3967], "berth": [1.55042, 110.397909]},
    {"id": "senari", "name": "Senari Terminal, Kuching", "region": "sarawak", "access": [1.6129, 110.4475], "berth": [1.616, 110.4517]},
]


def download(url, path):
    if not path.exists():
        request = urllib.request.Request(url, headers={"User-Agent": "RForce-Hackathon-Map/1.0"})
        path.write_bytes(urllib.request.urlopen(request, timeout=45).read())


def harbour_water(path):
    root = ET.parse(path).getroot()
    nodes = {n.attrib["id"]: (float(n.attrib["lon"]), float(n.attrib["lat"])) for n in root.findall("node")}
    ways = {w.attrib["id"]: w for w in root.findall("way")}
    tags = lambda e: {t.attrib["k"]: t.attrib["v"] for t in e.findall("tag")}
    coordinates = lambda w: [nodes[n.attrib["ref"]] for n in w.findall("nd")]
    is_water = lambda t: t.get("natural") == "water" or t.get("waterway") == "riverbank"
    water = []
    for way in ways.values():
        pts, t = coordinates(way), tags(way)
        if is_water(t) and len(pts) > 3 and pts[0] == pts[-1]:
            water.append(make_valid(Polygon(pts)))
        # Preserve mapped river centre lines where a polygon is not included in this OSM extract.
        if t.get("waterway") == "river" and len(pts) > 1:
            water.append(LineString(pts).buffer(0.00035))
    for relation in root.findall("relation"):
        if not is_water(tags(relation)):
            continue
        rings = {"outer": [], "inner": []}
        for member in relation.findall("member"):
            way = ways.get(member.attrib.get("ref"))
            if member.attrib.get("type") == "way" and way is not None:
                rings[member.attrib.get("role") or "outer"].append(LineString(coordinates(way)))
        outer = unary_union(list(polygonize(unary_union(rings["outer"]))))
        inner = unary_union(list(polygonize(unary_union(rings["inner"]))))
        water.append(outer.difference(inner))
    return unary_union(water)


def water_path(start, end, land, bounds, step, clearance=0):
    """A* on a water grid; every edge and simplification is checked against land."""
    west, south, east, north = bounds
    xs, ys = np.arange(west, east + step, step), np.arange(south, north + step, step)
    obstacle = land.buffer(clearance) if clearance else land
    prepare(obstacle)
    xx, yy = np.meshgrid(xs, ys)
    wet = ~contains_xy(obstacle, xx, yy)

    def cell(point):
        x, y = round((point[0] - west) / step), round((point[1] - south) / step)
        candidates = [(math.hypot(i - x, j - y), i, j) for i in range(max(0, x - 12), min(len(xs), x + 13)) for j in range(max(0, y - 12), min(len(ys), y + 13)) if wet[j, i]]
        if not candidates:
            raise ValueError(f"No water near {point}")
        _, i, j = min(candidates)
        return i, j

    origin, destination = cell(start), cell(end)
    queue = [(0, origin)]
    scores, parent = {origin: 0}, {}
    seen = set()
    while queue:
        _, current = heapq.heappop(queue)
        if current in seen:
            continue
        if current == destination:
            break
        seen.add(current)
        x, y = current
        for dx, dy in [(-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)]:
            i, j = x + dx, y + dy
            if not (0 <= i < len(xs) and 0 <= j < len(ys) and wet[j, i]):
                continue
            if dx and dy and (not wet[y, i] or not wet[j, x]):
                continue
            cost = scores[current] + math.hypot(dx, dy)
            if cost >= scores.get((i, j), math.inf):
                continue
            edge = LineString([(xs[x], ys[y]), (xs[i], ys[j])])
            if edge.intersects(obstacle):
                continue
            scores[i, j], parent[i, j] = cost, current
            heapq.heappush(queue, (cost + math.dist((i, j), destination), (i, j)))
    else:
        raise ValueError(f"No water path from {start} to {end}")
    cells, current = [destination], destination
    while current != origin:
        current = parent[current]
        cells.append(current)
    points = [(float(xs[i]), float(ys[j])) for i, j in reversed(cells)]
    # Greedy line-of-sight compression keeps coast and island avoidance intact.
    result, index = [points[0]], 0
    while index < len(points) - 1:
        next_index = len(points) - 1
        while next_index > index + 1 and LineString([points[index], points[next_index]]).intersects(obstacle):
            next_index -= 1
        result.append(points[next_index])
        index = next_index
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cache-dir", type=Path, default=Path(".cache/sea-geodata"))
    parser.add_argument("--output", type=Path, default=Path("src/modules/navigation/data/sea-corridors.json"))
    args = parser.parse_args()
    args.cache_dir.mkdir(parents=True, exist_ok=True)
    download(LAND_URL, args.cache_dir / "land.geojson")
    download(OSM_URL, args.cache_dir / "kuching.osm")
    region = box(100, 0.7, 111, 4.0)
    land = unary_union([make_valid(shape(f["geometry"])).intersection(region) for f in json.loads((args.cache_dir / "land.geojson").read_text(encoding="utf-8"))["features"]])
    water = harbour_water(args.cache_dir / "kuching.osm")
    kuching_land = land.difference(water)
    # Port Klang's published northern approach: berth -> Elbow -> buoys 11/3/1 -> pilot station.
    north_approach = [(101.3628, 3.01815), (101.36, 3.041667), (101.34, 3.066667), (101.261667, 3.16), (101.243333, 3.175), (101.218333, 3.2)]
    west_approach = [(101.305, 2.948)] + water_path((101.305, 2.948), (101.251667, 2.833333), land, (101.20, 2.80, 101.34, 3.00), 0.001)
    offshore = (110.57, 1.76)
    routes, validation = [], []
    for source in PORTS[:2]:
        approach = north_approach if source["id"] == "northport" else west_approach
        ocean = water_path(approach[-1], offshore, land, (100.5, 0.8, 110.8, 3.8), 0.01, clearance=0.008)
        for destination in PORTS[2:]:
            berth = destination["berth"][::-1]
            river = water_path(offshore, berth, kuching_land, (110.375, 1.535, 110.60, 1.79), 0.0005)
            points = approach + ocean + river + [tuple(berth)]
            positions = [[round(lat, 6), round(lng, 6)] for lng, lat in points]
            crossing = LineString([(lng, lat) for lat, lng in positions]).intersection(kuching_land)
            if crossing.length > 0.00001:
                raise ValueError(f"Generated corridor {source['id']} to {destination['id']} crosses land: {crossing.wkt}")
            routes.append({"from": source["id"], "to": destination["id"], "positions": positions})
            validation.append({"from": source["id"], "to": destination["id"], "points": len(points), "landCrossingDegrees": crossing.length})
    output = {"ports": PORTS, "corridors": routes, "sources": {"land": LAND_URL, "waterways": OSM_URL, "waterwaysLicense": "OpenStreetMap contributors, ODbL 1.0", "approach": "https://www.pka.gov.my/phocadownload/Publication/MARINE%20HANDBOOK%20LPK.pdf", "use": "Coast-aware map display; not vessel navigation, bathymetry or a sailing schedule"}}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps(validation, indent=2))


if __name__ == "__main__":
    main()
