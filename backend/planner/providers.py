"""Card-free geocoding, truck routing and forecast adapters."""

from __future__ import annotations

import asyncio
import json
from bisect import bisect_left
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

from .geometry import METERS_PER_MILE


class ProviderError(Exception):
    pass


async def _json(client: httpx.AsyncClient, url: str, params: dict[str, Any]) -> Any:
    try:
        response = await client.get(url, params=params)
        response.raise_for_status()
        return response.json()
    except (httpx.HTTPError, ValueError) as error:
        raise ProviderError("A map or forecast provider is unavailable. Please try again.") from error


async def geocode(client: httpx.AsyncClient, text: str) -> dict[str, Any]:
    data = await _json(client, "https://nominatim.openstreetmap.org/search", {
        "q": text, "format": "jsonv2", "limit": 1, "countrycodes": "us",
    })
    if not data:
        raise ProviderError(f"No US location found for “{text}”.")
    item = data[0]
    return {
        "label": item.get("display_name", text).split(", United States")[0],
        "lat": float(item["lat"]), "lon": float(item["lon"]),
    }


def _route_from_valhalla(raw: dict, name: str, index: int) -> dict:
    geometry = raw.get("geometry", {}).get("coordinates", [])
    if len(geometry) < 2 or not raw.get("distance") or not raw.get("duration"):
        raise ProviderError("The route provider returned an incomplete truck route.")
    return {
        "id": f"route-{index}", "name": name,
        "distance_miles": round(raw["distance"] / METERS_PER_MILE, 1),
        "duration_seconds": round(raw["duration"]),
        "geometry": geometry,
    }


async def truck_routes(client: httpx.AsyncClient, origin: dict, destination: dict) -> list[dict]:
    """Compare three truck routing preferences; duplicate paths are dropped."""
    locations = [
        {"lat": origin["lat"], "lon": origin["lon"]},
        {"lat": destination["lat"], "lon": destination["lon"]},
    ]
    variants = [
        ("Fastest truck route", {}),
        ("Shortest truck route", {"shortest": True}),
        ("Avoid highways", {"use_highways": 0}),
    ]
    routes = []
    for name, options in variants:
        payload = {
            "locations": locations, "costing": "truck", "units": "miles",
            "format": "osrm", "shape_format": "geojson", "directions_type": "none",
            "costing_options": {"truck": options},
        }
        data = await _json(client, "https://valhalla1.openstreetmap.de/route", {
            "json": json.dumps(payload, separators=(",", ":")),
        })
        if data.get("code") != "Ok" or not data.get("routes"):
            raise ProviderError("No truck route was found between these locations.")
        candidate = _route_from_valhalla(data["routes"][0], name, len(routes) + 1)
        signature = tuple(
            (round(lon, 2), round(lat, 2))
            for lon, lat in candidate["geometry"][::max(1, len(candidate["geometry"]) // 30)]
        )
        if any(signature == route["_signature"] for route in routes):
            continue
        candidate["_signature"] = signature
        routes.append(candidate)
    for route in routes:
        route.pop("_signature")
    if not routes:
        raise ProviderError("No distinct truck routes were found.")
    return routes


def _coordinate_key(point: dict) -> tuple[float, float]:
    return round(point["lat"], 3), round(point["lon"], 3)


async def weather_forecasts(
    client: httpx.AsyncClient, points: list[dict], start: datetime, end: datetime,
) -> dict[tuple[float, float], dict[str, Any]]:
    coordinates = list(dict.fromkeys(_coordinate_key(point) for point in points))
    start_hour = start.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0)
    end_hour = end.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)

    async def fetch_batch(batch: list[tuple[float, float]]) -> list[dict]:
        params = {
            "latitude": ",".join(str(lat) for lat, _ in batch),
            "longitude": ",".join(str(lon) for _, lon in batch),
            "hourly": "wind_speed_10m,rain,showers,snowfall",
            "wind_speed_unit": "mph", "precipitation_unit": "inch",
            "timezone": "GMT", "timeformat": "unixtime",
            "start_hour": start_hour.strftime("%Y-%m-%dT%H:%M"),
            "end_hour": end_hour.strftime("%Y-%m-%dT%H:%M"),
        }
        result = await _json(client, "https://api.open-meteo.com/v1/forecast", params)
        rows = result if isinstance(result, list) else [result]
        if len(rows) != len(batch):
            raise ProviderError("The weather provider returned incomplete locations.")
        return rows

    batches = [coordinates[index:index + 40] for index in range(0, len(coordinates), 40)]
    results = await asyncio.gather(*(fetch_batch(batch) for batch in batches))
    forecasts = {}
    for batch, rows in zip(batches, results):
        for coordinate, row in zip(batch, rows):
            hourly = row.get("hourly") or {}
            required = ("time", "wind_speed_10m", "rain", "showers", "snowfall")
            if any(name not in hourly for name in required):
                raise ProviderError("The weather provider returned incomplete forecast values.")
            snowfall_unit = (row.get("hourly_units") or {}).get("snowfall", "cm")
            forecasts[coordinate] = {"hourly": hourly, "snowfall_unit": snowfall_unit}
    return forecasts


def forecast_at(forecast: dict[str, Any], moment: datetime) -> dict[str, float]:
    hourly = forecast["hourly"]
    hours = hourly["time"]
    timestamp = moment.timestamp()
    next_index = bisect_left(hours, timestamp)
    if next_index >= len(hours):
        raise ProviderError("The trip extends beyond the available forecast.")
    previous_index = max(0, next_index - 1)
    next_hour = hours[next_index]
    previous_hour = hours[previous_index]
    values = [hourly[name][next_index] for name in ("rain", "showers", "snowfall")]
    wind_start = hourly["wind_speed_10m"][previous_index]
    wind_end = hourly["wind_speed_10m"][next_index]
    if any(value is None for value in (*values, wind_start, wind_end)):
        raise ProviderError("Forecast data is missing for a route checkpoint.")
    blend = (timestamp - previous_hour) / (next_hour - previous_hour) if next_hour > previous_hour else 0
    snow_inches = values[2] if forecast["snowfall_unit"] in ("inch", "in") else values[2] / 2.54
    return {
        "wind_mph": round(wind_start + blend * (wind_end - wind_start), 1),
        "rain_in_hr": round(values[0] + values[1], 3),
        "snow_in_hr": round(snow_inches, 3),
    }


def forecast_for_point(forecasts: dict, point: dict, moment: datetime) -> dict[str, float]:
    return forecast_at(forecasts[_coordinate_key(point)], moment)
