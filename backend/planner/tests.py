from datetime import timedelta

from django.test import SimpleTestCase
from django.utils import timezone
from rest_framework.test import APIClient

from .geometry import checkpoints_for_route
from .risk import assess_weather, choose_route, summarize_route


class RiskRulesTests(SimpleTestCase):
    def risk(self, wind=0, rain=0, snow=0, load=0):
        return assess_weather({
            "wind_mph": wind, "rain_in_hr": rain, "snow_in_hr": snow,
        }, load)["level"]

    def test_weather_boundaries_and_load_overrides(self):
        self.assertEqual(self.risk(wind=24.9), "low")
        self.assertEqual(self.risk(wind=25), "moderate")
        self.assertEqual(self.risk(wind=35), "high")
        self.assertEqual(self.risk(wind=35, load=40_001), "severe")
        self.assertEqual(self.risk(wind=45, load=30_000), "severe")
        self.assertEqual(self.risk(wind=45, load=30_001), "no_travel")
        self.assertEqual(self.risk(wind=55), "no_travel")
        self.assertEqual(self.risk(rain=0.5), "severe")
        self.assertEqual(self.risk(rain=1.001), "no_travel")
        self.assertEqual(self.risk(snow=2), "severe")
        self.assertEqual(self.risk(snow=3.001), "no_travel")

    def test_ranking_excludes_no_travel_and_prioritizes_severe_miles(self):
        def route(route_id, severe, high, average, seconds, blocked=False):
            return {
                "id": route_id, "summary": {
                    "no_travel": blocked,
                    "_ranking": (severe, high, average, seconds),
                    "severe_miles": severe, "high_miles": high,
                    "duration_minutes": seconds // 60,
                },
            }
        routes = [
            route("short", 8, 0, 0.2, 200),
            route("safe", 0, 20, 0.8, 600),
            route("blocked", 0, 0, 0, 100, True),
        ]
        self.assertEqual(choose_route(routes)[0], "safe")

    def test_interval_uses_more_hazardous_endpoint(self):
        points = [
            {"mile": 0, "risk": {"level": "low"}},
            {"mile": 10, "risk": {"level": "high"}},
            {"mile": 20, "risk": {"level": "low"}},
        ]
        self.assertEqual(summarize_route(points, 1200)["high_miles"], 20)


class TripApiTests(SimpleTestCase):
    def test_sample_trip_response_and_invalid_departure(self):
        client = APIClient()
        payload = {
            "origin": "Kansas City, MO", "destination": "Denver, CO",
            "departure_at": (timezone.now() + timedelta(hours=2)).isoformat(),
            "load_lbs": 28_000, "checkpoint_miles": 25, "mode": "demo",
        }
        response = client.post("/api/plan", payload, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data["routes"]), 3)
        self.assertEqual(len(response.data["heatmap"]["frames"]), 49)
        self.assertTrue(response.data["recommended_route_id"])
        payload["departure_at"] = (timezone.now() - timedelta(hours=2)).isoformat()
        self.assertEqual(client.post("/api/plan", payload, format="json").status_code, 400)

    def test_checkpoint_spacing_includes_origin_and_destination(self):
        points = checkpoints_for_route(
            [[-94.6, 39.1], [-104.9, 39.7]], 600, 36_000,
            timezone.now(), 25,
        )
        self.assertEqual(points[0]["mile"], 0)
        self.assertEqual(points[-1]["mile"], 600)
        self.assertEqual(len(points), 25)
