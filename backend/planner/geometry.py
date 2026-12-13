"""HERE flexible polyline decoding and distance-based route checkpoints."""

from __future__ import annotations

from datetime import datetime, timedelta
from math import asin, cos, radians, sin, sqrt

_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
_VALUES = {character: index for index, character in enumerate(_ALPHABET)}
METERS_PER_MILE = 1609.344


def decode_flexible_polyline(encoded: str) -> list[list[float]]:
    values = [_VALUES[character] for character in encoded]
    position = 0

    def unsigned() -> int:
        nonlocal position
        result = 0
        shift = 0
        while True:
            if position >= len(values):
                raise ValueError("Truncated flexible polyline")
            value = values[position]
            position += 1
            result |= (value & 31) << shift
            if not value & 32:
                return result
            shift += 5

    def signed() -> int:
        value = unsigned()
        return -(value >> 1) - 1 if value & 1 else value >> 1

    if unsigned() != 1:
        raise ValueError("Unsupported flexible polyline version")
    header = unsigned()
    precision = 10 ** (header & 15)
    third_dimension = (header >> 4) & 7
    latitude = longitude = 0
    coordinates = []
    while position < len(values):
        latitude += signed()
        longitude += signed()
        if third_dimension:
            signed()
        coordinates.append([round(longitude / precision, 6), round(latitude / precision, 6)])
    return coordinates


def haversine_meters(start: list[float], end: list[float]) -> float:
    lon1, lat1 = map(radians, start)
    lon2, lat2 = map(radians, end)
    delta_lat = lat2 - lat1
    delta_lon = lon2 - lon1
    value = sin(delta_lat / 2) ** 2 + cos(lat1) * cos(lat2) * sin(delta_lon / 2) ** 2
    return 2 * 6_371_000 * asin(sqrt(value))


def checkpoints_for_route(
    geometry: list[list[float]], distance_miles: float, duration_seconds: int,
    departure: datetime, spacing_miles: int,
) -> list[dict]:
    if len(geometry) < 2 or distance_miles <= 0:
        raise ValueError("Route has no usable geometry")
    cumulative = [0.0]
    for start, end in zip(geometry, geometry[1:]):
        cumulative.append(cumulative[-1] + haversine_meters(start, end))
    if cumulative[-1] <= 0:
        raise ValueError("Route has no distance")

    target_miles = [float(mile) for mile in range(0, int(distance_miles), spacing_miles)]
    if not target_miles or target_miles[-1] != distance_miles:
        target_miles.append(distance_miles)
    if len(target_miles) > 350:
        raise ValueError("Route is too long for the selected checkpoint spacing")

    points = []
    segment = 1
    for mile in target_miles:
        fraction = mile / distance_miles
        target = fraction * cumulative[-1]
        while segment < len(cumulative) - 1 and cumulative[segment] < target:
            segment += 1
        start_distance, end_distance = cumulative[segment - 1], cumulative[segment]
        blend = (target - start_distance) / (end_distance - start_distance) if end_distance > start_distance else 0
        start, end = geometry[segment - 1], geometry[segment]
        longitude = start[0] + blend * (end[0] - start[0])
        latitude = start[1] + blend * (end[1] - start[1])
        eta = departure + timedelta(seconds=duration_seconds * fraction)
        points.append({
            "mile": round(mile, 1),
            "lon": round(longitude, 5),
            "lat": round(latitude, 5),
            "eta": eta.isoformat(),
        })
    return points
