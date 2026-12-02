(function(root, factory) {
    "use strict";
    var api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    if (root) root.GcpImageAssistantCore = api;
})(typeof window !== "undefined" ? window : this, function() {
    "use strict";

    var DEG = Math.PI / 180;
    var EARTH_RADIUS_M = 6371008.8;

    function finite(value) {
        return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
    }

    function number(value, fallback) {
        if (value === null || value === undefined || value === "") return fallback;
        var parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : fallback;
    }

    function cleanName(value, fallback) {
        var text = String(value || fallback || "GCP").trim();
        return text.replace(/\s+/g, "_").replace(/[^\w.\-]+/g, "_");
    }

    function splitDelimited(line) {
        if (line.indexOf(",") === -1 && line.indexOf("\t") === -1 && line.indexOf(";") === -1) {
            return line.trim().split(/\s+/);
        }
        var delimiter = line.indexOf("\t") !== -1 ? "\t" : (line.indexOf(";") !== -1 ? ";" : ",");
        var result = [];
        var token = "";
        var quoted = false;
        for (var i = 0; i < line.length; i += 1) {
            var ch = line[i];
            if (ch === '"') {
                if (quoted && line[i + 1] === '"') {
                    token += '"';
                    i += 1;
                } else {
                    quoted = !quoted;
                }
            } else if (ch === delimiter && !quoted) {
                result.push(token.trim());
                token = "";
            } else {
                token += ch;
            }
        }
        result.push(token.trim());
        return result;
    }

    function looksLikeSrs(line) {
        return /^(EPSG\s*:|\+proj\s*=|PROJCS\s*\[|GEOGCS\s*\[|PROJCRS\s*\[|GEODCRS\s*\[)/i.test(line.trim());
    }

    function headerMap(tokens) {
        var aliases = {
            name: ["name", "id", "label", "point", "gcp", "gcp_name"],
            x: ["x", "easting", "east", "longitude", "lon", "lng"],
            y: ["y", "northing", "north", "latitude", "lat"],
            z: ["z", "elevation", "height", "altitude", "alt"],
            lon: ["longitude", "lon", "lng"],
            lat: ["latitude", "lat"]
        };
        var normalized = tokens.map(function(token) {
            return String(token).trim().toLowerCase().replace(/[\s\-]+/g, "_");
        });
        var result = {};
        Object.keys(aliases).forEach(function(key) {
            result[key] = normalized.findIndex(function(token) { return aliases[key].indexOf(token) !== -1; });
        });
        result.valid = result.x >= 0 && result.y >= 0;
        result.isLatLon = result.lon >= 0 && result.lat >= 0;
        return result;
    }

    function parseGcpText(text, defaultSrs) {
        var rawLines = String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/);
        var lines = rawLines.map(function(line) { return line.trim(); })
            .filter(function(line) { return line && line[0] !== "#"; });
        if (!lines.length) throw new Error("The GCP file is empty.");

        var srs = String(defaultSrs || "EPSG:4326").trim() || "EPSG:4326";
        if (looksLikeSrs(lines[0])) srs = lines.shift();
        if (!lines.length) throw new Error("No control-point rows were found.");

        var firstTokens = splitDelimited(lines[0]);
        var headers = headerMap(firstTokens);
        if (headers.valid) lines.shift();

        var points = [];
        var byKey = {};
        var warnings = [];

        function getOrCreate(x, y, z, requestedName, lat, lon, hasZ) {
            var fallback = "GCP" + String(points.length + 1).padStart(3, "0");
            var name = cleanName(requestedName, fallback);
            var key = requestedName ? "name:" + name.toLowerCase() : "xyz:" + [x, y, z].join("|");
            if (byKey[key]) return byKey[key];
            var point = {
                id: "gcp-" + points.length,
                name: name,
                x: Number(x),
                y: Number(y),
                z: Number(z),
                hasZ: !!hasZ,
                lat: finite(lat) ? Number(lat) : null,
                lon: finite(lon) ? Number(lon) : null,
                observations: {}
            };
            byKey[key] = point;
            points.push(point);
            return point;
        }

        lines.forEach(function(line, rowIndex) {
            var tokens = splitDelimited(line);
            var x, y, z, name, lat, lon, hasZ = false;
            var observation = null;

            if (headers.valid) {
                x = tokens[headers.x];
                y = tokens[headers.y];
                hasZ = headers.z >= 0 && tokens[headers.z] !== "";
                z = hasZ ? tokens[headers.z] : 0;
                name = headers.name >= 0 ? tokens[headers.name] : null;
                if (headers.isLatLon) {
                    lon = tokens[headers.lon];
                    lat = tokens[headers.lat];
                }
            } else if (!finite(tokens[0]) && finite(tokens[1]) && finite(tokens[2])) {
                name = tokens[0];
                x = tokens[1];
                y = tokens[2];
                hasZ = tokens.length > 3 && tokens[3] !== "";
                z = hasZ ? tokens[3] : 0;
            } else {
                x = tokens[0];
                y = tokens[1];
                hasZ = tokens.length > 2 && tokens[2] !== "";
                z = hasZ ? tokens[2] : 0;
                if (tokens.length >= 6 && finite(tokens[3]) && finite(tokens[4])) {
                    observation = {px: Number(tokens[3]), py: Number(tokens[4]), filename: tokens[5]};
                    name = tokens.length > 6 ? tokens[6] : null;
                } else {
                    name = tokens.length > 3 ? tokens[3] : null;
                }
            }

            if (!finite(x) || !finite(y) || !finite(z)) {
                warnings.push("Skipped row " + (rowIndex + 1) + ": invalid XYZ values.");
                return;
            }

            var point = getOrCreate(x, y, z, name, lat, lon, hasZ);
            if (observation && observation.filename) point.observations[observation.filename] = observation;
        });

        if (!points.length) throw new Error("No valid control points were found.");
        if (headers.isLatLon) srs = "EPSG:4326";
        return {srs: srs, points: points, warnings: warnings};
    }

    function safeGet(view, offset, method, littleEndian) {
        if (offset < 0 || offset + ({getUint8:1, getInt8:1, getUint16:2, getInt16:2, getUint32:4, getInt32:4}[method] || 0) > view.byteLength) {
            throw new RangeError("EXIF offset outside file segment");
        }
        return view[method](offset, littleEndian);
    }

    function parseExif(buffer) {
        var view = new DataView(buffer);
        var result = {};
        if (view.byteLength < 4 || view.getUint16(0, false) !== 0xFFD8) return result;
        var offset = 2;
        var tiff = -1;

        while (offset + 4 <= view.byteLength) {
            if (view.getUint8(offset) !== 0xFF) { offset += 1; continue; }
            var marker = view.getUint8(offset + 1);
            offset += 2;
            if (marker === 0xDA || marker === 0xD9) break;
            if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) continue;
            if (offset + 2 > view.byteLength) break;
            var length = view.getUint16(offset, false);
            if (length < 2 || offset + length > view.byteLength) break;
            var start = offset + 2;
            if (marker === 0xE1 && length >= 8 && view.getUint32(start, false) === 0x45786966 && view.getUint16(start + 4, false) === 0) {
                tiff = start + 6;
                break;
            }
            offset += length;
        }
        if (tiff < 0 || tiff + 8 > view.byteLength) return result;

        var endian = view.getUint16(tiff, false);
        var little = endian === 0x4949;
        if (!little && endian !== 0x4D4D) return result;
        if (view.getUint16(tiff + 2, little) !== 42) return result;
        var typeSize = {1:1, 2:1, 3:2, 4:4, 5:8, 7:1, 9:4, 10:8};

        function readValue(entry) {
            var type = safeGet(view, entry + 2, "getUint16", little);
            var count = safeGet(view, entry + 4, "getUint32", little);
            var size = typeSize[type];
            if (!size || count > 10000) return null;
            var bytes = size * count;
            var valueOffset = bytes <= 4 ? entry + 8 : tiff + safeGet(view, entry + 8, "getUint32", little);
            if (valueOffset < 0 || valueOffset + bytes > view.byteLength) return null;
            if (type === 2) {
                var chars = [];
                for (var c = 0; c < count && view.getUint8(valueOffset + c) !== 0; c += 1) chars.push(String.fromCharCode(view.getUint8(valueOffset + c)));
                return chars.join("");
            }
            var values = [];
            for (var i = 0; i < count; i += 1) {
                var p = valueOffset + i * size;
                if (type === 1 || type === 7) values.push(view.getUint8(p));
                else if (type === 3) values.push(view.getUint16(p, little));
                else if (type === 4) values.push(view.getUint32(p, little));
                else if (type === 9) values.push(view.getInt32(p, little));
                else if (type === 5 || type === 10) {
                    var numerator = type === 5 ? view.getUint32(p, little) : view.getInt32(p, little);
                    var denominator = type === 5 ? view.getUint32(p + 4, little) : view.getInt32(p + 4, little);
                    values.push(denominator ? numerator / denominator : 0);
                }
            }
            return count === 1 ? values[0] : values;
        }

        function readIfd(relativeOffset) {
            var entries = {};
            var position = tiff + Number(relativeOffset);
            if (position < tiff || position + 2 > view.byteLength) return entries;
            var count = view.getUint16(position, little);
            if (count > 1000 || position + 2 + count * 12 > view.byteLength) return entries;
            for (var i = 0; i < count; i += 1) {
                var entry = position + 2 + i * 12;
                entries[view.getUint16(entry, little)] = readValue(entry);
            }
            return entries;
        }

        function dms(values, ref) {
            if (!Array.isArray(values) || values.length < 3) return null;
            var decimal = Number(values[0]) + Number(values[1]) / 60 + Number(values[2]) / 3600;
            return /[SW]/i.test(String(ref || "")) ? -decimal : decimal;
        }

        try {
            var ifd0 = readIfd(view.getUint32(tiff + 4, little));
            var exif = finite(ifd0[34665]) ? readIfd(ifd0[34665]) : {};
            var gps = finite(ifd0[34853]) ? readIfd(ifd0[34853]) : {};
            result.width = number(exif[40962], number(ifd0[256], null));
            result.height = number(exif[40963], number(ifd0[257], null));
            result.orientation = number(ifd0[274], 1);
            result.focalLength = number(exif[37386], null);
            result.focalLength35 = number(exif[41989], null);
            result.lat = dms(gps[2], gps[1]);
            result.lon = dms(gps[4], gps[3]);
            result.alt = finite(gps[6]) ? Number(gps[6]) * (Number(gps[5]) === 1 ? -1 : 1) : null;
            result.yaw = finite(gps[17]) ? Number(gps[17]) : null;
        } catch (ignore) {
            return result;
        }
        return result;
    }

    function parseJpegDimensions(buffer) {
        var view = new DataView(buffer);
        if (view.byteLength < 4 || view.getUint16(0, false) !== 0xFFD8) return {};
        var offset = 2;
        while (offset + 8 < view.byteLength) {
            if (view.getUint8(offset) !== 0xFF) { offset += 1; continue; }
            var marker = view.getUint8(offset + 1);
            offset += 2;
            if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) continue;
            if (marker === 0xDA || marker === 0xD9 || offset + 2 > view.byteLength) break;
            var length = view.getUint16(offset, false);
            if (length < 2 || offset + length > view.byteLength) break;
            if ((marker >= 0xC0 && marker <= 0xC3) || (marker >= 0xC5 && marker <= 0xC7) || (marker >= 0xC9 && marker <= 0xCB) || (marker >= 0xCD && marker <= 0xCF)) {
                return {height: view.getUint16(offset + 3, false), width: view.getUint16(offset + 5, false)};
            }
            offset += length;
        }
        return {};
    }

    function xmpNumber(text, names) {
        for (var i = 0; i < names.length; i += 1) {
            var escaped = names[i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            var attribute = new RegExp("(?:[\\w-]+:)?" + escaped + "\\s*=\\s*[\"']\\s*([-+0-9.eE]+)", "i").exec(text);
            if (attribute && finite(attribute[1])) return Number(attribute[1]);
            var element = new RegExp("<(?:[\\w-]+:)?" + escaped + "[^>]*>\\s*([-+0-9.eE]+)", "i").exec(text);
            if (element && finite(element[1])) return Number(element[1]);
        }
        return null;
    }

    function parseXmp(buffer) {
        var text;
        try { text = new TextDecoder("utf-8", {fatal:false}).decode(new Uint8Array(buffer)); }
        catch (ignore) { return {}; }
        return {
            lat: xmpNumber(text, ["GpsLatitude", "GPSLatitude", "Latitude"]),
            lon: xmpNumber(text, ["GpsLongitude", "GPSLongitude", "Longitude"]),
            relativeAltitude: xmpNumber(text, ["RelativeAltitude", "RelativeAlt"]),
            absoluteAltitude: xmpNumber(text, ["AbsoluteAltitude", "AbsoluteAlt"]),
            yaw: xmpNumber(text, ["GimbalYawDegree", "FlightYawDegree", "CameraYaw"]),
            pitch: xmpNumber(text, ["GimbalPitchDegree", "CameraPitch"]),
            roll: xmpNumber(text, ["GimbalRollDegree", "CameraRoll"]),
            hfov: xmpNumber(text, ["HorizontalFOV", "HFOV"]),
            vfov: xmpNumber(text, ["VerticalFOV", "VFOV"])
        };
    }

    async function parseImageMetadata(file) {
        var limit = Math.min(file.size, 2 * 1024 * 1024);
        var buffer = await file.slice(0, limit).arrayBuffer();
        var exif = parseExif(buffer);
        var xmp = parseXmp(buffer);
        var dimensions = parseJpegDimensions(buffer);
        var width = number(exif.width, number(dimensions.width, null));
        var height = number(exif.height, number(dimensions.height, null));
        var hfov = number(xmp.hfov, null);
        var vfov = number(xmp.vfov, null);

        if (!hfov && finite(exif.focalLength35) && Number(exif.focalLength35) > 0) {
            hfov = 2 * Math.atan(36 / (2 * Number(exif.focalLength35))) / DEG;
        }
        if (!vfov && hfov && width && height) {
            vfov = 2 * Math.atan(Math.tan(hfov * DEG / 2) * height / width) / DEG;
        }

        return {
            file: file,
            name: file.name,
            size: file.size,
            width: width,
            height: height,
            orientation: number(exif.orientation, 1),
            gps: {
                lat: finite(exif.lat) ? Number(exif.lat) : xmp.lat,
                lon: finite(exif.lon) ? Number(exif.lon) : xmp.lon,
                alt: finite(exif.alt) ? Number(exif.alt) : xmp.absoluteAltitude
            },
            relativeAltitude: xmp.relativeAltitude,
            yaw: finite(xmp.yaw) ? xmp.yaw : exif.yaw,
            pitch: xmp.pitch,
            roll: xmp.roll,
            hfov: hfov,
            vfov: vfov,
            metadataSource: (finite(exif.lat) || finite(xmp.lat)) ? "EXIF/XMP" : "none"
        };
    }

    function haversineMeters(lat1, lon1, lat2, lon2) {
        var p1 = Number(lat1) * DEG;
        var p2 = Number(lat2) * DEG;
        var dp = (Number(lat2) - Number(lat1)) * DEG;
        var dl = (Number(lon2) - Number(lon1)) * DEG;
        var a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
        return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    function relativeMeters(fromLat, fromLon, toLat, toLon) {
        var meanLat = (Number(fromLat) + Number(toLat)) * DEG / 2;
        return {
            east: (Number(toLon) - Number(fromLon)) * DEG * EARTH_RADIUS_M * Math.cos(meanLat),
            north: (Number(toLat) - Number(fromLat)) * DEG * EARTH_RADIUS_M
        };
    }

    function utmToWgs84(easting, northing, zone, southernHemisphere) {
        var a = 6378137.0;
        var eccentricitySquared = 0.0066943799901413165;
        var eccentricityPrimeSquared = eccentricitySquared / (1 - eccentricitySquared);
        var k0 = 0.9996;
        var x = Number(easting) - 500000.0;
        var y = Number(northing);
        var zoneNumber = Number(zone);
        if (!finite(x) || !finite(y) || !Number.isInteger(zoneNumber) || zoneNumber < 1 || zoneNumber > 60) return null;
        if (southernHemisphere) y -= 10000000.0;

        var m = y / k0;
        var mu = m / (a * (1 - eccentricitySquared / 4 - 3 * Math.pow(eccentricitySquared, 2) / 64 - 5 * Math.pow(eccentricitySquared, 3) / 256));
        var e1 = (1 - Math.sqrt(1 - eccentricitySquared)) / (1 + Math.sqrt(1 - eccentricitySquared));
        var j1 = 3 * e1 / 2 - 27 * Math.pow(e1, 3) / 32;
        var j2 = 21 * Math.pow(e1, 2) / 16 - 55 * Math.pow(e1, 4) / 32;
        var j3 = 151 * Math.pow(e1, 3) / 96;
        var j4 = 1097 * Math.pow(e1, 4) / 512;
        var footprintLatitude = mu + j1 * Math.sin(2 * mu) + j2 * Math.sin(4 * mu) + j3 * Math.sin(6 * mu) + j4 * Math.sin(8 * mu);
        var sinFootprint = Math.sin(footprintLatitude);
        var cosFootprint = Math.cos(footprintLatitude);
        var tanFootprint = Math.tan(footprintLatitude);
        var c1 = eccentricityPrimeSquared * cosFootprint * cosFootprint;
        var t1 = tanFootprint * tanFootprint;
        var n1 = a / Math.sqrt(1 - eccentricitySquared * sinFootprint * sinFootprint);
        var r1 = a * (1 - eccentricitySquared) / Math.pow(1 - eccentricitySquared * sinFootprint * sinFootprint, 1.5);
        var d = x / (n1 * k0);
        var latitude = footprintLatitude - (n1 * tanFootprint / r1) * (
            d * d / 2 -
            (5 + 3 * t1 + 10 * c1 - 4 * c1 * c1 - 9 * eccentricityPrimeSquared) * Math.pow(d, 4) / 24 +
            (61 + 90 * t1 + 298 * c1 + 45 * t1 * t1 - 252 * eccentricityPrimeSquared - 3 * c1 * c1) * Math.pow(d, 6) / 720
        );
        var longitudeOrigin = (zoneNumber - 1) * 6 - 180 + 3;
        var longitude = (
            d -
            (1 + 2 * t1 + c1) * Math.pow(d, 3) / 6 +
            (5 - 2 * c1 + 28 * t1 - 3 * c1 * c1 + 8 * eccentricityPrimeSquared + 24 * t1 * t1) * Math.pow(d, 5) / 120
        ) / cosFootprint;

        return [longitudeOrigin + longitude / DEG, latitude / DEG];
    }

    function transformToWgs84Locally(srs, x, y) {
        var definition = String(srs || "").trim();
        if (/^EPSG\s*:\s*4326$/i.test(definition) || /\+proj\s*=\s*longlat/i.test(definition)) {
            return finite(x) && finite(y) ? [Number(x), Number(y)] : null;
        }

        var epsg = /^EPSG\s*:\s*(326|327)(\d{2})$/i.exec(definition);
        if (epsg) return utmToWgs84(x, y, Number(epsg[2]), epsg[1] === "327");

        if (/\+proj\s*=\s*utm/i.test(definition)) {
            var zone = /\+zone\s*=\s*(\d{1,2})/i.exec(definition);
            if (zone) return utmToWgs84(x, y, Number(zone[1]), /\+south(?:\s|$)/i.test(definition));
        }
        return null;
    }

    function resolveAltitude(image, point, fallback) {
        var relative = number(image.relativeAltitude, null);
        if (relative && Math.abs(relative) >= 2 && Math.abs(relative) <= 10000) return Math.abs(relative);
        var cameraAlt = image.gps ? number(image.gps.alt, null) : null;
        if (cameraAlt !== null && point.hasZ === true && finite(point.z)) {
            var difference = Math.abs(cameraAlt - Number(point.z));
            if (difference >= 2 && difference <= 10000) return difference;
        }
        return Math.max(1, number(fallback, 80));
    }

    function rankImages(point, images, settings) {
        if (!finite(point.lat) || !finite(point.lon)) return [];
        settings = settings || {};
        var fallbackHfov = Math.min(170, Math.max(10, number(settings.hfov, 74)));
        var topN = Math.min(100, Math.max(1, number(settings.topN, 12)));
        var maxDistance = Math.max(0, number(settings.maxDistance, 0));

        return images.filter(function(image) {
            return image.gps && finite(image.gps.lat) && finite(image.gps.lon);
        }).map(function(image) {
            var offset = relativeMeters(image.gps.lat, image.gps.lon, point.lat, point.lon);
            var distance = haversineMeters(image.gps.lat, image.gps.lon, point.lat, point.lon);
            var agl = resolveAltitude(image, point, settings.agl);
            var hfov = Math.min(170, Math.max(10, number(image.hfov, fallbackHfov)));
            var aspect = image.width && image.height ? image.width / image.height : 4 / 3;
            var vfov = number(image.vfov, 2 * Math.atan(Math.tan(hfov * DEG / 2) / aspect) / DEG);
            vfov = Math.min(170, Math.max(10, vfov));
            var yaw = number(image.yaw, 0) * DEG;
            var tilt = finite(image.pitch) ? Math.abs(90 - Math.abs(Number(image.pitch))) : 0;
            tilt = Math.min(70, Math.max(0, tilt));
            var forwardShift = agl * Math.tan(tilt * DEG);
            var along = offset.east * Math.sin(yaw) + offset.north * Math.cos(yaw) - forwardShift;
            var cross = offset.east * Math.cos(yaw) - offset.north * Math.sin(yaw);
            var halfWidth = Math.max(1, agl * Math.tan(hfov * DEG / 2));
            var halfHeight = Math.max(1, agl * Math.tan(vfov * DEG / 2) / Math.max(0.34, Math.cos(tilt * DEG)));
            var normalized = Math.sqrt(Math.pow(cross / halfWidth, 2) + Math.pow(along / halfHeight, 2));
            var inside = Math.abs(cross) <= halfWidth * 1.12 && Math.abs(along) <= halfHeight * 1.12;
            var predictedX = 0.5 + cross / (2 * halfWidth);
            var predictedY = 0.5 - along / (2 * halfHeight);
            var pinholeCamera = gpsCameraModel(point, image, settings);
            var surveyProjection = pinholeCamera ? projectGpsPoint(pinholeCamera, [0,0,0]) : null;
            if (surveyProjection) {
                predictedX = surveyProjection.x;
                predictedY = surveyProjection.y;
                inside = predictedX >= -0.06 && predictedX <= 1.06 && predictedY >= -0.06 && predictedY <= 1.06;
            }
            var score = normalized + (inside ? 0 : 2) + (finite(image.yaw) ? 0 : 0.08) + (finite(image.hfov) ? 0 : 0.04);
            return {
                image: image,
                distance: distance,
                score: score,
                inside: inside,
                agl: agl,
                footprintWidth: halfWidth * 2,
                footprintHeight: halfHeight * 2,
                predictedX: predictedX,
                predictedY: predictedY,
                projectionHalfWidth: halfWidth,
                projectionHalfHeight: halfHeight,
                projectionYaw: yaw,
                projectionCross: cross,
                projectionAlong: along,
                usedOrientation: finite(image.yaw) || finite(image.pitch),
                usedCameraFov: finite(image.hfov)
            };
        }).filter(function(candidate) {
            return maxDistance <= 0 || candidate.distance <= maxDistance;
        }).sort(function(a, b) {
            if (a.inside !== b.inside) return a.inside ? -1 : 1;
            if (Math.abs(a.score - b.score) > 1e-9) return a.score - b.score;
            return a.distance - b.distance;
        }).slice(0, topN);
    }

    function median(values) {
        if (!values.length) return 0;
        var sorted = values.slice().sort(function(a, b) { return a - b; });
        var middle = Math.floor(sorted.length / 2);
        return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    }

    function refinePrediction(point, candidates, targetCandidate) {
        var fallback = {
            x: targetCandidate ? targetCandidate.predictedX : null,
            y: targetCandidate ? targetCandidate.predictedY : null,
            assisted: false,
            observationCount: 0
        };
        if (!point || !targetCandidate || !Array.isArray(candidates)) return fallback;

        var eastCorrections = [];
        var northCorrections = [];
        candidates.forEach(function(candidate) {
            var image = candidate.image || {};
            var observation = point.observations && point.observations[image.name];
            var width = Number(image.width);
            var height = Number(image.height);
            if (!observation || !finite(width) || !finite(height) || width <= 0 || height <= 0 ||
                !finite(candidate.projectionHalfWidth) || !finite(candidate.projectionHalfHeight) ||
                !finite(candidate.projectionCross) || !finite(candidate.projectionAlong) || !finite(candidate.projectionYaw)) return;

            var observedX = Number(observation.px) / width;
            var observedY = Number(observation.py) / height;
            var actualCross = (observedX - 0.5) * 2 * candidate.projectionHalfWidth;
            var actualAlong = (0.5 - observedY) * 2 * candidate.projectionHalfHeight;
            var deltaCross = actualCross - candidate.projectionCross;
            var deltaAlong = actualAlong - candidate.projectionAlong;
            var yaw = candidate.projectionYaw;
            eastCorrections.push(deltaAlong * Math.sin(yaw) + deltaCross * Math.cos(yaw));
            northCorrections.push(deltaAlong * Math.cos(yaw) - deltaCross * Math.sin(yaw));
        });

        fallback.observationCount = eastCorrections.length;
        if (eastCorrections.length < 2 || !finite(targetCandidate.projectionHalfWidth) ||
            !finite(targetCandidate.projectionHalfHeight) || !finite(targetCandidate.projectionYaw)) return fallback;

        var deltaEast = median(eastCorrections);
        var deltaNorth = median(northCorrections);
        var targetYaw = targetCandidate.projectionYaw;
        var targetDeltaAlong = deltaEast * Math.sin(targetYaw) + deltaNorth * Math.cos(targetYaw);
        var targetDeltaCross = deltaEast * Math.cos(targetYaw) - deltaNorth * Math.sin(targetYaw);
        return {
            x: targetCandidate.predictedX + targetDeltaCross / (2 * targetCandidate.projectionHalfWidth),
            y: targetCandidate.predictedY - targetDeltaAlong / (2 * targetCandidate.projectionHalfHeight),
            assisted: true,
            observationCount: eastCorrections.length
        };
    }

    function vectorLength(vector) {
        return Math.sqrt(vector[0] * vector[0] + vector[1] * vector[1] + vector[2] * vector[2]);
    }

    function normalizeVector(vector) {
        var length = vectorLength(vector);
        return length > 1e-12 ? [vector[0] / length, vector[1] / length, vector[2] / length] : null;
    }

    function dotVector(a, b) {
        return a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
    }

    function crossVector(a, b) {
        return [
            a[1]*b[2] - a[2]*b[1],
            a[2]*b[0] - a[0]*b[2],
            a[0]*b[1] - a[1]*b[0]
        ];
    }

    // Lightweight pre-alignment pinhole camera in a local ENU frame whose
    // origin is the surveyed GCP. DJI gimbal pitch -90 means nadir.
    function gpsCameraModel(point, image, settings) {
        settings = settings || {};
        if (!point || !image || !image.gps || !finite(point.lat) || !finite(point.lon) ||
            !finite(image.gps.lat) || !finite(image.gps.lon) || !finite(image.width) ||
            !finite(image.height) || Number(image.width) <= 0 || Number(image.height) <= 0) return null;

        var cameraOffset = relativeMeters(point.lat, point.lon, image.gps.lat, image.gps.lon);
        var agl = resolveAltitude(image, point, settings.agl);
        var fallbackHfov = Math.min(170, Math.max(10, number(settings.hfov, 74)));
        var hfov = Math.min(170, Math.max(10, number(image.hfov, fallbackHfov)));
        var aspect = Number(image.width) / Number(image.height);
        var vfov = number(image.vfov, 2 * Math.atan(Math.tan(hfov * DEG / 2) / aspect) / DEG);
        vfov = Math.min(170, Math.max(10, vfov));

        var yaw = number(image.yaw, 0) * DEG;
        var pitch = Math.min(0, Math.max(-170, number(image.pitch, -90)));
        var tiltFromDown = (pitch + 90) * DEG;
        var forward = normalizeVector([
            Math.sin(yaw) * Math.sin(tiltFromDown),
            Math.cos(yaw) * Math.sin(tiltFromDown),
            -Math.cos(tiltFromDown)
        ]);
        var right = normalizeVector([Math.cos(yaw), -Math.sin(yaw), 0]);
        var down = forward && right ? normalizeVector(crossVector(forward, right)) : null;
        if (!forward || !right || !down) return null;

        var roll = number(image.roll, 0) * DEG;
        var cosine = Math.cos(roll), sine = Math.sin(roll);
        var rolledRight = normalizeVector([
            right[0]*cosine + down[0]*sine,
            right[1]*cosine + down[1]*sine,
            right[2]*cosine + down[2]*sine
        ]);
        var rolledDown = normalizeVector([
            down[0]*cosine - right[0]*sine,
            down[1]*cosine - right[1]*sine,
            down[2]*cosine - right[2]*sine
        ]);

        return {
            image:image,
            center:[cameraOffset.east, cameraOffset.north, agl],
            forward:forward,
            right:rolledRight,
            down:rolledDown,
            tanHalfH:Math.tan(hfov * DEG / 2),
            tanHalfV:Math.tan(vfov * DEG / 2),
            width:Number(image.width),
            height:Number(image.height),
            poseReady:finite(image.yaw) && finite(image.pitch),
            agl:agl
        };
    }

    function rayFromGpsCamera(camera, px, py) {
        if (!camera || !finite(px) || !finite(py)) return null;
        var u = (2 * Number(px) / camera.width - 1) * camera.tanHalfH;
        var v = (2 * Number(py) / camera.height - 1) * camera.tanHalfV;
        return normalizeVector([
            camera.forward[0] + camera.right[0]*u + camera.down[0]*v,
            camera.forward[1] + camera.right[1]*u + camera.down[1]*v,
            camera.forward[2] + camera.right[2]*u + camera.down[2]*v
        ]);
    }

    function projectGpsPoint(camera, position) {
        if (!camera || !position) return null;
        var relative = [
            position[0] - camera.center[0],
            position[1] - camera.center[1],
            position[2] - camera.center[2]
        ];
        var depth = dotVector(relative, camera.forward);
        if (!finite(depth) || depth <= 1e-6) return null;
        var x = 0.5 + dotVector(relative, camera.right) / (2 * depth * camera.tanHalfH);
        var y = 0.5 + dotVector(relative, camera.down) / (2 * depth * camera.tanHalfV);
        return {x:x, y:y, px:x*camera.width, py:y*camera.height, depth:depth};
    }

    function observedGpsRays(point, images, settings) {
        var byName = {};
        (images || []).forEach(function(image) { byName[image.name] = image; });
        var rays = [];
        Object.keys(point && point.observations || {}).forEach(function(filename) {
            var observation = point.observations[filename];
            var camera = gpsCameraModel(point, byName[filename], settings);
            if (!camera || !camera.poseReady) return;
            var direction = rayFromGpsCamera(camera, observation.px, observation.py);
            if (direction) rays.push({filename:filename, center:camera.center, direction:direction, camera:camera});
        });
        return rays;
    }

    function triangulateGpsObservations(point, images, settings) {
        var rays = observedGpsRays(point, images, settings);
        if (rays.length < 2) return null;

        var bestAngle = 0;
        for (var a = 0; a < rays.length; a += 1) {
            for (var b = a + 1; b < rays.length; b += 1) {
                var cosine = Math.min(1, Math.max(-1, Math.abs(dotVector(rays[a].direction, rays[b].direction))));
                bestAngle = Math.max(bestAngle, Math.acos(cosine) / DEG);
            }
        }
        if (bestAngle < 0.75) return null;

        var matrix = [[0,0,0],[0,0,0],[0,0,0]];
        var vector = [0,0,0];
        rays.forEach(function(ray) {
            for (var row = 0; row < 3; row += 1) {
                for (var column = 0; column < 3; column += 1) {
                    var value = (row === column ? 1 : 0) - ray.direction[row] * ray.direction[column];
                    matrix[row][column] += value;
                    vector[row] += value * ray.center[column];
                }
            }
        });
        var position = solve3x3(matrix, vector);
        if (!position) return null;

        var squaredResidual = 0;
        var allInFront = true;
        rays.forEach(function(ray) {
            var delta = [position[0]-ray.center[0], position[1]-ray.center[1], position[2]-ray.center[2]];
            var along = dotVector(delta, ray.direction);
            if (along <= 0) allInFront = false;
            var perpendicular = [
                delta[0]-along*ray.direction[0],
                delta[1]-along*ray.direction[1],
                delta[2]-along*ray.direction[2]
            ];
            squaredResidual += Math.pow(vectorLength(perpendicular), 2);
        });
        if (!allInFront) return null;

        var rms = Math.sqrt(squaredResidual / rays.length);
        var maximumOffset = Math.max(200, 3 * rays.reduce(function(maximum, ray) { return Math.max(maximum, ray.camera.agl); }, 0));
        if (vectorLength(position) > maximumOffset || rms > Math.max(30, maximumOffset * 0.25)) return null;
        return {position:position, observationCount:rays.length, rmsMeters:rms, maxRayAngleDegrees:bestAngle};
    }

    function epipolarGpsPrediction(point, images, targetCandidate, settings) {
        if (!point || !targetCandidate) return null;
        var target = gpsCameraModel(point, targetCandidate.image, settings);
        if (!target || !target.poseReady) return null;
        var rays = observedGpsRays(point, images, settings);
        if (!rays.length) return null;
        var source = rays[rays.length - 1];
        if (source.filename === targetCandidate.image.name && rays.length > 1) source = rays[rays.length - 2];
        if (source.filename === targetCandidate.image.name) return null;

        var baselineWorld = [
            source.center[0]-target.center[0],
            source.center[1]-target.center[1],
            source.center[2]-target.center[2]
        ];
        if (vectorLength(baselineWorld) < 0.25) return null;
        var baseline = [dotVector(baselineWorld, target.right), dotVector(baselineWorld, target.down), dotVector(baselineWorld, target.forward)];
        var direction = [dotVector(source.direction, target.right), dotVector(source.direction, target.down), dotVector(source.direction, target.forward)];
        var normal = crossVector(baseline, direction);
        var line = {
            a:2 * target.tanHalfH * normal[0],
            b:2 * target.tanHalfV * normal[1],
            c:normal[2] - target.tanHalfH*normal[0] - target.tanHalfV*normal[1]
        };
        var lineLength = Math.sqrt(line.a*line.a + line.b*line.b);
        if (lineLength < 1e-10) return null;
        line.a /= lineLength; line.b /= lineLength; line.c /= lineLength;

        var x = finite(targetCandidate.predictedX) ? Number(targetCandidate.predictedX) : 0.5;
        var y = finite(targetCandidate.predictedY) ? Number(targetCandidate.predictedY) : 0.5;
        var distance = line.a*x + line.b*y + line.c;
        x -= line.a*distance;
        y -= line.b*distance;
        return {
            x:Math.max(0, Math.min(1, x)),
            y:Math.max(0, Math.min(1, y)),
            assisted:true,
            mode:"epipolar",
            observationCount:rays.length,
            sourceFilename:source.filename,
            line:line,
            searchRadius:0.14
        };
    }

    function assistPrediction(point, images, targetCandidate, settings) {
        var fallback = {
            x:targetCandidate && targetCandidate.predictedX,
            y:targetCandidate && targetCandidate.predictedY,
            assisted:false,
            mode:"gps",
            observationCount:Object.keys(point && point.observations || {}).length,
            searchRadius:0.18
        };
        if (!point || !targetCandidate) return fallback;

        var triangulated = triangulateGpsObservations(point, images, settings);
        if (triangulated) {
            var target = gpsCameraModel(point, targetCandidate.image, settings);
            var projected = target && target.poseReady ? projectGpsPoint(target, triangulated.position) : null;
            if (projected && projected.x > -0.35 && projected.x < 1.35 && projected.y > -0.35 && projected.y < 1.35) {
                return {
                    x:Math.max(0, Math.min(1, projected.x)),
                    y:Math.max(0, Math.min(1, projected.y)),
                    assisted:true,
                    mode:"triangulated",
                    observationCount:triangulated.observationCount,
                    rmsMeters:triangulated.rmsMeters,
                    maxRayAngleDegrees:triangulated.maxRayAngleDegrees,
                    searchRadius:0.075
                };
            }
        }
        return epipolarGpsPrediction(point, images, targetCandidate, settings) || fallback;
    }

    function rodrigues(rotation) {
        var x = Number(rotation[0]) || 0;
        var y = Number(rotation[1]) || 0;
        var z = Number(rotation[2]) || 0;
        var theta = Math.sqrt(x * x + y * y + z * z);
        if (theta < 1e-12) return [[1,0,0],[0,1,0],[0,0,1]];
        x /= theta; y /= theta; z /= theta;
        var c = Math.cos(theta);
        var s = Math.sin(theta);
        var one = 1 - c;
        return [
            [c + x*x*one, x*y*one - z*s, x*z*one + y*s],
            [y*x*one + z*s, c + y*y*one, y*z*one - x*s],
            [z*x*one - y*s, z*y*one + x*s, c + z*z*one]
        ];
    }

    function multiplyMatrixVector(matrix, vector) {
        return [
            matrix[0][0]*vector[0] + matrix[0][1]*vector[1] + matrix[0][2]*vector[2],
            matrix[1][0]*vector[0] + matrix[1][1]*vector[1] + matrix[1][2]*vector[2],
            matrix[2][0]*vector[0] + matrix[2][1]*vector[1] + matrix[2][2]*vector[2]
        ];
    }

    function multiplyTransposeVector(matrix, vector) {
        return [
            matrix[0][0]*vector[0] + matrix[1][0]*vector[1] + matrix[2][0]*vector[2],
            matrix[0][1]*vector[0] + matrix[1][1]*vector[1] + matrix[2][1]*vector[2],
            matrix[0][2]*vector[0] + matrix[1][2]*vector[1] + matrix[2][2]*vector[2]
        ];
    }

    function cameraForShot(cameras, cameraId) {
        if (cameras[cameraId]) return cameras[cameraId];
        var stripped = String(cameraId || "").replace(/^v2\s+/i, "");
        if (cameras[stripped]) return cameras[stripped];
        if (cameras["v2 " + stripped]) return cameras["v2 " + stripped];
        return null;
    }

    function parseAlignedBundle(shotsSource, camerasSource) {
        var shotsGeojson = typeof shotsSource === "string" ? JSON.parse(shotsSource) : shotsSource;
        var cameras = typeof camerasSource === "string" ? JSON.parse(camerasSource) : camerasSource;
        if (!shotsGeojson || !Array.isArray(shotsGeojson.features) || !cameras || typeof cameras !== "object") {
            throw new Error("Invalid shots.geojson or cameras.json.");
        }
        var shots = {};
        shotsGeojson.features.forEach(function(feature) {
            var properties = feature && feature.properties || {};
            var camera = cameraForShot(cameras, properties.camera);
            var center = properties.translation;
            var rotation = properties.rotation;
            if (!properties.filename || !camera || !Array.isArray(center) || center.length < 3 || !Array.isArray(rotation) || rotation.length < 3) return;
            shots[properties.filename] = {
                filename: properties.filename,
                camera: camera,
                center: center.slice(0, 3).map(Number),
                rotation: rotation.slice(0, 3).map(Number),
                rotationMatrix: rodrigues(rotation),
                width: Number(camera.width || properties.width),
                height: Number(camera.height || properties.height)
            };
        });
        var names = Object.keys(shots);
        if (names.length < 2) throw new Error("The aligned files do not contain at least two usable camera shots.");
        return {shots:shots, cameras:cameras, shotCount:names.length};
    }

    function undistortNormalized(camera, u, v) {
        var type = String(camera.projection_type || "perspective").toLowerCase();
        var fx = number(camera.focal_x, number(camera.focal, 1));
        var fy = number(camera.focal_y, fx);
        var cx = number(camera.c_x, 0);
        var cy = number(camera.c_y, 0);
        if (!finite(fx) || !finite(fy) || Math.abs(fx) < 1e-12 || Math.abs(fy) < 1e-12) return null;
        var xd = (u - cx) / fx;
        var yd = (v - cy) / fy;
        var k1 = number(camera.k1, 0), k2 = number(camera.k2, 0), k3 = number(camera.k3, 0);

        if (type === "fisheye" || type === "dual") {
            var rd = Math.sqrt(xd*xd + yd*yd);
            if (rd < 1e-12) return [0, 0];
            var theta = rd;
            for (var fi = 0; fi < 10; fi += 1) {
                var t2 = theta*theta;
                var polynomial = theta * (1 + k1*t2 + k2*t2*t2) - rd;
                var derivative = 1 + 3*k1*t2 + 5*k2*t2*t2;
                if (Math.abs(derivative) < 1e-12) break;
                theta -= polynomial / derivative;
            }
            var radius = Math.tan(theta);
            return [xd / rd * radius, yd / rd * radius];
        }

        var x = xd, y = yd;
        var p1 = number(camera.p1, 0), p2 = number(camera.p2, 0);
        for (var i = 0; i < 12; i += 1) {
            var r2 = x*x + y*y;
            var radial = 1 + k1*r2 + k2*r2*r2 + k3*r2*r2*r2;
            if (Math.abs(radial) < 1e-12) return null;
            var tx = 2*p1*x*y + p2*(r2 + 2*x*x);
            var ty = 2*p2*x*y + p1*(r2 + 2*y*y);
            x = (xd - tx) / radial;
            y = (yd - ty) / radial;
        }
        return [x, y];
    }

    function pixelRay(shot, px, py) {
        var scale = Math.max(shot.width, shot.height);
        if (!finite(scale) || scale <= 0) return null;
        var u = (Number(px) - shot.width / 2) / scale;
        var v = (Number(py) - shot.height / 2) / scale;
        var undistorted = undistortNormalized(shot.camera, u, v);
        if (!undistorted) return null;
        var cameraRay = normalizeVector([undistorted[0], undistorted[1], 1]);
        return cameraRay ? normalizeVector(multiplyTransposeVector(shot.rotationMatrix, cameraRay)) : null;
    }

    function solve3x3(matrix, vector) {
        var a=matrix[0][0], b=matrix[0][1], c=matrix[0][2];
        var d=matrix[1][0], e=matrix[1][1], f=matrix[1][2];
        var g=matrix[2][0], h=matrix[2][1], i=matrix[2][2];
        var determinant = a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g);
        if (Math.abs(determinant) < 1e-10) return null;
        var inverse = [
            [(e*i-f*h)/determinant, (c*h-b*i)/determinant, (b*f-c*e)/determinant],
            [(f*g-d*i)/determinant, (a*i-c*g)/determinant, (c*d-a*f)/determinant],
            [(d*h-e*g)/determinant, (b*g-a*h)/determinant, (a*e-b*d)/determinant]
        ];
        return multiplyMatrixVector(inverse, vector);
    }

    function triangulateAlignedPoint(point, bundle) {
        if (!point || !bundle || !bundle.shots) return null;
        var rays = [];
        Object.keys(point.observations || {}).forEach(function(filename) {
            var shot = bundle.shots[filename];
            var observation = point.observations[filename];
            if (!shot) return;
            var direction = pixelRay(shot, observation.px, observation.py);
            if (direction) rays.push({center:shot.center, direction:direction});
        });
        if (rays.length < 2) return null;
        var matrix = [[0,0,0],[0,0,0],[0,0,0]];
        var vector = [0,0,0];
        rays.forEach(function(ray) {
            for (var row = 0; row < 3; row += 1) {
                for (var column = 0; column < 3; column += 1) {
                    var value = (row === column ? 1 : 0) - ray.direction[row] * ray.direction[column];
                    matrix[row][column] += value;
                    vector[row] += value * ray.center[column];
                }
            }
        });
        var position = solve3x3(matrix, vector);
        return position ? {position:position, observationCount:rays.length} : null;
    }

    function projectAlignedPoint(shot, position) {
        var relative = [position[0]-shot.center[0], position[1]-shot.center[1], position[2]-shot.center[2]];
        var cameraPoint = multiplyMatrixVector(shot.rotationMatrix, relative);
        if (cameraPoint[2] <= 1e-8) return null;
        var x = cameraPoint[0] / cameraPoint[2];
        var y = cameraPoint[1] / cameraPoint[2];
        var camera = shot.camera;
        var type = String(camera.projection_type || "perspective").toLowerCase();
        var fx = number(camera.focal_x, number(camera.focal, 1));
        var fy = number(camera.focal_y, fx);
        var cx = number(camera.c_x, 0), cy = number(camera.c_y, 0);
        var k1 = number(camera.k1, 0), k2 = number(camera.k2, 0), k3 = number(camera.k3, 0);
        var p1 = number(camera.p1, 0), p2 = number(camera.p2, 0);
        var u, v;
        if (type === "fisheye" || type === "dual") {
            var radius = Math.sqrt(x*x + y*y);
            var theta = Math.atan(radius);
            var theta2 = theta*theta;
            var distortedRadius = theta * (1 + k1*theta2 + k2*theta2*theta2);
            var ratio = radius < 1e-12 ? 1 : distortedRadius / radius;
            u = fx*x*ratio + cx;
            v = fy*y*ratio + cy;
        } else {
            var r2 = x*x + y*y;
            var radial = 1 + k1*r2 + k2*r2*r2 + k3*r2*r2*r2;
            var tx = 2*p1*x*y + p2*(r2 + 2*x*x);
            var ty = 2*p2*x*y + p1*(r2 + 2*y*y);
            u = fx*(radial*x + tx) + cx;
            v = fy*(radial*y + ty) + cy;
        }
        var scale = Math.max(shot.width, shot.height);
        return {px:u*scale + shot.width/2, py:v*scale + shot.height/2};
    }

    function alignedPrediction(point, bundle, filename) {
        var shot = bundle && bundle.shots && bundle.shots[filename];
        var triangulated = triangulateAlignedPoint(point, bundle);
        if (!shot || !triangulated) return null;
        var pixel = projectAlignedPoint(shot, triangulated.position);
        if (!pixel) return null;
        return {
            x:pixel.px / shot.width,
            y:pixel.py / shot.height,
            px:pixel.px,
            py:pixel.py,
            assisted:true,
            mode:"aligned",
            observationCount:triangulated.observationCount
        };
    }

    function formatNumber(value, decimals) {
        var text = Number(value).toFixed(decimals);
        return text.replace(/\.?0+$/, "");
    }

    function exportGcpList(srs, points) {
        var lines = [String(srs || "EPSG:4326").trim() || "EPSG:4326"];
        var count = 0;
        points.forEach(function(point) {
            Object.keys(point.observations || {}).sort().forEach(function(filename) {
                var observation = point.observations[filename];
                if (/\s/.test(filename)) throw new Error("Image filenames cannot contain spaces in ODM gcp_list.txt: " + filename);
                lines.push([
                    formatNumber(point.x, 10),
                    formatNumber(point.y, 10),
                    formatNumber(point.z, 6),
                    formatNumber(observation.px, 3),
                    formatNumber(observation.py, 3),
                    filename,
                    (point.isCheckpoint ? "CHK-" : "") + cleanName(point.name, point.id).replace(/^CHK[-_]+/i, "")
                ].join(" "));
                count += 1;
            });
        });
        if (!count) throw new Error("Add at least one image observation before exporting.");
        return lines.join("\n") + "\n";
    }

    return {
        cleanName: cleanName,
        exportGcpList: exportGcpList,
        haversineMeters: haversineMeters,
        parseExif: parseExif,
        parseGcpText: parseGcpText,
        parseImageMetadata: parseImageMetadata,
        parseJpegDimensions: parseJpegDimensions,
        parseAlignedBundle: parseAlignedBundle,
        parseXmp: parseXmp,
        alignedPrediction: alignedPrediction,
        assistPrediction: assistPrediction,
        epipolarGpsPrediction: epipolarGpsPrediction,
        gpsCameraModel: gpsCameraModel,
        projectGpsPoint: projectGpsPoint,
        rayFromGpsCamera: rayFromGpsCamera,
        rankImages: rankImages,
        refinePrediction: refinePrediction,
        relativeMeters: relativeMeters,
        triangulateGpsObservations: triangulateGpsObservations,
        transformToWgs84Locally: transformToWgs84Locally,
        utmToWgs84: utmToWgs84
    };
});

