import { strict as assert } from "node:assert";
import test from "node:test";
import maplibre from "maplibre-gl";
import { satelliteQuery, satelliteCoordinates, satelliteChoices, satelliteRoad } from "../src/lib/satellite-address.ts";
import { createSatelliteDrawing } from "../src/lib/satellite-drawing.ts";
import { propertyZoom, satelliteReference, satelliteStyle, showBuildingGuides } from "../src/lib/satellite-detail.ts";

test("Measure normalises Australian roads without inventing a suburb or dropping units", () => {
  for (const query of ["1275 heidleberg kinglake rd", "1275 Heidelberg - Kinglake Rd.", "1275 Hiedelberg-Kinglake Road"]) {
    assert.equal(satelliteQuery(query), "1275 Heidelberg-Kinglake Road");
  }
  assert.equal(satelliteQuery("12/33-35 Main St, Perth WA"), "12/33-35 Main Street, Perth WA");
  assert.equal(satelliteQuery("101 St Kilda Rd, Melbourne VIC 3000"), "101 St Kilda Road, Melbourne VIC 3000");
  assert.equal(satelliteQuery("30 West End Rd."), "30 West End Road");
  assert.equal(satelliteQuery("Unit 7, 23 New Town Ave"), "Unit 7, 23 New Town Avenue");
  for (const invalid of ["", "Redacted 3000", "Withheld 3000", "PO Box 3", "name2@private.test", "https://test.com/1"]) {
    assert.equal(satelliteQuery(invalid), null);
  }
});

test("only Australian address choices matching the requested house number or explicit road choices are offered", async () => {
  const address = { properties: { country_code: "au" }, place_type: ["address"], center: [145, -37], place_name: "3 Test Road, Example", address: "3" };
  const road = { ...address, place_type: ["road"], place_name: "Test Road, Example", address: undefined };
  const choices = await satelliteChoices(async (input, options) => {
    assert.equal(input, "1/3 Test Road");
    assert.deepEqual(options, { apiKey: "key", country: ["au"], types: ["address", "road"], limit: 5, autocomplete: false, fuzzyMatch: true });
    return { features: [
      road, { ...address, address: "32", place_name: "32 Test Road, Example" },
      { ...address, center: [-37, 145] }, { ...address, center: [145, NaN] },
      { ...address, properties: { country_code: "NZ" }, place_name: "3 Test Road, Another" },
      { ...address, place_type: ["poi"], place_name: "3 Test Road, POI" },
      address, address,
    ] };
  }, "key", "1/3 Test Road");
  assert.deepEqual(choices, [
    { label: address.place_name, position: { lat: -37, lng: 145 }, roadOnly: false },
    { label: road.place_name, position: { lat: -37, lng: 145 }, roadOnly: true },
  ]);
});

test("a road-only retry removes the whole house and unit prefix and never selects a nearby house", async () => {
  const road = satelliteRoad(satelliteQuery("3/1275 heidleberg kinglake rd"));
  assert.equal(road, "Heidelberg-Kinglake Road");
  assert.equal(satelliteRoad(road), "");
  const choices = await satelliteChoices(async (query, options) => {
    assert.equal(query, road);
    assert.deepEqual(options.types, ["road"]);
    return { features: [
      { properties: { country_code: "au" }, place_type: ["address"], center: [145, -37], place_name: "23 Test Road" },
      { properties: { country_code: "au" }, place_type: ["road"], center: [145, -37], place_name: "Test Road" },
    ] };
  }, "test", road, true);
  assert.deepEqual(choices, [{ label: "Test Road", position: { lat: -37, lng: 145 }, roadOnly: true }]);
});

test("provider failure differs from no matches, local coordinates work in either case", async () => {
  assert.deepEqual(await satelliteChoices(async () => ({ features: [] }), "key", "12 Test Road"), []);
  await assert.rejects(satelliteChoices(async () => { throw new Error("denied"); }, "key", "12 Test Road"), /denied/);
  assert.deepEqual(satelliteCoordinates(" -37.1, 145.002 "), { lat: -37.1, lng: 145.002 });
  for (const invalid of ["-37, 145 this is not a coordinate", "145, -37", "51.1, 0.1", "-37.5, 172.0", "1 Test Street"]) {
    assert.equal(satelliteCoordinates(invalid), null);
  }
});

function drawing(t, mode) {
  const markers = new Set();
  const layers = new Set();
  const originalDocument = globalThis.document;
  globalThis.document = { createElement: () => ({}) };
  t.after(() => { if (originalDocument) globalThis.document = originalDocument; else delete globalThis.document; });
  let click, data, measurement, source;
  class Marker {
    constructor({ element, draggable }) { this.element = element; assert.ok(draggable); }
    getElement() { return this.element; }
    setLngLat(position) { this.position = position; return this; }
    getLngLat() { return this.position; }
    addTo() { markers.add(this); return this; }
    on(name, callback) { assert.equal(name, "drag"); this.drag = callback; }
    remove() { markers.delete(this); }
  }
  const map = {
    getCenter: () => new maplibre.LngLat(145, -37),
    addSource(id) { source = id; }, removeSource(id) { assert.equal(id, source); source = null; },
    getSource() { return { setData(value) { data = value; } }; },
    addLayer({ id }) { layers.add(id); }, removeLayer(id) { layers.delete(id); },
    on(name, callback) { assert.equal(name, "click"); click = callback; },
    off(name, callback) { assert.equal(name, "click"); assert.equal(callback, click); click = null; },
  };
  const tool = createSatelliteDrawing({ Marker }, map, mode, value => { measurement = value; }, "point");
  return {
    add(lng, lat, target = null) { click({ lngLat: new maplibre.LngLat(lng, lat), originalEvent: { target } }); },
    get markers() { return Array.from(markers); },
    get result() { return measurement; },
    centre: tool.addCentre,
    get shape() { return data.geometry; },
    undo: tool.undo,
    dispose() { tool.dispose(); assert.equal(markers.size + layers.size, 0); assert.equal(click, null); assert.equal(source, null); },
  };
}

test("MapTiler area closes the outline and updates after drag, crossing and undo", t => {
  const map = drawing(t, "area");
  map.add(145, -37);
  map.add(145.0001, -37);
  map.add(145.0001, -37.0001);
  map.add(145, -37.0001);
  assert.equal(map.shape.type, "Polygon");
  assert.equal(map.shape.coordinates[0].length, 5);
  assert.ok(Math.abs(map.result.areaM2 - 98.75) < 0.1);
  assert.ok(Math.abs(map.result.lengthM - 40) < 0.1);
  const last = map.markers[3];
  last.setLngLat(new maplibre.LngLat(145.00005, -36.9999)).drag();
  assert.equal(map.result.crossed, true);
  assert.equal(map.result.areaM2, 0);
  assert.equal(map.shape.type, "LineString");
  map.undo();
  assert.equal(map.result.crossed, false);
  assert.ok(Math.abs(map.result.areaM2 - 49.38) < 0.1);
  map.dispose();
});

test("MapTiler distance remains open and ignores repeated points and marker taps", t => {
  const map = drawing(t, "distance");
  map.centre();
  map.centre();
  map.add(145, -37.0001);
  map.add(145, -37.0001);
  map.add(145, -37, map.markers[0].getElement());
  map.add(145.0001, -37.0001);
  assert.equal(map.result.points, 3);
  assert.equal(map.shape.type, "LineString");
  assert.equal(map.result.areaM2, 0);
  assert.ok(Math.abs(map.result.lengthM - 20) < 0.1);
  map.undo();
  map.undo();
  assert.equal(map.shape, undefined);
  assert.equal(map.result.lengthM, 0);
  map.dispose();
});

test("the first view respects local Google image coverage and a smaller phone screen", () => {
  assert.equal(propertyZoom(390, 21, false), 19);
  assert.equal(propertyZoom(1400, 21, false), 20);
  assert.equal(propertyZoom(1400, 17, false), 17);
  assert.equal(propertyZoom(390, null, true), 16);
  assert.equal(propertyZoom(1400, 14, true), 14);
  assert.equal(propertyZoom(800, null, false), 20);
});

test("backup imagery uses native 256px tiles and optional outlines below the drawing", () => {
  assert.equal(satelliteStyle().sources.satellite.tileSize, 256);
  const calls = [];
  let source, layer;
  const map = {
    getSource: () => source, getLayer: () => layer,
    addSource(id, spec) { assert.equal(spec.type, "vector"); source = id; calls.push(id); },
    addLayer(spec, before) { layer = spec; assert.equal(before, "tlink-measure-fill"); },
    setLayoutProperty(id, key, value) { assert.equal(id, source); assert.equal(key, "visibility"); calls.push(value); },
  };
  showBuildingGuides(map, false);
  assert.deepEqual(calls, []);
  showBuildingGuides(map, true);
  assert.equal(layer["source-layer"], "building");
  showBuildingGuides(map, false);
  showBuildingGuides(map, true);
  assert.deepEqual(calls, ["building-guides", "none", "visible"]);
});

test("backup reference opens only the current Australian satellite view at property scale", () => {
  for (const values of [[-37, 145, 4], [50, 145, 19], [-37, NaN, 19], [-37, 145, Infinity]]) {
    assert.equal(satelliteReference(...values), "");
  }
  const url = new URL(satelliteReference(-37.12, 145.22, 21));
  assert.equal(url.origin, "https://www.google.com");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    api: "1", map_action: "map", center: "-37.120000,145.220000", zoom: "21", basemap: "satellite",
  });
});
