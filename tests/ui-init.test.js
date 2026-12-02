const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function fakeElement(id) {
    return {
        id,
        style: {},
        dataset: {},
        classList: {add() {}, remove() {}, toggle() {}},
        listeners: {},
        children: [],
        disabled: false,
        value: "",
        naturalWidth: 0,
        naturalHeight: 0,
        addEventListener(name, handler) { this.listeners[name] = handler; },
        appendChild(child) { this.children.push(child); child.parentNode = this; return child; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        setAttribute() {},
        removeAttribute() {},
        getBoundingClientRect() { return {left: 0, top: 0, width: 100, height: 100}; }
    };
}

test("stale WebODM template still initializes click marking and wheel zoom", () => {
    const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
    const ids = [...source.matchAll(/byId\("([^"]+)"\)/g)].map(match => match[1]);
    const elements = Object.fromEntries(ids.map(id => [id, fakeElement(id)]));
    elements["gcpia-app"] = fakeElement("gcpia-app");
    elements["gcpia-estimate-marker"] = null;
    elements["gcpia-search-window"] = null;
    elements["gcpia-epipolar-overlay"] = null;
    elements["gcpia-epipolar-line"] = null;
    const progressBar = fakeElement("progress-bar");
    const root = elements["gcpia-app"];
    root.querySelector = selector => selector === "#gcpia-progress .progress-bar" ? progressBar : null;

    const document = {
        getElementById(id) { return elements[id] || null; },
        createElement(tag) { return fakeElement(tag); },
        body: fakeElement("body")
    };
    const window = {
        GcpImageAssistantCore: {},
        addEventListener() {},
        setTimeout() {},
        URL: {revokeObjectURL() {}, createObjectURL() { return "blob:test"; }}
    };

    vm.runInNewContext(source, {window, document, URL: window.URL, Blob: function() {}, console, Math, Number});

    assert.equal(typeof elements["gcpia-image"].listeners.click, "function");
    assert.equal(typeof elements["gcpia-image-stage"].listeners.wheel, "function");
    assert.equal(elements["gcpia-image-wrap"].children.length, 3);
    assert.ok(elements["gcpia-image-wrap"].children.some(child => child.id === "gcpia-estimate-marker"));
    assert.ok(elements["gcpia-image-wrap"].children.some(child => child.id === "gcpia-search-window"));
    assert.ok(elements["gcpia-image-wrap"].children.some(child => child.id === "gcpia-epipolar-overlay"));
    assert.match(source, /var MAX_ZOOM = 128;/);
    assert.match(source, /var WHEEL_ZOOM_STEP = 1\.25;/);
    assert.match(source, /var FINE_WHEEL_ZOOM_STEP = 1\.06;/);
    assert.match(source, /function renderMinimap\(\)/);
    assert.equal(typeof elements["gcpia-minimap"].listeners.click, "function");
    assert.equal(typeof elements["gcpia-all-gcp"].listeners.click, "function");
    assert.equal(typeof elements["gcpia-all-chk"].listeners.click, "function");
    assert.match(source, /pendingAutoCenter/);
    assert.match(source, /fitAndAssistImage/);
    assert.match(source, /Core\.assistPrediction/);
});
