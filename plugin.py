import json

from app.plugins import Menu, MountPoint, PluginBase
from django.contrib.auth.decorators import login_required
from django.http import JsonResponse
from django.shortcuts import render
from django.utils.translation import gettext as _
from django.views.decorators.http import require_POST

from .crs import transform_to_wgs84


MAX_TRANSFORM_POINTS = 10000


def _json_error(message, status=400):
    return JsonResponse({"error": message}, status=status)


class Plugin(PluginBase):
    def main_menu(self):
        return [
            Menu(
                _("GCP Image Assistant"),
                self.public_url(""),
                "fa fa-crosshairs fa-fw",
            )
        ]

    def serve_public_assets(self, request):
        return bool(request.user and request.user.is_authenticated)

    def app_mount_points(self):
        @login_required
        def index_view(request):
            return render(
                request,
                self.template_path("index.html"),
                {
                    "title": _("GCP Image Assistant"),
                    "plugin_url": self.public_url(""),
                },
            )

        @login_required
        @require_POST
        def transform_view(request):
            try:
                payload = json.loads(request.body.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                return _json_error("Request body must be valid JSON")

            source_srs = str(payload.get("srs", "")).strip()
            points = payload.get("points")

            if not source_srs or len(source_srs) > 2048:
                return _json_error("A valid source SRS is required")
            if not isinstance(points, list):
                return _json_error("points must be an array")
            if len(points) > MAX_TRANSFORM_POINTS:
                return _json_error("Too many points (maximum {})".format(MAX_TRANSFORM_POINTS))

            try:
                transformed = transform_to_wgs84(source_srs, points)
            except (TypeError, ValueError, RuntimeError) as error:
                return _json_error(str(error))
            except Exception:
                return _json_error("The coordinate reference system could not be transformed")

            return JsonResponse({"points": transformed})

        return [
            MountPoint("$", index_view),
            MountPoint("transform/$", transform_view),
        ]

