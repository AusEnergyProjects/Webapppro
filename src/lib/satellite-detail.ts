import type { Map as SatelliteMap, StyleSpecification } from "@maptiler/sdk";

// MapLibre zoom 17 covers the same area as Google Maps zoom 18. Start with
// enough of the block visible to identify the right roof, even on a phone.
export function propertyZoom(width: number, maximum: number | null, approximate: boolean) {
  if (approximate) return Math.min(maximum ?? 16, 16);
  const target = width < 600 ? 19 : 20;
  return Math.min(maximum ?? target, target);
}

export function satelliteStyle(): StyleSpecification {
  return {
    version: 8,
    sources: {
      satellite: {
        type: "raster", url: "https://api.maptiler.com/tiles/satellite-v2/tiles.json",
        tileSize: 256,
      },
    },
    layers: [{
      id: "imagery", type: "raster", source: "satellite",
      paint: { "raster-fade-duration": 0, "raster-contrast": 0.1 },
    }],
  };
}

export const outlineSource = "building-guides";

// Building footprints are an optional visual reference. They can differ
// from the roof and never enter the drawing, area or distance calculation.
export function showBuildingGuides(map: SatelliteMap, visible: boolean) {
  if (!map.getSource(outlineSource) && visible) {
    map.addSource(outlineSource, { type: "vector", url: "https://api.maptiler.com/tiles/v4/tiles.json" });
    map.addLayer({
      id: outlineSource, type: "line", source: outlineSource, "source-layer": "building", minzoom: 16,
      paint: { "line-color": "#94f7ff", "line-width": 1.6, "line-opacity": 0.92, "line-dasharray": [4, 2] },
    }, "tlink-measure-fill");
  } else if (map.getLayer(outlineSource)) {
    map.setLayoutProperty(outlineSource, "visibility", visible ? "visible" : "none");
  }
}

export function satelliteReference(lat: number, lng: number, zoom: number) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(zoom)
    || lat < -55 || lat > -9 || lng < 96 || lng > 169 || zoom < 15) return "";
  const params = new URLSearchParams({
    api: "1", map_action: "map", center: [lat.toFixed(6), lng.toFixed(6)].join(","),
    zoom: String(Math.min(21, Math.round(zoom) + 1)), basemap: "satellite",
  });
  return "https://www.google.com/maps/@?" + params;
}
