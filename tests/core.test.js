const test = require("node:test");
const assert = require("node:assert/strict");
const Core = require("../public/assistant-core.js");

test("parses latitude/longitude CSV with a header", () => {
    const parsed = Core.parseGcpText(
        "name,longitude,latitude,z\nGCP01,100.501,13.751,12.4\nGCP02,100.502,13.752,13.1",
        "EPSG:32647"
    );
    assert.equal(parsed.srs, "EPSG:4326");
    assert.equal(parsed.points.length, 2);
    assert.equal(parsed.points[0].name, "GCP01");
    assert.equal(parsed.points[0].lon, 100.501);
    assert.equal(parsed.points[0].lat, 13.751);
});

test("groups existing ODM observations by GCP name", () => {
    const parsed = Core.parseGcpText([
        "EPSG:4326",
        "100.5 13.7 10 120.5 220.25 DJI_0001.JPG GCP01",
        "100.5 13.7 10 140 260 DJI_0002.JPG GCP01"
    ].join("\n"), "EPSG:4326");
    assert.equal(parsed.points.length, 1);
    assert.equal(Object.keys(parsed.points[0].observations).length, 2);
    assert.equal(parsed.points[0].observations["DJI_0001.JPG"].px, 120.5);
});

test("ranks an image whose estimated footprint contains the GCP first", () => {
    const point = {lat: 13.75, lon: 100.5, z: 5};
    const images = [
        {name:"far.jpg", width:4000, height:3000, gps:{lat:13.752, lon:100.502, alt:85}, relativeAltitude:80, yaw:0, pitch:-90, hfov:70},
        {name:"near.jpg", width:4000, height:3000, gps:{lat:13.7501, lon:100.5, alt:85}, relativeAltitude:80, yaw:0, pitch:-90, hfov:70}
    ];
    const ranked = Core.rankImages(point, images, {topN:10, agl:80, hfov:74, maxDistance:0});
    assert.equal(ranked.length, 2);
    assert.equal(ranked[0].image.name, "near.jpg");
    assert.equal(ranked[0].inside, true);
    assert.ok(ranked[0].predictedX >= 0 && ranked[0].predictedX <= 1);
    assert.ok(ranked[0].predictedY >= 0 && ranked[0].predictedY <= 1);
});

test("predicts the image center when camera and GCP coordinates coincide", () => {
    const point = {lat:13.75, lon:100.5, z:0};
    const image = {name:"center.jpg", width:4000, height:3000, gps:{lat:13.75, lon:100.5}, relativeAltitude:80, yaw:0, pitch:-90, hfov:74};
    const candidate = Core.rankImages(point, [image], {topN:1, agl:80, hfov:74})[0];
    assert.ok(Math.abs(candidate.predictedX - 0.5) < 1e-10);
    assert.ok(Math.abs(candidate.predictedY - 0.5) < 1e-10);
});

function syntheticImage(name, point, east, north) {
    const metresPerDegree = 6371008.8 * Math.PI / 180;
    return {
        name,
        width:1000,
        height:1000,
        gps:{
            lat:point.lat + north / metresPerDegree,
            lon:point.lon + east / (metresPerDegree * Math.cos(point.lat * Math.PI / 180))
        },
        relativeAltitude:100,
        yaw:0,
        pitch:-90,
        roll:0,
        hfov:90,
        vfov:90
    };
}

test("uses the first marked image to create an epipolar guide in the next image", () => {
    const point = {lat:13.75, lon:100.5, z:0, observations:{}};
    const source = syntheticImage("source.jpg", point, -12, 0);
    const target = syntheticImage("target.jpg", point, 0, 15);
    const settings = {topN:10, agl:100, hfov:90};
    const sourceCamera = Core.gpsCameraModel(point, source, settings);
    const sourcePixel = Core.projectGpsPoint(sourceCamera, [0,0,0]);
    point.observations[source.name] = {px:sourcePixel.px, py:sourcePixel.py};
    const targetCandidate = Core.rankImages(point, [source, target], settings).find(candidate => candidate.image.name === target.name);
    const prediction = Core.assistPrediction(point, [source, target], targetCandidate, settings);
    assert.equal(prediction.mode, "epipolar");
    assert.equal(prediction.observationCount, 1);
    assert.ok(Math.abs(prediction.line.a * prediction.x + prediction.line.b * prediction.y + prediction.line.c) < 1e-9);
});

test("triangulates two GPS/orientation rays and reprojects into a third image", () => {
    const point = {lat:13.75, lon:100.5, z:0, observations:{}};
    const one = syntheticImage("one.jpg", point, -15, 0);
    const two = syntheticImage("two.jpg", point, 15, 0);
    const three = syntheticImage("three.jpg", point, 0, 20);
    const images = [one, two, three];
    const settings = {topN:10, agl:100, hfov:90};
    [one, two].forEach(image => {
        const camera = Core.gpsCameraModel(point, image, settings);
        const pixel = Core.projectGpsPoint(camera, [0,0,0]);
        point.observations[image.name] = {px:pixel.px, py:pixel.py};
    });
    const triangulated = Core.triangulateGpsObservations(point, images, settings);
    assert.ok(triangulated);
    assert.equal(triangulated.observationCount, 2);
    assert.ok(Math.hypot(...triangulated.position) < 0.02);

    const candidate = Core.rankImages(point, images, settings).find(item => item.image.name === three.name);
    const expected = Core.projectGpsPoint(Core.gpsCameraModel(point, three, settings), [0,0,0]);
    const prediction = Core.assistPrediction(point, images, candidate, settings);
    assert.equal(prediction.mode, "triangulated");
    assert.equal(prediction.observationCount, 2);
    assert.ok(Math.abs(prediction.x - expected.x) < 1e-5);
    assert.ok(Math.abs(prediction.y - expected.y) < 1e-5);
});

test("refines the third image prediction from two marked images", () => {
    const point = {lat:13.75, lon:100.5, z:0, observations:{}};
    const images = [
        {name:"one.jpg", width:1000, height:800, gps:{lat:13.75, lon:100.5}, relativeAltitude:80, yaw:0, pitch:-90, hfov:74},
        {name:"two.jpg", width:1000, height:800, gps:{lat:13.75005, lon:100.5}, relativeAltitude:80, yaw:0, pitch:-90, hfov:74},
        {name:"three.jpg", width:1000, height:800, gps:{lat:13.74995, lon:100.5}, relativeAltitude:80, yaw:0, pitch:-90, hfov:74}
    ];
    const ranked = Core.rankImages(point, images, {topN:3, agl:80, hfov:74});
    ranked.slice(0, 2).forEach(candidate => {
        point.observations[candidate.image.name] = {
            px:(candidate.predictedX + 0.08) * candidate.image.width,
            py:(candidate.predictedY - 0.04) * candidate.image.height
        };
    });
    const refined = Core.refinePrediction(point, ranked, ranked[2]);
    assert.equal(refined.assisted, true);
    assert.equal(refined.observationCount, 2);
    assert.ok(Math.abs(refined.x - (ranked[2].predictedX + 0.08)) < 1e-9);
    assert.ok(Math.abs(refined.y - (ranked[2].predictedY - 0.04)) < 1e-9);
});

test("triangulates two aligned observations and projects into a third image", () => {
    const cameras = {
        cam: {projection_type:"perspective", width:1000, height:1000, focal:1, k1:0, k2:0}
    };
    const shots = {
        type:"FeatureCollection",
        features:[
            {properties:{filename:"one.jpg", camera:"cam", translation:[-1,0,0], rotation:[0,0,0]}},
            {properties:{filename:"two.jpg", camera:"cam", translation:[1,0,0], rotation:[0,0,0]}},
            {properties:{filename:"three.jpg", camera:"cam", translation:[0,1,0], rotation:[0,0,0]}}
        ]
    };
    const bundle = Core.parseAlignedBundle(shots, cameras);
    const point = {observations:{
        "one.jpg":{px:600, py:500},
        "two.jpg":{px:400, py:500}
    }};
    const prediction = Core.alignedPrediction(point, bundle, "three.jpg");
    assert.equal(bundle.shotCount, 3);
    assert.equal(prediction.mode, "aligned");
    assert.equal(prediction.observationCount, 2);
    assert.ok(Math.abs(prediction.x - 0.5) < 1e-9);
    assert.ok(Math.abs(prediction.y - 0.4) < 1e-9);
});

test("honors max-distance filtering", () => {
    const point = {lat: 0, lon: 0, z: 0};
    const images = [{name:"image.jpg", width:1000, height:750, gps:{lat:0.01, lon:0, alt:80}}];
    assert.equal(Core.rankImages(point, images, {topN:12, maxDistance:100, agl:80, hfov:74}).length, 0);
});

test("does not treat missing WGS84 coordinates as zero", () => {
    const point = {lat:null, lon:null, z:0};
    const images = [{name:"image.jpg", width:1000, height:750, gps:{lat:18.29, lon:99.71, alt:80}}];
    assert.deepEqual(Core.rankImages(point, images, {topN:12, agl:80, hfov:74}), []);
});

test("uses fallback AGL when the GCP input did not provide Z", () => {
    const parsed = Core.parseGcpText("name,longitude,latitude\nGCP01,100.5,13.75", "EPSG:4326");
    const image = {name:"image.jpg", width:4000, height:3000, gps:{lat:13.75, lon:100.5, alt:500}};
    const ranked = Core.rankImages(parsed.points[0], [image], {topN:1, agl:80, hfov:74});
    assert.equal(parsed.points[0].hasZ, false);
    assert.equal(ranked[0].agl, 80);
});

test("exports ODM-compatible gcp_list text", () => {
    const text = Core.exportGcpList("EPSG:4326", [{
        name:"GCP 01", x:100.5, y:13.7, z:10,
        observations:{"DJI_0001.JPG":{px:123.4567, py:234.5678}}
    }]);
    assert.equal(text, "EPSG:4326\n100.5 13.7 10 123.457 234.568 DJI_0001.JPG GCP_01\n");
});

test("exports checkpoint names with the ODM CHK prefix", () => {
    const text = Core.exportGcpList("EPSG:32647", [{
        name:"CP01", isCheckpoint:true, x:657000, y:1574800, z:12,
        observations:{"DJI_0001.JPG":{px:100, py:200}}
    }]);
    assert.equal(text, "EPSG:32647\n657000 1574800 12 100 200 DJI_0001.JPG CHK-CP01\n");
});

test("removes a stale CHK prefix when a point is changed back to GCP", () => {
    const text = Core.exportGcpList("EPSG:4326", [{
        name:"CHK-CP01", isCheckpoint:false, x:100.5, y:13.7, z:10,
        observations:{"DJI_0001.JPG":{px:100, py:200}}
    }]);
    assert.match(text, /DJI_0001\.JPG CP01\n$/);
});

test("rejects filenames with spaces during export", () => {
    assert.throws(() => Core.exportGcpList("EPSG:4326", [{
        name:"GCP01", x:1, y:2, z:3,
        observations:{"image one.jpg":{px:10, py:20}}
    }]), /cannot contain spaces/);
});

test("reads common DJI XMP orientation fields", () => {
    const source = '<rdf:Description drone-dji:RelativeAltitude="80.5" drone-dji:GimbalYawDegree="91.2" drone-dji:GimbalPitchDegree="-89.8" />';
    const buffer = new TextEncoder().encode(source).buffer;
    const metadata = Core.parseXmp(buffer);
    assert.equal(metadata.relativeAltitude, 80.5);
    assert.equal(metadata.yaw, 91.2);
    assert.equal(metadata.pitch, -89.8);
});

test("reads JPEG SOF dimensions", () => {
    const bytes = Uint8Array.from([
        0xFF,0xD8,
        0xFF,0xC0,0x00,0x11,0x08,
        0x0B,0xB8,
        0x0F,0xA0,
        0x03,0x01,0x11,0x00,0x02,0x11,0x00,0x03,0x11,0x00,
        0xFF,0xD9
    ]);
    assert.deepEqual(Core.parseJpegDimensions(bytes.buffer), {height:3000, width:4000});
});

test("converts WGS84 UTM zone 47N to latitude and longitude locally", () => {
    const result = Core.transformToWgs84Locally("EPSG:32647", 657063.1794, 1574814.099);
    assert.ok(result);
    assert.ok(Math.abs(result[0] - 100.4558010384) < 1e-7);
    assert.ok(Math.abs(result[1] - 14.2404864210) < 1e-7);
});

test("converts an ODM UTM proj string locally", () => {
    const result = Core.transformToWgs84Locally("+proj=utm +zone=47 +datum=WGS84 +units=m +no_defs", 657063.1794, 1574814.099);
    assert.ok(Math.abs(result[0] - 100.4558010384) < 1e-7);
    assert.ok(Math.abs(result[1] - 14.2404864210) < 1e-7);
});

