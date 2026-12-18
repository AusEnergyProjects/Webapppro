"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { bestImageryZoom, geocodeTradeMapAddress, loadGoogleMaps, onGoogleMapsAuthFailure } from "@/lib/google-maps-client";
import { createTradeMapMeasurement, EMPTY_MAP_MEASUREMENT, formatMapDistance, type TradeMapMeasureMode } from "@/lib/trade-map-measurement";
import { prepareTradeMapAddress } from "@/lib/trade-record-map";
import styles from "./TradeSatelliteMeasure.module.css";

type Runtime = { api: typeof google.maps; map: google.maps.Map; signal: AbortSignal };
const reopen = "Open the satellite map again from the TLink app.";

async function openMap(launch: string, signal: AbortSignal) {
  if (!launch) throw new Error(reopen);
  const response = await fetch("/api/trade-map/measure", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ launch }),
    credentials: "omit", cache: "no-store", signal,
  });
  if (!response.ok) throw new Error(reopen);
  const config: unknown = await response.json();
  if (!config || typeof config !== "object" || !("apiKey" in config) || typeof config.apiKey !== "string"
    || !("mapId" in config) || typeof config.mapId !== "string" || !("address" in config) || typeof config.address !== "string") {
    throw new Error(reopen);
  }
  return { api: await loadGoogleMaps(config.apiKey), mapId: config.mapId, address: config.address };
}

export function TradeSatelliteMeasure() {
  const canvas = useRef<HTMLDivElement>(null);
  const [launch] = useState(() => typeof window === "undefined" ? "" : window.location.hash.slice(1));
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [failed, setFailed] = useState("");
  const [address, setAddress] = useState("");
  const [searching, setSearching] = useState(false);
  const [message, setMessage] = useState("");
  const [mode, setMode] = useState<TradeMapMeasureMode>("area");
  const [measurement, setMeasurement] = useState(EMPTY_MAP_MEASUREMENT);
  const drawing = useRef<ReturnType<typeof createTradeMapMeasurement> | null>(null);
  const [reset, setReset] = useState(0);
  const [copyStatus, setCopyStatus] = useState("");

  useEffect(() => {
    history.replaceState(history.state, "", location.pathname);
    const element = canvas.current;
    if (!element) return;
    const controller = new AbortController();
    let current: Runtime | undefined;
    const unauthorised = onGoogleMapsAuthFailure(() => {
      controller.abort();
      setRuntime(null);
      setSearching(false);
      setMeasurement(EMPTY_MAP_MEASUREMENT);
      setFailed("Satellite imagery is unavailable. Open the map again later.");
    });
    void openMap(launch, controller.signal).then(({ api, mapId, address: site }) => {
      if (controller.signal.aborted) return;
      // This map owns the full view. Normal dashboard maps keep cooperative scrolling.
      const map = new api.Map(element, {
        center: { lat: -25.5, lng: 134 }, zoom: 4, mapId, mapTypeId: "satellite",
        tilt: 0, heading: 0, tiltInteractionEnabled: false, headingInteractionEnabled: false,
        disableDefaultUI: true, scaleControl: true, zoomControl: true, clickableIcons: false,
        gestureHandling: "greedy",
      });
      current = { api, map, signal: controller.signal };
      setAddress(site);
      setRuntime(current);
    }).catch(error => {
      if (!controller.signal.aborted) setFailed(error instanceof Error && error.message === reopen
        ? reopen : "Could not load the satellite map. Check your connection and reopen it in TLink.");
    });
    return () => {
      controller.abort();
      unauthorised();
      if (current) current.api.event.clearInstanceListeners(current.map);
      element.replaceChildren();
    };
  }, [launch]);

  useEffect(() => {
    if (!runtime || searching) return;
    const tool = createTradeMapMeasurement(runtime.api, runtime.map, mode, value => {
      setMeasurement(value);
      setCopyStatus("");
    });
    drawing.current = tool;
    return () => { tool.dispose(); drawing.current = null; };
  }, [runtime, mode, reset, searching]);

  function clear(nextMode = mode) {
    if (measurement.points >= 2 && !window.confirm("Clear this measurement?")) return false;
    setMeasurement(EMPTY_MAP_MEASUREMENT);
    setCopyStatus("");
    setMode(nextMode);
    setReset(value => value + 1);
    return true;
  }

  async function find(event: FormEvent) {
    event.preventDefault();
    if (!runtime || searching) return;
    const query = prepareTradeMapAddress(address);
    if (!query) { setMessage("Enter a street number, street name and suburb."); return; }
    if (!clear()) return;
    setSearching(true);
    setMessage("");
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    const result = await geocodeTradeMapAddress(new runtime.api.Geocoder(), query);
    if (runtime.signal.aborted) return;
    if (result.status === "located") {
      const zoom = await bestImageryZoom(runtime.api, result.position);
      if (runtime.signal.aborted) return;
      runtime.map.setCenter(result.position);
      runtime.map.setZoom(zoom ?? 20);
      setMessage(result.approximate ? "Approximate location. Check the building before measuring." : "");
    } else {
      setMessage(result.status === "error" ? "Address search unavailable. Try again." : "Address not found. Check the suburb and postcode.");
    }
    setSearching(false);
  }

  const area = mode === "area";
  const result = measurement.crossed ? "" : area
    ? (measurement.areaM2 > 0 ? `${measurement.areaM2.toFixed(1)} m²` : "")
    : (measurement.lengthM > 0 ? formatMapDistance(measurement.lengthM) : "");
  const summary = result && area ? `${result} · ${formatMapDistance(measurement.lengthM)} perimeter` : result;
  async function copy() {
    try {
      await navigator.clipboard.writeText(`${area ? "Estimated flat area" : "Estimated distance"} ${summary}`);
      setCopyStatus("Copied. Paste into your job or quote.");
    } catch {
      setCopyStatus("Press and hold the result to copy it.");
    }
  }

  return <main className={styles.screen} aria-label="Satellite measure">
    <form className={styles.search} onSubmit={find}>
      <input aria-label="Property address" autoComplete="off" placeholder="Street address and suburb" value={address}
        maxLength={500} disabled={!runtime || searching} onChange={event => setAddress(event.target.value)} />
      <button type="submit" disabled={!runtime || searching}>{searching ? "Finding..." : "Find"}</button>
    </form>
    {message && <p role="status" className={styles.warning}>{message}</p>}
    <div className={styles.map}>
      <div className={styles.canvas} ref={canvas} aria-label="Satellite map" />
      {!runtime && <p role="status" className={styles.loading}>{failed || "Opening satellite map..."}</p>}
    </div>
    <section className={styles.panel} aria-label="Measurement">
      <div className={styles.modes} role="group" aria-label="Measure">
        <button type="button" disabled={!runtime || searching} aria-pressed={area} onClick={() => !area && clear("area")}>Area m²</button>
        <button type="button" disabled={!runtime || searching} aria-pressed={!area} onClick={() => area && clear("distance")}>Distance m</button>
      </div>
      <output aria-live="polite" className={styles.result}>
        {measurement.crossed ? "Edges cross. Undo or move a corner." : summary ||
          (area ? "Tap at least 3 corners" : "Tap the start and end points")}
      </output>
      <p role="status">{copyStatus || (measurement.points ? "Drag points to adjust. Check estimates on site." : "Pinch to zoom. Drag the map to move.")}</p>
      <div className={styles.actions}>
        <button type="button" disabled={!measurement.points} onClick={() => drawing.current?.undo()}>Undo</button>
        <button type="button" disabled={!measurement.points} onClick={() => clear()}>Clear</button>
        <button type="button" disabled={!summary} onClick={() => void copy()}>Copy result</button>
      </div>
    </section>
  </main>;
}
