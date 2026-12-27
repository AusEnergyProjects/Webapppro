import type { GeoJSONSource, Map as SatelliteMap, MapMouseEvent, Marker } from "@maptiler/sdk";
import { EMPTY_MAP_MEASUREMENT, measurementEdgesCross, type TradeMapMeasureMode, type TradeMapMeasurement } from "./trade-map-measurement.ts";

const radians = Math.PI / 180;
const radius = 6371008.8;
const empty = { type: "FeatureCollection" as const, features: [] };

/** The SDK measures each side on a sphere. Integrate the same sphere's surface
 * along the closed outline for the estimated horizontal area in square metres. */
export function createSatelliteDrawing(api: typeof import("@maptiler/sdk"), map: SatelliteMap, mode: TradeMapMeasureMode,
  onChange: (value: TradeMapMeasurement) => void, pointClass: string) {
  const markers: Marker[] = [];
  const id = "tlink-measure";
  map.addSource(id, { type: "geojson", data: empty, maxzoom: 22, tolerance: 0 });
  const source = map.getSource<GeoJSONSource>(id);
  if (!source) throw new Error("Could not create the measurement layer.");
  map.addLayer({ id: id + "-fill", type: "fill", source: id, paint: { "fill-color": "#fbcf42", "fill-opacity": 0.22 } });
  map.addLayer({ id, type: "line", source: id, paint: { "line-color": "#fbcf42", "line-width": 3 } });

  const update = () => {
    const points = markers.map(marker => marker.getLngLat());
    const closed = mode === "area" && points.length >= 3;
    const crossed = closed && measurementEdgesCross(points);
    const path = closed ? [...points, points[0]] : points;
    const coordinates = path.map(point => [point.lng, point.lat]);
    source.setData(points.length < 2 ? empty : {
      type: "Feature", properties: {},
      geometry: closed && !crossed ? { type: "Polygon", coordinates: [coordinates] } : { type: "LineString", coordinates },
    });
    let lengthM = 0, integral = 0;
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      lengthM += a.distanceTo(b);
      integral += (b.lng - a.lng) * radians * (Math.sin(a.lat * radians) + Math.sin(b.lat * radians));
    }
    const areaM2 = closed && !crossed ? Math.abs(integral) * radius ** 2 / 2 : 0;
    onChange({ ...EMPTY_MAP_MEASUREMENT, points: points.length, lengthM, areaM2, crossed });
  };

  function addPoint(lngLat: MapMouseEvent["lngLat"]) {
    const last = markers.at(-1)?.getLngLat();
    if (last && last.lng === lngLat.lng && last.lat === lngLat.lat) return;
    const element = document.createElement("div");
    element.className = pointClass;
    const marker = new api.Marker({ element, draggable: true, anchor: "center" }).setLngLat(lngLat).addTo(map);
    marker.on("drag", update);
    markers.push(marker);
    update();
  }
  function add({ lngLat, originalEvent }: MapMouseEvent) {
    if (!markers.some(marker => marker.getElement() === originalEvent.target)) addPoint(lngLat);
  }
  map.on("click", add);
  update();
  return {
    addCentre() { addPoint(map.getCenter()); },
    undo() { markers.pop()?.remove(); update(); },
    dispose() {
      map.off("click", add);
      markers.forEach(marker => marker.remove());
      map.removeLayer(id);
      map.removeLayer(id + "-fill");
      map.removeSource(id);
    },
  };
}
