import asyncio
from datetime import timedelta

from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .providers import ProviderError
from .service import build_demo_plan, build_live_plan


class PlanInputSerializer(serializers.Serializer):
    origin = serializers.CharField(max_length=200)
    destination = serializers.CharField(max_length=200)
    departure_at = serializers.DateTimeField()
    load_lbs = serializers.IntegerField(min_value=0, max_value=80_000)
    checkpoint_miles = serializers.ChoiceField(choices=(10, 25, 50))
    mode = serializers.ChoiceField(choices=("live", "demo"), default="live")

    def validate_departure_at(self, value):
        if timezone.is_naive(value):
            raise serializers.ValidationError("Include a time zone offset in the departure time.")
        now = timezone.now()
        if value < now - timedelta(minutes=15):
            raise serializers.ValidationError("Choose a future departure time.")
        if value > now + timedelta(days=13):
            raise serializers.ValidationError("Choose a departure within the forecast window.")
        return value

    def validate(self, attrs):
        if attrs["mode"] == "live" and attrs["origin"].strip().casefold() == attrs["destination"].strip().casefold():
            raise serializers.ValidationError("Origin and destination must be different.")
        return attrs


@api_view(["GET"])
def status_view(_request):
    return Response({"live_enabled": True, "sample_trip": "Kansas City, MO → Denver, CO"})


@api_view(["POST"])
def plan_view(request):
    serializer = PlanInputSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    try:
        if data["mode"] == "demo":
            result = build_demo_plan(data["departure_at"], data["load_lbs"], data["checkpoint_miles"])
        else:
            result = asyncio.run(build_live_plan(
                data["origin"], data["destination"], data["departure_at"],
                data["load_lbs"], data["checkpoint_miles"],
            ))
    except ProviderError as error:
        return Response({"error": str(error)}, status=status.HTTP_502_BAD_GATEWAY)
    except ValueError as error:
        return Response({"error": str(error)}, status=status.HTTP_400_BAD_REQUEST)
    return Response(result)
