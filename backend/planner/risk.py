"""Risk thresholds from the assessment brief, kept separate from provider code."""

from __future__ import annotations

from typing import Any

RISK_ORDER = {"low": 0, "moderate": 1, "high": 2, "severe": 3, "no_travel": 4}


def _wind_risk(wind_mph: float, load_lbs: int) -> str:
    if wind_mph >= 55 or (wind_mph >= 45 and load_lbs > 30_000):
        return "no_travel"
    if wind_mph >= 45 or (wind_mph >= 35 and load_lbs > 40_000):
        return "severe"
    if wind_mph >= 35:
        return "high"
    if wind_mph >= 25:
        return "moderate"
    return "low"


def _rain_risk(rain_in_hr: float) -> str:
    if rain_in_hr > 1.0:
        return "no_travel"
    if rain_in_hr >= 0.5:
        return "severe"
    if rain_in_hr >= 0.25:
        return "high"
    if rain_in_hr >= 0.1:
        return "moderate"
    return "low"


def _snow_risk(snow_in_hr: float) -> str:
    if snow_in_hr > 3.0:
        return "no_travel"
    if snow_in_hr >= 2.0:
        return "severe"
    if snow_in_hr >= 1.0:
        return "high"
    if snow_in_hr >= 0.5:
        return "moderate"
    return "low"


def assess_weather(weather: dict[str, float], load_lbs: int) -> dict[str, Any]:
    wind = _wind_risk(weather["wind_mph"], load_lbs)
    rain = _rain_risk(weather["rain_in_hr"])
    snow = _snow_risk(weather["snow_in_hr"])
    components = {"wind": wind, "rain": rain, "snow": snow}
    level = max(components.values(), key=RISK_ORDER.get)
    drivers = [name for name, risk in components.items() if risk == level]
    return {"level": level, "score": RISK_ORDER[level], "drivers": drivers, "components": components}


def summarize_route(checkpoints: list[dict[str, Any]], duration_seconds: int) -> dict[str, Any]:
    """Assign each interval its more hazardous end point and weight by miles."""
    miles_by_risk = {risk: 0.0 for risk in RISK_ORDER}
    weighted_risk = 0.0
    distance = checkpoints[-1]["mile"] if checkpoints else 0.0

    for start, end in zip(checkpoints, checkpoints[1:]):
        miles = max(0.0, end["mile"] - start["mile"])
        level = max((start["risk"]["level"], end["risk"]["level"]), key=RISK_ORDER.get)
        miles_by_risk[level] += miles
        weighted_risk += RISK_ORDER[level] * miles

    no_travel = any(point["risk"]["level"] == "no_travel" for point in checkpoints)
    return {
        "miles_by_risk": {key: round(value, 1) for key, value in miles_by_risk.items()},
        "severe_miles": round(miles_by_risk["severe"], 1),
        "high_miles": round(miles_by_risk["high"], 1),
        "average_risk": round(weighted_risk / distance, 3) if distance else 0.0,
        "no_travel": no_travel,
        "duration_minutes": round(duration_seconds / 60),
        "_ranking": (
            miles_by_risk["severe"],
            miles_by_risk["high"],
            weighted_risk / distance if distance else 0.0,
            duration_seconds,
        ),
    }


def choose_route(routes: list[dict[str, Any]]) -> tuple[str | None, str]:
    candidates = [route for route in routes if not route["summary"]["no_travel"]]
    if not candidates:
        return None, "No route avoids No Travel conditions at the sampled checkpoints. Consider another departure time."
    best = min(candidates, key=lambda route: route["summary"]["_ranking"])
    summary = best["summary"]
    reason = (
        f"Fewest severe miles ({summary['severe_miles']:g}), then high miles "
        f"({summary['high_miles']:g}); estimated drive {summary['duration_minutes']} minutes."
    )
    return best["id"], reason

