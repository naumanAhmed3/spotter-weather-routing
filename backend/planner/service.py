"""Trip orchestration shared by the real and clearly-labelled sample trip."""

from __future__ import annotations

import asyncio
import math
from datetime import datetime, timedelta, timezone
from typing import Callable

import httpx

from .geometry import checkpoints_for_route
from .providers import ProviderError, forecast_for_point, geocode, truck_routes, weather_forecasts
from .risk import assess_weather, choose_route, summarize_route

WeatherGetter = Callable[[dict, dict, datetime], dict[str, float]]

DEMO_ORIGIN = {"label": "Kansas City, MO", "lat": 39.0997, "lon": -94.5786}
DEMO_DESTINATION = {"label": "Denver, CO", "lat": 39.7392, "lon": -104.9903}
DEMO_ROUTES = [
    {
        "id": "route-1", "name": "Via I-70", "distance_miles": 604.0,
        "duration_seconds": 9 * 3600 + 28 * 60,
        "geometry": [[-94.5786, 39.0997], [-95.689, 39.0473], [-97.6114, 38.8403],
                     [-99.3268, 38.8792], [-101.363, 39.36], [-103.6922, 39.2639],
                     [-104.9903, 39.7392]],
    },
    {
        "id": "route-2", "name": "Via I-80 and I-76", "distance_miles": 676.0,
        "duration_seconds": 10 * 3600 + 37 * 60,
        "geometry": [[-94.5786, 39.0997], [-94.8466, 39.7686], [-96.6852, 40.8136],
                     [-98.342, 40.9264], [-100.7654, 41.1239], [-103.2077, 40.6255],
                     [-104.9903, 39.7392]],
    },
    {
        "id": "route-3", "name": "Via US-50 and I-25", "distance_miles": 758.0,
        "duration_seconds": 12 * 3600 + 14 * 60,
        "geometry": [[-94.5786, 39.0997], [-96.666, 38.37], [-97.3301, 37.6872],
                     [-100.0171, 37.7528], [-102.6144, 37.8364], [-104.6091, 38.2544],
                     [-104.8214, 38.8339], [-104.9903, 39.7392]],
    },
]


def _demo_weather(route: dict, point: dict, moment: datetime, departure: datetime) -> dict[str, float]:
    fraction = point["mile"] / route["distance_miles"]
    hour = (moment - departure).total_seconds() / 3600
    pulse = 0.5 + 0.5 * math.sin(hour / 5 + fraction * 5)
    if route["id"] == "route-1":
        wind = 25 + 24 * math.exp(-((fraction - 0.58) / 0.18) ** 2) + 3 * pulse
        rain = 0.03 + 0.56 * math.exp(-((fraction - 0.43) / 0.13) ** 2) * (0.7 + 0.3 * pulse)
        snow = 0.05 + 1.7 * math.exp(-((fraction - 0.78) / 0.1) ** 2)
    elif route["id"] == "route-2":
        wind = 20 + 16 * math.exp(-((fraction - 0.56) / 0.16) ** 2) + 2 * pulse
        rain = 0.02 + 0.24 * math.exp(-((fraction - 0.38) / 0.12) ** 2)
        snow = 0.06 + 1.2 * math.exp(-((fraction - 0.82) / 0.12) ** 2)
    else:
        wind = 17 + 8 * math.exp(-((fraction - 0.48) / 0.2) ** 2) + 2 * pulse
        rain = 0.02 + 0.12 * math.exp(-((fraction - 0.27) / 0.13) ** 2)
        snow = 0.03 + 0.42 * math.exp(-((fraction - 0.74) / 0.15) ** 2)
    return {"wind_mph": round(wind, 1), "rain_in_hr": round(rain, 3), "snow_in_hr": round(snow, 3)}


def assemble_plan(
    routes: list[dict], origin: dict, destination: dict,
    departure: datetime, load_lbs: int, spacing_miles: int,
    weather_for: WeatherGetter, mode: str,
) -> dict:
    planned = []
    for route in routes:
        checkpoints = route["checkpoints"]
        for point in checkpoints:
            weather = weather_for(route, point, datetime.fromisoformat(point["eta"]))
            point["weather"] = weather
            point["risk"] = assess_weather(weather, load_lbs)
        summary = summarize_route(checkpoints, route["duration_seconds"])
        planned.append({
            "id": route["id"], "name": route["name"],
            "distance_miles": route["distance_miles"],
            "duration_minutes": summary["duration_minutes"],
            "arrival_at": checkpoints[-1]["eta"],
            "geometry": route["geometry"], "checkpoints": checkpoints,
            "summary": summary,
        })

    recommended_id, explanation = choose_route(planned)
    for route in planned:
        route["recommended"] = route["id"] == recommended_id
        route["summary"].pop("_ranking")

    frames = []
    for hour in range(49):
        moment = departure + timedelta(hours=hour)
        points = []
        for route in routes:
            for checkpoint in route["checkpoints"]:
                weather = weather_for(route, checkpoint, moment)
                score = assess_weather(weather, load_lbs)["score"]
                points.append([checkpoint["lon"], checkpoint["lat"], score])
        frames.append({"hour": hour, "points": points})

    return {
        "mode": mode,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "origin": origin,
        "destination": destination,
        "departure_at": departure.isoformat(),
        "load_lbs": load_lbs,
        "checkpoint_miles": spacing_miles,
        "routes": planned,
        "recommended_route_id": recommended_id,
        "recommendation_reason": explanation,
        "heatmap": {"base_time": departure.isoformat(), "frames": frames},
        "notice": (
            "Sample trip and weather. Switch to Live trip for current forecasts."
            if mode == "demo" else
            "The routing provider found fewer than three distinct truck routes for this trip."
            if len(routes) < 3 else None
        ),
    }


def build_demo_plan(departure: datetime, load_lbs: int, spacing_miles: int) -> dict:
    routes = [dict(route) for route in DEMO_ROUTES]
    for route in routes:
        route["checkpoints"] = checkpoints_for_route(
            route["geometry"], route["distance_miles"], route["duration_seconds"], departure, spacing_miles,
        )

    def weather_for(route: dict, point: dict, moment: datetime) -> dict[str, float]:
        return _demo_weather(route, point, moment, departure)

    return assemble_plan(
        routes, DEMO_ORIGIN, DEMO_DESTINATION, departure, load_lbs, spacing_miles,
        weather_for, "demo",
    )


async def build_live_plan(
    origin_text: str, destination_text: str, departure: datetime,
    load_lbs: int, spacing_miles: int,
) -> dict:
    async with httpx.AsyncClient(
        timeout=30, limits=httpx.Limits(max_connections=8),
        headers={"User-Agent": "RouteDeskAssessment/0.1 (https://github.com/naumanAhmed3/spotter-weather-routing)"},
    ) as client:
        origin = await geocode(client, origin_text)
        await asyncio.sleep(1.1)  # Nominatim's public service allows at most one request per second.
        destination = await geocode(client, destination_text)
        routes = await truck_routes(client, origin, destination)
        if any(route["distance_miles"] > 1600 for route in routes):
            raise ProviderError("Trips over 1,600 miles are outside this planner's range.")
        for route in routes:
            route["checkpoints"] = checkpoints_for_route(
                route["geometry"], route["distance_miles"], route["duration_seconds"],
                departure, spacing_miles,
            )
        all_points = [point for route in routes for point in route["checkpoints"]]
        latest_arrival = max(datetime.fromisoformat(point["eta"]) for point in all_points)
        end = max(latest_arrival, departure + timedelta(hours=48))
        forecasts = await weather_forecasts(client, all_points, departure, end)

    def weather_for(_route: dict, point: dict, moment: datetime) -> dict[str, float]:
        return forecast_for_point(forecasts, point, moment)

    return assemble_plan(
        routes, origin, destination, departure, load_lbs, spacing_miles,
        weather_for, "live",
    )

