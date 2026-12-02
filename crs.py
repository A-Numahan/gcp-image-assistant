import math


def transform_to_wgs84(source_srs, points):
    """Transform [[x, y], ...] to [[lon, lat], ...]."""
    from pyproj import CRS, Transformer

    source = CRS.from_user_input(source_srs)
    transformer = Transformer.from_crs(source, CRS.from_epsg(4326), always_xy=True)
    result = []

    for index, point in enumerate(points):
        if not isinstance(point, (list, tuple)) or len(point) < 2:
            raise ValueError("Point {} must contain x and y".format(index + 1))

        x = float(point[0])
        y = float(point[1])
        if not math.isfinite(x) or not math.isfinite(y):
            raise ValueError("Point {} contains a non-finite coordinate".format(index + 1))

        lon, lat = transformer.transform(x, y)
        if not math.isfinite(lon) or not math.isfinite(lat):
            raise ValueError("Point {} could not be transformed".format(index + 1))
        if lon < -180 or lon > 180 or lat < -90 or lat > 90:
            raise ValueError("Point {} transformed outside WGS84 bounds".format(index + 1))

        result.append([lon, lat])

    return result

