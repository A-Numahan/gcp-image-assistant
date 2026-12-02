(function() {
    "use strict";

    var root = document.getElementById("gcpia-app");
    var Core = window.GcpImageAssistantCore;
    if (!root || !Core) return;

    function byId(id) { return document.getElementById(id); }
    function escapeHtml(value) {
        var div = document.createElement("div");
        div.textContent = value === null || value === undefined ? "" : String(value);
        return div.innerHTML;
    }
    function finite(value) { return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)); }
    function rounded(value, digits) { return finite(value) ? Number(value).toFixed(digits) : "—"; }
    function observationCount(point) { return Object.keys(point.observations || {}).length; }

    var MAX_ZOOM = 128;
    var WHEEL_ZOOM_STEP = 1.25;
    var FINE_WHEEL_ZOOM_STEP = 1.06;

    var els = {
        alert: byId("gcpia-alert"),
        srs: byId("gcpia-srs"),
        srsHelp: byId("gcpia-srs-help"),
        gcpFile: byId("gcpia-gcp-file"),
        gcpText: byId("gcpia-gcp-text"),
        loadText: byId("gcpia-load-text"),
        gcpSummary: byId("gcpia-gcp-summary"),
        imageInput: byId("gcpia-images"),
        imageSummary: byId("gcpia-image-summary"),
        progress: byId("gcpia-progress"),
        progressBar: root.querySelector("#gcpia-progress .progress-bar"),
        topN: byId("gcpia-top-n"),
        agl: byId("gcpia-agl"),
        hfov: byId("gcpia-hfov"),
        maxDistance: byId("gcpia-max-distance"),
        resetSettings: byId("gcpia-reset-settings"),
        workspace: byId("gcpia-workspace"),
        currentGcp: byId("gcpia-current-gcp"),
        gcpCoords: byId("gcpia-gcp-coords"),
        gcpList: byId("gcpia-gcp-list"),
        minimap: byId("gcpia-minimap"),
        allGcp: byId("gcpia-all-gcp"),
        allChk: byId("gcpia-all-chk"),
        prevGcp: byId("gcpia-prev-gcp"),
        nextGcp: byId("gcpia-next-gcp"),
        currentImage: byId("gcpia-current-image"),
        currentMeta: byId("gcpia-current-meta"),
        imageStage: byId("gcpia-image-stage"),
        emptyStage: byId("gcpia-empty-stage"),
        imageWrap: byId("gcpia-image-wrap"),
        image: byId("gcpia-image"),
        epipolarOverlay: byId("gcpia-epipolar-overlay"),
        epipolarLine: byId("gcpia-epipolar-line"),
        searchWindow: byId("gcpia-search-window"),
        estimateMarker: byId("gcpia-estimate-marker"),
        marker: byId("gcpia-marker"),
        candidates: byId("gcpia-candidates"),
        candidateCount: byId("gcpia-candidate-count"),
        zoomIn: byId("gcpia-zoom-in"),
        zoomOut: byId("gcpia-zoom-out"),
        zoomLabel: byId("gcpia-zoom-label"),
        removeObservation: byId("gcpia-remove-observation"),
        exportButton: byId("gcpia-export"),
        observationSummary: byId("gcpia-observation-summary"),
        coverage: byId("gcpia-coverage")
    };

    var state = {
        srs: "EPSG:4326",
        points: [],
        images: [],
        pointIndex: 0,
        candidates: [],
        candidateIndex: -1,
        objectUrl: null,
        zoom: 1,
        baseScale: 1,
        pendingAutoCenter: false,
        suppressImageClick: false,
        gcpSourceText: null,
        gcpSourceLabel: null
    };

    // WebODM can keep an older compiled Django template after replacing a plugin.
    // Create the optional estimate overlay here as a fallback so one stale template
    // cannot stop zooming or point marking.
    if (!els.estimateMarker && els.imageWrap) {
        els.estimateMarker = document.createElement("span");
        els.estimateMarker.id = "gcpia-estimate-marker";
        els.estimateMarker.className = "gcpia-estimate-marker";
        els.estimateMarker.style.display = "none";
        els.estimateMarker.appendChild(document.createElement("span"));
        els.imageWrap.appendChild(els.estimateMarker);
    }
    if (!els.searchWindow && els.imageWrap) {
        els.searchWindow = document.createElement("span");
        els.searchWindow.id = "gcpia-search-window";
        els.searchWindow.className = "gcpia-search-window";
        els.searchWindow.style.display = "none";
        els.imageWrap.appendChild(els.searchWindow);
    }
    if (!els.epipolarOverlay && els.imageWrap) {
        var svgNamespace = "http://www.w3.org/2000/svg";
        els.epipolarOverlay = document.createElementNS ? document.createElementNS(svgNamespace, "svg") : document.createElement("svg");
        els.epipolarOverlay.id = "gcpia-epipolar-overlay";
        els.epipolarOverlay.className = "gcpia-epipolar-overlay";
        els.epipolarOverlay.style.display = "none";
        els.epipolarOverlay.setAttribute("viewBox", "0 0 100 100");
        els.epipolarOverlay.setAttribute("preserveAspectRatio", "none");
        els.epipolarLine = document.createElementNS ? document.createElementNS(svgNamespace, "line") : document.createElement("line");
        els.epipolarLine.id = "gcpia-epipolar-line";
        els.epipolarOverlay.appendChild(els.epipolarLine);
        els.imageWrap.appendChild(els.epipolarOverlay);
    }

    var pan = {
        active: false,
        moved: false,
        pointerId: null,
        startX: 0,
        startY: 0,
        scrollLeft: 0,
        scrollTop: 0
    };

    function showAlert(message, type) {
        if (!message) {
            els.alert.style.display = "none";
            return;
        }
        els.alert.className = "alert alert-" + (type || "info");
        els.alert.textContent = message;
        els.alert.style.display = "block";
    }

    function updateCrsUi() {
        var value = String(els.srs.value || "").trim().toUpperCase();
        var message;
        if (value === "EPSG:32647") message = "UTM zone 47N: X = Easting, Y = Northing (metres).";
        else if (value === "EPSG:32648") message = "UTM zone 48N: X = Easting, Y = Northing (metres).";
        else if (value === "EPSG:4326") message = "Latitude/Longitude: X = longitude, Y = latitude (decimal degrees).";
        else message = "Custom CRS: enter an EPSG code or a valid PROJ string.";
        if (els.srsHelp) els.srsHelp.textContent = message;
        Array.prototype.forEach.call(root.querySelectorAll("[data-gcpia-srs]"), function(button) {
            button.classList.toggle("active", String(button.dataset.gcpiaSrs).toUpperCase() === value);
        });
    }

    function settings() {
        return {
            topN: Number(els.topN.value) || 12,
            agl: Number(els.agl.value) || 80,
            hfov: Number(els.hfov.value) || 74,
            maxDistance: Number(els.maxDistance.value) || 0
        };
    }

    function currentPoint() { return state.points[state.pointIndex] || null; }
    function currentCandidate() { return state.candidates[state.candidateIndex] || null; }
    function pointDisplayName(point) { return (point && point.isCheckpoint ? "CHK-" : "") + (point ? point.name : ""); }
    function updatePointSummary() {
        var checkpoints = state.points.filter(function(point) { return point.isCheckpoint; }).length;
        var controls = state.points.length - checkpoints;
        els.gcpSummary.textContent = (state.gcpSourceLabel ? state.gcpSourceLabel + " · " : "") + state.points.length + " points loaded · " + controls + " GCP · " + checkpoints + " CHK";
        els.gcpSummary.classList.add("loaded");
    }

    async function addWgs84Coordinates(parsed) {
        var pending = parsed.points.filter(function(point) { return !finite(point.lat) || !finite(point.lon); });
        if (!pending.length) return parsed;

        var serverPending = [];
        pending.forEach(function(point) {
            var transformed = Core.transformToWgs84Locally(parsed.srs, point.x, point.y);
            if (transformed) {
                point.lon = transformed[0];
                point.lat = transformed[1];
            } else {
                serverPending.push(point);
            }
        });
        if (!serverPending.length) return parsed;

        var csrf = root.querySelector("[name=csrfmiddlewaretoken]");
        var response = await fetch("transform/", {
            method: "POST",
            credentials: "same-origin",
            headers: {
                "Content-Type": "application/json",
                "X-CSRFToken": csrf ? csrf.value : ""
            },
            body: JSON.stringify({srs: parsed.srs, points: serverPending.map(function(point) { return [point.x, point.y]; })})
        });
        var payload = await response.json().catch(function() { return {}; });
        if (!response.ok) throw new Error(payload.error || "Coordinate conversion failed.");
        serverPending.forEach(function(point, index) {
            point.lon = payload.points[index][0];
            point.lat = payload.points[index][1];
        });
        return parsed;
    }

    async function loadGcpText(text, rememberSource) {
        showAlert("Converting control-point coordinates…", "info");
        try {
            var previousTypes = {};
            if (rememberSource === false) state.points.forEach(function(point) { previousTypes[point.name] = !!point.isCheckpoint; });
            if (rememberSource !== false) state.gcpSourceText = String(text || "");
            var parsed = Core.parseGcpText(text, els.srs.value);
            await addWgs84Coordinates(parsed);
            parsed.points.forEach(function(point) {
                var prefixed = /^CHK[-_]/i.test(point.name);
                if (prefixed) point.name = point.name.replace(/^CHK[-_]+/i, "");
                point.isCheckpoint = Object.prototype.hasOwnProperty.call(previousTypes, point.name) ? previousTypes[point.name] : prefixed;
            });
            state.srs = parsed.srs;
            state.points = parsed.points;
            state.pointIndex = 0;
            els.srs.value = parsed.srs;
            updateCrsUi();
            updatePointSummary();
            showAlert(parsed.warnings.length ? parsed.warnings.join(" ") : "Control points loaded successfully.", parsed.warnings.length ? "warning" : "success");
            refreshAll(true);
        } catch (error) {
            showAlert(error.message || String(error), "danger");
        }
    }

    async function mapPool(items, concurrency, iterator) {
        var results = new Array(items.length);
        var cursor = 0;
        async function worker() {
            while (cursor < items.length) {
                var index = cursor;
                cursor += 1;
                results[index] = await iterator(items[index], index);
            }
        }
        var workers = [];
        for (var i = 0; i < Math.min(concurrency, items.length); i += 1) workers.push(worker());
        await Promise.all(workers);
        return results;
    }

    async function loadImages(fileList) {
        var files = Array.prototype.slice.call(fileList || []);
        if (!files.length) return;
        var duplicateNames = {};
        files.forEach(function(file) { duplicateNames[file.name] = (duplicateNames[file.name] || 0) + 1; });
        var duplicates = Object.keys(duplicateNames).filter(function(name) { return duplicateNames[name] > 1; });
        if (duplicates.length) {
            showAlert("Duplicate image filenames are not allowed: " + duplicates.slice(0, 4).join(", "), "danger");
            return;
        }

        els.progress.style.display = "block";
        els.progressBar.style.width = "0%";
        els.imageSummary.textContent = "Reading metadata from " + files.length + " images…";
        var complete = 0;
        try {
            var images = await mapPool(files, 6, async function(file) {
                var metadata;
                try { metadata = await Core.parseImageMetadata(file); }
                catch (error) {
                    metadata = {file:file, name:file.name, size:file.size, width:null, height:null, orientation:1, gps:{lat:null, lon:null, alt:null}, metadataSource:"error"};
                }
                complete += 1;
                els.progressBar.style.width = Math.round(complete / files.length * 100) + "%";
                return metadata;
            });
            state.images = images;
            var geotagged = images.filter(function(image) { return image.gps && finite(image.gps.lat) && finite(image.gps.lon); }).length;
            var oriented = images.filter(function(image) { return finite(image.yaw) || finite(image.pitch) || finite(image.hfov); }).length;
            els.imageSummary.innerHTML = "<strong>" + images.length + "</strong> images<br><strong>" + geotagged + "</strong> with GPS<br><strong>" + oriented + "</strong> with orientation/FOV metadata";
            var issues = [];
            if (!geotagged) issues.push("No usable image GPS metadata was found.");
            if (images.some(function(image) { return /\s/.test(image.name); })) issues.push("Some filenames contain spaces; ODM cannot use those names in gcp_list.txt.");
            if (images.some(function(image) { return image.orientation && image.orientation !== 1; })) issues.push("Some images have EXIF rotation; verify exported pixels carefully.");
            showAlert(issues.length ? issues.join(" ") : "Image metadata loaded successfully.", issues.length ? "warning" : "success");
            refreshAll(true);
        } finally {
            window.setTimeout(function() { els.progress.style.display = "none"; }, 350);
        }
    }

    function renderGcpList() {
        var html = "";
        state.points.forEach(function(point, index) {
            var count = observationCount(point);
            html += '<div class="gcpia-point-row ' + (index === state.pointIndex ? "active" : "") + '">' +
                '<button type="button" class="gcpia-list-button gcpia-point-select" data-index="' + index + '">' +
                '<span class="badge">' + count + '</span><span class="gcpia-title">' + escapeHtml(pointDisplayName(point)) + '</span>' +
                '<span class="gcpia-subtitle">' + rounded(point.lat, 7) + ", " + rounded(point.lon, 7) + '</span></button>' +
                '<button type="button" class="btn btn-xs gcpia-type-toggle ' + (point.isCheckpoint ? "btn-warning" : "btn-primary") + '" data-index="' + index + '" title="Click to change between GCP and CHK">' + (point.isCheckpoint ? "CHK" : "GCP") + '</button></div>';
        });
        els.gcpList.innerHTML = html;
    }

    function renderMinimap() {
        if (!els.minimap) return;
        var valid = state.points.map(function(point, index) {
            return {point:point, index:index, lat:Number(point.lat), lon:Number(point.lon)};
        }).filter(function(item) { return Number.isFinite(item.lat) && Number.isFinite(item.lon); });
        if (!valid.length) {
            els.minimap.innerHTML = '<div class="gcpia-minimap-empty">No map coordinates</div>';
            return;
        }
        var width = 300, height = 170, padding = 20;
        var meanLat = valid.reduce(function(sum, item) { return sum + item.lat; }, 0) / valid.length;
        var longitudeScale = Math.max(0.15, Math.cos(meanLat * Math.PI / 180));
        valid.forEach(function(item) { item.mx = item.lon * longitudeScale; item.my = item.lat; });
        var minX = Math.min.apply(null, valid.map(function(item) { return item.mx; }));
        var maxX = Math.max.apply(null, valid.map(function(item) { return item.mx; }));
        var minY = Math.min.apply(null, valid.map(function(item) { return item.my; }));
        var maxY = Math.max.apply(null, valid.map(function(item) { return item.my; }));
        var rangeX = Math.max(maxX - minX, 1e-9);
        var rangeY = Math.max(maxY - minY, 1e-9);
        var scale = Math.min((width - padding * 2) / rangeX, (height - padding * 2) / rangeY);
        var usedWidth = rangeX * scale, usedHeight = rangeY * scale;
        var offsetX = (width - usedWidth) / 2, offsetY = (height - usedHeight) / 2;
        var svg = '<svg viewBox="0 0 ' + width + " " + height + '" role="img" aria-label="Control point overview map">' +
            '<rect class="gcpia-map-background" x="0" y="0" width="300" height="170" rx="5" />' +
            '<path class="gcpia-map-grid" d="M75 0V170M150 0V170M225 0V170M0 42.5H300M0 85H300M0 127.5H300" />';
        valid.forEach(function(item) {
            var x = offsetX + (item.mx - minX) * scale;
            var y = height - (offsetY + (item.my - minY) * scale);
            var active = item.index === state.pointIndex;
            var classes = "gcpia-map-point " + (item.point.isCheckpoint ? "chk" : "gcp") + (active ? " active" : "");
            var label = escapeHtml(pointDisplayName(item.point));
            svg += '<g class="gcpia-map-target" data-index="' + item.index + '"><circle class="' + classes + '" cx="' + x.toFixed(2) + '" cy="' + y.toFixed(2) + '" r="' + (active ? 7 : 5) + '"><title>' + label + " · " + rounded(item.lat, 7) + ", " + rounded(item.lon, 7) + '</title></circle>';
            if (active || valid.length <= 15) svg += '<text class="gcpia-map-label" x="' + (x + 8).toFixed(2) + '" y="' + (y - 7).toFixed(2) + '">' + label + '</text>';
            svg += '</g>';
        });
        els.minimap.innerHTML = svg + '</svg>';
    }

    function setPointCheckpoint(index, isCheckpoint) {
        var point = state.points[Number(index)];
        if (!point) return;
        point.isCheckpoint = !!isCheckpoint;
        updatePointSummary();
        renderGcpList();
        renderPointHeader();
        renderCoverage();
        renderMinimap();
        updateMarker();
    }

    function setAllCheckpoints(isCheckpoint) {
        state.points.forEach(function(point) { point.isCheckpoint = !!isCheckpoint; });
        updatePointSummary();
        renderGcpList();
        renderPointHeader();
        renderCoverage();
        renderMinimap();
        updateMarker();
        showAlert("All " + state.points.length + " points set as " + (isCheckpoint ? "CHK" : "GCP") + ".", "success");
    }

    function renderCandidates() {
        var point = currentPoint();
        if (!point) return;
        els.candidateCount.textContent = state.candidates.length;
        if (!state.candidates.length) {
            els.candidates.innerHTML = '<div class="gcpia-candidate-missing">No candidate images. Check image GPS, GCP CRS, and max-distance settings.</div>';
            selectCandidate(-1);
            return;
        }
        var html = "";
        state.candidates.forEach(function(candidate, index) {
            var observed = !!point.observations[candidate.image.name];
            var badges = observed ? '<span class="badge">saved</span>' : "";
            var footprint = candidate.inside ? '<span class="gcpia-candidate-inside">likely in frame</span>' : "nearest";
            html += '<button type="button" class="gcpia-list-button ' + (index === state.candidateIndex ? "active " : "") + (observed ? "observed" : "") + '" data-index="' + index + '">' +
                badges + '<span class="gcpia-title">' + escapeHtml(candidate.image.name) + '</span>' +
                '<span class="gcpia-subtitle">' + Math.round(candidate.distance) + ' m · ' + footprint + '</span></button>';
        });
        els.candidates.innerHTML = html;
    }

    function renderPointHeader() {
        var point = currentPoint();
        if (!point) return;
        els.currentGcp.textContent = pointDisplayName(point) + " (" + (state.pointIndex + 1) + "/" + state.points.length + ")";
        els.gcpCoords.textContent = "XYZ " + [point.x, point.y, point.z].join(", ") + "\nWGS84 " + rounded(point.lat, 8) + ", " + rounded(point.lon, 8);
        els.prevGcp.disabled = state.points.length < 2;
        els.nextGcp.disabled = state.points.length < 2;
    }

    function renderCoverage() {
        var total = state.points.reduce(function(sum, point) { return sum + observationCount(point); }, 0);
        els.exportButton.disabled = total === 0;
        els.observationSummary.style.display = state.points.length ? "block" : "none";
        els.coverage.innerHTML = '<div class="gcpia-coverage-grid">' + state.points.map(function(point) {
            var count = observationCount(point);
            return '<div class="gcpia-coverage-item ' + (count >= 3 ? "good" : "") + '"><strong>' + escapeHtml(pointDisplayName(point)) + '</strong>' + count + ' observation' + (count === 1 ? "" : "s") + '</div>';
        }).join("") + '</div><p class="help-block" style="margin-top:10px">' + total + ' total observations. Three or more well-spread observations per point is a useful practical target; verify every mark before processing.</p>';
    }

    function rerank(resetSelection) {
        var point = currentPoint();
        state.candidates = point ? Core.rankImages(point, state.images, settings()) : [];
        if (resetSelection || state.candidateIndex >= state.candidates.length) state.candidateIndex = state.candidates.length ? 0 : -1;
    }

    function refreshAll(resetCandidate) {
        els.workspace.style.display = state.points.length ? "grid" : "none";
        if (!state.points.length) return;
        rerank(resetCandidate);
        renderGcpList();
        renderMinimap();
        renderPointHeader();
        renderCoverage();
        renderCandidates();
        selectCandidate(state.candidateIndex, true);
    }

    function applyZoom() {
        if (!els.image.naturalWidth || state.candidateIndex < 0) return;
        var width = Math.max(1, Math.round(els.image.naturalWidth * state.baseScale * state.zoom));
        var height = Math.max(1, Math.round(els.image.naturalHeight * state.baseScale * state.zoom));
        els.image.style.width = width + "px";
        els.image.style.height = height + "px";
        els.imageWrap.style.width = width + "px";
        els.imageWrap.style.height = height + "px";
        els.zoomLabel.textContent = String(Number(state.zoom < 10 ? state.zoom.toFixed(2) : state.zoom.toFixed(1))) + "×";
        els.zoomOut.disabled = state.zoom <= 1;
        els.zoomIn.disabled = state.zoom >= MAX_ZOOM;
        updateMarker();
    }

    function setZoom(nextZoom, anchor) {
        if (!els.image.naturalWidth || state.candidateIndex < 0) return;
        var oldRect = els.image.getBoundingClientRect();
        var relativeX = 0.5;
        var relativeY = 0.5;
        var anchorX = oldRect.left + oldRect.width / 2;
        var anchorY = oldRect.top + oldRect.height / 2;

        if (anchor && oldRect.width && oldRect.height) {
            anchorX = anchor.clientX;
            anchorY = anchor.clientY;
            relativeX = Math.max(0, Math.min(1, (anchorX - oldRect.left) / oldRect.width));
            relativeY = Math.max(0, Math.min(1, (anchorY - oldRect.top) / oldRect.height));
        }

        state.zoom = Math.max(1, Math.min(MAX_ZOOM, nextZoom));
        applyZoom();

        if (anchor) {
            var newRect = els.image.getBoundingClientRect();
            var newAnchorX = newRect.left + relativeX * newRect.width;
            var newAnchorY = newRect.top + relativeY * newRect.height;
            els.imageStage.scrollLeft += newAnchorX - anchorX;
            els.imageStage.scrollTop += newAnchorY - anchorY;
        }
    }

    function fitImage() {
        var candidate = currentCandidate();
        if (!candidate || !els.image.naturalWidth) return;
        candidate.image.width = candidate.image.width || els.image.naturalWidth;
        candidate.image.height = candidate.image.height || els.image.naturalHeight;
        var maxWidth = Math.max(240, els.imageStage.clientWidth - 8);
        var maxHeight = Math.max(300, els.imageStage.clientHeight - 8);
        state.baseScale = Math.min(1, maxWidth / els.image.naturalWidth, maxHeight / els.image.naturalHeight);
        applyZoom();
    }

    function predictionForCurrent() {
        var point = currentPoint();
        var candidate = currentCandidate();
        if (!point || !candidate) return null;
        return Core.assistPrediction ? Core.assistPrediction(point, state.images, candidate, settings()) : {
            x:candidate.predictedX, y:candidate.predictedY, mode:"gps", assisted:false, observationCount:0, searchRadius:0.18
        };
    }

    function hideAssistOverlays() {
        if (els.estimateMarker) els.estimateMarker.style.display = "none";
        if (els.searchWindow) els.searchWindow.style.display = "none";
        if (els.epipolarOverlay) els.epipolarOverlay.style.display = "none";
    }

    function lineEndpoints(line) {
        if (!line || !finite(line.a) || !finite(line.b) || !finite(line.c)) return null;
        var points = [];
        function add(x, y) {
            if (x >= -1e-6 && x <= 1.000001 && y >= -1e-6 && y <= 1.000001 &&
                !points.some(function(point) { return Math.abs(point[0]-x) < 1e-5 && Math.abs(point[1]-y) < 1e-5; })) {
                points.push([Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))]);
            }
        }
        if (Math.abs(line.b) > 1e-10) {
            add(0, -line.c/line.b);
            add(1, -(line.a+line.c)/line.b);
        }
        if (Math.abs(line.a) > 1e-10) {
            add(-line.c/line.a, 0);
            add(-(line.b+line.c)/line.a, 1);
        }
        return points.length >= 2 ? [points[0], points[1]] : null;
    }

    function centerStageOnPrediction(prediction) {
        if (!prediction || !finite(prediction.x) || !finite(prediction.y)) return;
        var left = (els.imageWrap.offsetLeft || 0) + Number(prediction.x) * els.imageWrap.offsetWidth;
        var top = (els.imageWrap.offsetTop || 0) + Number(prediction.y) * els.imageWrap.offsetHeight;
        els.imageStage.scrollLeft = Math.max(0, left - els.imageStage.clientWidth / 2);
        els.imageStage.scrollTop = Math.max(0, top - els.imageStage.clientHeight / 2);
    }

    function autoFocusPrediction() {
        if (!state.pendingAutoCenter) return;
        state.pendingAutoCenter = false;
        var point = currentPoint();
        var candidate = currentCandidate();
        if (!point || !candidate || point.observations[candidate.image.name]) return;
        var prediction = predictionForCurrent();
        if (!prediction || !prediction.assisted) return;
        state.zoom = prediction.mode === "triangulated" ? 10 : 6;
        applyZoom();
        window.requestAnimationFrame(function() { centerStageOnPrediction(prediction); });
    }

    function fitAndAssistImage() {
        fitImage();
        autoFocusPrediction();
    }

    function updateMarker() {
        var point = currentPoint();
        var candidate = currentCandidate();
        if (!point || !candidate) {
            els.marker.style.display = "none";
            hideAssistOverlays();
            return;
        }
        var observation = point.observations[candidate.image.name];
        if (!observation || !els.image.naturalWidth) {
            els.marker.style.display = "none";
            els.removeObservation.disabled = true;
            updateEstimateMarker(candidate, point, false);
            return;
        }
        hideAssistOverlays();
        els.marker.style.left = (observation.px / els.image.naturalWidth * 100) + "%";
        els.marker.style.top = (observation.py / els.image.naturalHeight * 100) + "%";
        els.marker.style.display = "block";
        els.removeObservation.disabled = false;
    }

    function updateEstimateMarker(candidate, point, hasObservation) {
        var prediction = predictionForCurrent();
        if (hasObservation || !candidate || !prediction || !finite(prediction.x) || !finite(prediction.y)) {
            hideAssistOverlays();
            return;
        }
        var x = Math.max(0, Math.min(1, prediction.x));
        var y = Math.max(0, Math.min(1, prediction.y));
        els.estimateMarker.style.left = (x * 100) + "%";
        els.estimateMarker.style.top = (y * 100) + "%";
        els.estimateMarker.className = "gcpia-estimate-marker gcpia-estimate-" + prediction.mode;
        var label = els.estimateMarker.querySelector("span");
        if (label) {
            if (prediction.mode === "triangulated") label.textContent = "3D reprojection · " + prediction.observationCount + " views";
            else if (prediction.mode === "epipolar") label.textContent = "Epipolar guide · from " + prediction.sourceFilename;
            else label.textContent = "GPS approx. " + pointDisplayName(point);
        }
        els.estimateMarker.style.display = "block";

        if (els.searchWindow) {
            var radius = Number(prediction.searchRadius) || 0.15;
            els.searchWindow.style.left = (x * 100) + "%";
            els.searchWindow.style.top = (y * 100) + "%";
            els.searchWindow.style.width = (radius * 200) + "%";
            els.searchWindow.style.height = (radius * 200) + "%";
            els.searchWindow.className = "gcpia-search-window gcpia-search-" + prediction.mode;
            els.searchWindow.style.display = prediction.assisted ? "block" : "none";
        }
        var endpoints = prediction.mode === "epipolar" ? lineEndpoints(prediction.line) : null;
        if (els.epipolarOverlay && els.epipolarLine && endpoints) {
            els.epipolarLine.setAttribute("x1", endpoints[0][0] * 100);
            els.epipolarLine.setAttribute("y1", endpoints[0][1] * 100);
            els.epipolarLine.setAttribute("x2", endpoints[1][0] * 100);
            els.epipolarLine.setAttribute("y2", endpoints[1][1] * 100);
            els.epipolarOverlay.style.display = "block";
        } else if (els.epipolarOverlay) {
            els.epipolarOverlay.style.display = "none";
        }
    }

    function selectCandidate(index, preserveUrl) {
        state.candidateIndex = Number(index);
        var candidate = currentCandidate();
        var point = currentPoint();
        renderCandidates();
        if (!candidate) {
            if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
            state.objectUrl = null;
            els.image.removeAttribute("src");
            els.imageWrap.style.display = "none";
            els.emptyStage.style.display = "block";
            els.currentImage.textContent = "Select a candidate image";
            els.currentMeta.textContent = "";
            els.marker.style.display = "none";
            hideAssistOverlays();
            els.removeObservation.disabled = true;
            return;
        }

        state.zoom = 1;
        state.pendingAutoCenter = !point || !point.observations[candidate.image.name];
        var sameUrl = preserveUrl && state.objectUrl && els.image.dataset.filename === candidate.image.name;
        if (!sameUrl) {
            if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
            state.objectUrl = URL.createObjectURL(candidate.image.file);
            els.image.dataset.filename = candidate.image.name;
            els.image.src = state.objectUrl;
        }
        els.emptyStage.style.display = "none";
        els.imageWrap.style.display = "block";
        els.currentImage.textContent = candidate.image.name;
        var details = [Math.round(candidate.distance) + " m from GCP", Math.round(candidate.footprintWidth) + "×" + Math.round(candidate.footprintHeight) + " m footprint"];
        if (candidate.usedOrientation) details.push("orientation used");
        else details.push("GPS + distance");
        var assist = predictionForCurrent();
        if (assist && assist.mode === "triangulated") details.push("3D reprojection from " + assist.observationCount + " views");
        else if (assist && assist.mode === "epipolar") details.push("epipolar guide from 1+ view");
        els.currentMeta.textContent = details.join(" · ");
        if (sameUrl && els.image.complete && els.image.naturalWidth) fitAndAssistImage();
        updateMarker();
    }

    function selectPoint(index) {
        if (!state.points.length) return;
        state.pointIndex = (Number(index) + state.points.length) % state.points.length;
        refreshAll(true);
    }

    function saveObservation(event) {
        if (state.suppressImageClick) {
            state.suppressImageClick = false;
            return;
        }
        var point = currentPoint();
        var candidate = currentCandidate();
        if (!point || !candidate || !els.image.naturalWidth) return;
        var rect = els.image.getBoundingClientRect();
        var px = (event.clientX - rect.left) / rect.width * els.image.naturalWidth;
        var py = (event.clientY - rect.top) / rect.height * els.image.naturalHeight;
        px = Math.max(0, Math.min(els.image.naturalWidth - 1, px));
        py = Math.max(0, Math.min(els.image.naturalHeight - 1, py));
        point.observations[candidate.image.name] = {filename:candidate.image.name, px:px, py:py};
        updateMarker();
        renderGcpList();
        renderCandidates();
        renderCoverage();
        showAlert("Saved " + pointDisplayName(point) + " at pixel " + px.toFixed(1) + ", " + py.toFixed(1) + " in " + candidate.image.name + ".", "success");
    }

    function removeObservation() {
        var point = currentPoint();
        var candidate = currentCandidate();
        if (!point || !candidate) return;
        delete point.observations[candidate.image.name];
        updateMarker();
        renderGcpList();
        renderCandidates();
        renderCoverage();
    }

    function exportFile() {
        try {
            var text = Core.exportGcpList(state.srs, state.points);
            var blob = new Blob([text], {type:"text/plain;charset=utf-8"});
            var url = URL.createObjectURL(blob);
            var link = document.createElement("a");
            link.href = url;
            link.download = "gcp_list.txt";
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
            showAlert("gcp_list.txt exported. Upload it with the same original images when creating the WebODM task.", "success");
        } catch (error) {
            showAlert(error.message || String(error), "danger");
        }
    }

    els.gcpFile.addEventListener("change", function() {
        var file = els.gcpFile.files && els.gcpFile.files[0];
        if (!file) return;
        state.gcpSourceLabel = file.name;
        file.text().then(function(text) { return loadGcpText(text, true); }).catch(function(error) { showAlert(error.message || String(error), "danger"); });
    });
    els.loadText.addEventListener("click", function() {
        state.gcpSourceLabel = "Pasted coordinates";
        loadGcpText(els.gcpText.value, true);
    });
    root.addEventListener("click", function(event) {
        var button = event.target.closest("[data-gcpia-srs]");
        if (!button) return;
        els.srs.value = button.dataset.gcpiaSrs;
        updateCrsUi();
        if (state.gcpSourceText !== null) loadGcpText(state.gcpSourceText, false);
    });
    els.srs.addEventListener("change", function() {
        updateCrsUi();
        if (state.gcpSourceText !== null) loadGcpText(state.gcpSourceText, false);
    });
    els.srs.addEventListener("input", updateCrsUi);
    els.srs.addEventListener("keydown", function(event) {
        if (event.key === "Enter") {
            event.preventDefault();
            els.srs.blur();
        }
    });
    els.imageInput.addEventListener("change", function() { loadImages(els.imageInput.files); });
    els.gcpList.addEventListener("click", function(event) {
        var toggle = event.target.closest(".gcpia-type-toggle");
        if (toggle) {
            var point = state.points[Number(toggle.dataset.index)];
            if (point) setPointCheckpoint(toggle.dataset.index, !point.isCheckpoint);
            return;
        }
        var button = event.target.closest(".gcpia-point-select");
        if (button) selectPoint(button.dataset.index);
    });
    if (els.minimap) els.minimap.addEventListener("click", function(event) {
        var target = event.target.closest("[data-index]");
        if (target) selectPoint(target.dataset.index);
    });
    if (els.allGcp) els.allGcp.addEventListener("click", function() { setAllCheckpoints(false); });
    if (els.allChk) els.allChk.addEventListener("click", function() { setAllCheckpoints(true); });
    els.candidates.addEventListener("click", function(event) {
        var button = event.target.closest("button[data-index]");
        if (button) selectCandidate(button.dataset.index);
    });
    els.prevGcp.addEventListener("click", function() { selectPoint(state.pointIndex - 1); });
    els.nextGcp.addEventListener("click", function() { selectPoint(state.pointIndex + 1); });
    els.image.addEventListener("load", fitAndAssistImage);
    els.image.addEventListener("click", saveObservation);
    els.image.addEventListener("pointerdown", function(event) {
        if (event.button !== 0 || state.candidateIndex < 0) return;
        pan.active = true;
        pan.moved = false;
        pan.pointerId = event.pointerId;
        pan.startX = event.clientX;
        pan.startY = event.clientY;
        pan.scrollLeft = els.imageStage.scrollLeft;
        pan.scrollTop = els.imageStage.scrollTop;
        els.image.setPointerCapture(event.pointerId);
    });
    els.image.addEventListener("pointermove", function(event) {
        if (!pan.active || event.pointerId !== pan.pointerId) return;
        var dx = event.clientX - pan.startX;
        var dy = event.clientY - pan.startY;
        if (!pan.moved && Math.hypot(dx, dy) < 4) return;
        pan.moved = true;
        event.preventDefault();
        els.imageWrap.classList.add("is-panning");
        els.imageStage.scrollLeft = pan.scrollLeft - dx;
        els.imageStage.scrollTop = pan.scrollTop - dy;
    });
    function finishPan(event) {
        if (!pan.active || event.pointerId !== pan.pointerId) return;
        if (pan.moved) {
            state.suppressImageClick = true;
            window.setTimeout(function() { state.suppressImageClick = false; }, 0);
        }
        pan.active = false;
        pan.pointerId = null;
        els.imageWrap.classList.remove("is-panning");
        if (els.image.hasPointerCapture && els.image.hasPointerCapture(event.pointerId)) {
            els.image.releasePointerCapture(event.pointerId);
        }
    }
    els.image.addEventListener("pointerup", finishPan);
    els.image.addEventListener("pointercancel", finishPan);
    els.removeObservation.addEventListener("click", removeObservation);
    els.exportButton.addEventListener("click", exportFile);
    els.zoomIn.addEventListener("click", function() { setZoom(state.zoom * 2); });
    els.zoomOut.addEventListener("click", function() { setZoom(state.zoom / 2); });
    els.imageStage.addEventListener("wheel", function(event) {
        if (state.candidateIndex < 0 || !els.image.naturalWidth) return;
        event.preventDefault();
        var step = event.shiftKey ? FINE_WHEEL_ZOOM_STEP : WHEEL_ZOOM_STEP;
        var factor = event.deltaY < 0 ? step : (1 / step);
        var nextZoom = Math.max(1, Math.min(MAX_ZOOM, state.zoom * factor));
        if (Math.abs(nextZoom - state.zoom) < 0.001) return;
        setZoom(nextZoom, event);
    }, {passive:false});
    [els.topN, els.agl, els.hfov, els.maxDistance].forEach(function(input) {
        input.addEventListener("change", function() { if (state.points.length) refreshAll(true); });
    });
    if (els.resetSettings) els.resetSettings.addEventListener("click", function() {
        els.topN.value = 12;
        els.agl.value = 80;
        els.hfov.value = 74;
        els.maxDistance.value = 0;
        if (state.points.length) refreshAll(true);
        showAlert("Recommended ranking settings restored.", "success");
    });
    updateCrsUi();
    window.addEventListener("resize", function() { if (els.image.complete) fitImage(); });
    window.addEventListener("beforeunload", function() { if (state.objectUrl) URL.revokeObjectURL(state.objectUrl); });
})();

