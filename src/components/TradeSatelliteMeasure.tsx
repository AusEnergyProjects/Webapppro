"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Map as SatelliteMap } from "@maptiler/sdk";
import "@maptiler/sdk/dist/maptiler-sdk.css";
import { bestImageryZoom, geocodeTradeMapAddress, loadGoogleMaps, onGoogleMapsAuthFailure } from "@/lib/google-maps-client";
import { createTradeMapMeasurement, EMPTY_MAP_MEASUREMENT, formatMapDistance, type TradeMapMeasureMode } from "@/lib/trade-map-measurement";
import { createTLinkMapAttribution, tlinkMapFailure } from "@/lib/tlink-map-client";
import { createSatelliteDrawing } from "@/lib/satellite-drawing";
import { outlineSource, propertyZoom, satelliteReference, satelliteStyle, showBuildingGuides } from "@/lib/satellite-detail";
import { satelliteChoices, satelliteCoordinates, satelliteQuery, satelliteRoad, type SatelliteChoice } from "@/lib/satellite-address";
import mapStyles from "./TradeRecordMap.module.css";
import styles from "./TradeSatelliteMeasure.module.css";

type Runtime =
  | { provider: "google"; api: typeof google.maps; map: google.maps.Map; signal: AbortSignal }
  | { provider: "maptiler"; api: typeof import("@maptiler/sdk"); apiKey: string; map: SatelliteMap; signal: AbortSignal };
const reopen = "Open the satellite map again from the TLink app.";
const mapError = "Could not load satellite imagery. Check your connection and reopen the map.";
const manual = "Drag and zoom to the building or paste latitude, longitude.";

type MeasureProps = { desktopLaunch?: string; position?: google.maps.LatLngLiteral; onClose?: () => void };
async function openMap(launch: string, signal: AbortSignal, backup: boolean) {
  if (!launch) throw new Error(reopen);
  const response = await fetch(backup ? "/api/trade-map/measure" : "/api/trade-map/measure?provider=design", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ launch }),
    credentials: "omit", cache: "no-store", signal,
  });
  if (!response.ok) throw new Error(response.status === 403 ? reopen : mapError);
  const config: unknown = await response.json();
  if (!config || typeof config !== "object" || !("ok" in config) || !config.ok
    || !("apiKey" in config) || typeof config.apiKey !== "string" || !config.apiKey.trim()
    || !("address" in config) || typeof config.address !== "string") {
    throw new Error(reopen);
  }
  if ("provider" in config && config.provider === "maptiler") {
    return { provider: "maptiler" as const, apiKey: config.apiKey, address: config.address };
  }
  if (backup) throw new Error(mapError);
  if (!("mapId" in config) || typeof config.mapId !== "string" || !config.mapId.trim()) throw new Error(reopen);
  return { provider: "google" as const, apiKey: config.apiKey, mapId: config.mapId, address: config.address };
}

export function TradeSatelliteMeasure({ desktopLaunch, position, onClose }: MeasureProps = {}) {
  const canvas = useRef<HTMLDivElement>(null);
  const initial = useRef(position);
  const [launch] = useState(() => desktopLaunch ?? (typeof window === "undefined" ? "" : window.location.hash.slice(1)));
  const [backup, setBackup] = useState(false);
  const [reference, setReference] = useState("");
  const [guides, setGuides] = useState(false);
  const [guideError, setGuideError] = useState(false);
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [failed, setFailed] = useState("");
  const [address, setAddress] = useState("");
  const [searching, setSearching] = useState(false);
  const [message, setMessage] = useState("");
  const [choices, setChoices] = useState<SatelliteChoice[]>([]);
  const [road, setRoad] = useState("");
  const [mode, setMode] = useState<TradeMapMeasureMode>("area");
  const [measurement, setMeasurement] = useState(EMPTY_MAP_MEASUREMENT);
  const drawing = useRef<ReturnType<typeof createSatelliteDrawing> | null>(null);
  const [reset, setReset] = useState(0);
  const [copyStatus, setCopyStatus] = useState("");

  useEffect(() => {
    if (!desktopLaunch) history.replaceState(history.state, "", location.pathname);
    const element = canvas.current;
    if (!element) return;
    const controller = new AbortController();
    const { signal } = controller;
    let removeMap: (() => void) | undefined;
    let observer: ResizeObserver | undefined;
    let unauthorised: (() => void) | undefined;
    let googleAttempt = false;
    const timeout = window.setTimeout(() => fail(mapError), 15_000);
    function fail(reason: string) {
      if (signal.aborted) return;
      clearTimeout(timeout);
      controller.abort();
      setRuntime(null);
      setSearching(false);
      setChoices([]);
      setMessage("");
      setMeasurement(EMPTY_MAP_MEASUREMENT);
      if (googleAttempt && !backup) setBackup(true);
      else setFailed(reason);
    }
    void openMap(launch, signal, backup).then(async config => {
      if (signal.aborted) return;
      setAddress(config.address);
      if (config.provider === "maptiler") {
        const api = await import("@maptiler/sdk");
        if (signal.aborted) return;
        const map = new api.Map({
          apiKey: config.apiKey, container: element, style: satelliteStyle(),
          center: initial.current ? [initial.current.lng, initial.current.lat] : [134, -25.5],
          zoom: initial.current ? propertyZoom(element.clientWidth, null, false) - 1 : 4,
          navigationControl: false, fullscreenControl: false, terrainControl: false, geolocateControl: false,
          projectionControl: false, scaleControl: true, forceNoAttributionControl: true, renderWorldCopies: false,
          cooperativeGestures: false, doubleClickZoom: false, maxPitch: 0, dragRotate: false, touchPitch: false,
        });
        removeMap = () => map.remove();
        map.addControl(new api.NavigationControl({ showCompass: false }), "bottom-right");
        map.addControl(createTLinkMapAttribution(document, mapStyles.mapAttribution), "bottom-left");
        const updateReference = () => {
          const centre = map.getCenter();
          setReference(satelliteReference(centre.lat, centre.lng, map.getZoom()));
        };
        map.on("moveend", updateReference);
        map.on("error", event => {
          if ("sourceId" in event && event.sourceId === outlineSource) {
            setGuideError(true);
            return;
          }
          const reason = tlinkMapFailure(event.error);
          if (reason === "auth") fail("MapTiler denied access to satellite imagery. Contact TLink support.");
          if (reason === "limit") fail("The satellite map has reached its usage limit. Contact TLink support.");
        });
        map.on("load", () => {
          clearTimeout(timeout);
          updateReference();
          if (!signal.aborted) setRuntime({ provider: "maptiler", api, apiKey: config.apiKey, map, signal });
        });
        observer = new ResizeObserver(() => map.resize());
        observer.observe(element);
        return;
      }
      googleAttempt = true;
      unauthorised = onGoogleMapsAuthFailure(() => fail("Google denied access to satellite imagery. Contact TLink support."));
      const api = await loadGoogleMaps(config.apiKey);
      if (signal.aborted) return;
      // This map owns the full view. Normal dashboard maps keep cooperative scrolling.
      const map = new api.Map(element, {
        center: initial.current ?? { lat: -25.5, lng: 134 },
        zoom: initial.current ? propertyZoom(element.clientWidth, null, false) : 4,
        mapId: config.mapId, mapTypeId: "satellite",
        tilt: 0, heading: 0, tiltInteractionEnabled: false, headingInteractionEnabled: false,
        disableDefaultUI: true, scaleControl: true, zoomControl: true, clickableIcons: false,
        gestureHandling: "greedy",
      });
      removeMap = () => api.event.clearInstanceListeners(map);
      api.event.addListenerOnce(map, "tilesloaded", () => {
        if (signal.aborted) return;
        clearTimeout(timeout);
        setRuntime({ provider: "google", api, map, signal });
      });
    }).catch(error => fail(error instanceof Error && error.message === reopen ? reopen : mapError));
    return () => {
      controller.abort();
      clearTimeout(timeout);
      unauthorised?.();
      observer?.disconnect();
      drawing.current?.dispose();
      drawing.current = null;
      removeMap?.();
      element.replaceChildren();
    };
  }, [launch, desktopLaunch, backup]);

  useEffect(() => {
    if (!runtime) return;
    function update(value: typeof EMPTY_MAP_MEASUREMENT) {
      setMeasurement(value);
      setCopyStatus("");
    }
    drawing.current = runtime.provider === "maptiler"
      ? createSatelliteDrawing(runtime.api, runtime.map, mode, update, styles.point)
      : createTradeMapMeasurement(runtime.api, runtime.map, mode, update);
    return () => { drawing.current?.dispose(); drawing.current = null; };
  }, [runtime, mode, reset]);

  useEffect(() => {
    if (runtime?.provider === "maptiler") showBuildingGuides(runtime.map, guides && !guideError);
  }, [runtime, guides, guideError]);

  function clear(nextMode = mode) {
    if (measurement.points >= 2 && !window.confirm("Clear this measurement?")) return false;
    setMeasurement(EMPTY_MAP_MEASUREMENT);
    setCopyStatus("");
    setMode(nextMode);
    setReset(value => value + 1);
    return true;
  }

  async function choose(choice: SatelliteChoice) {
    if (!runtime || !clear()) return;
    setChoices([]);
    setAddress(choice.label);
    if (runtime.provider === "maptiler") {
      runtime.map.jumpTo({ center: [choice.position.lng, choice.position.lat], zoom: choice.roadOnly ? 14 : 17 });
    } else {
      setSearching(true);
      const zoom = await bestImageryZoom(runtime.api, choice.position);
      if (runtime.signal.aborted) return;
      runtime.map.setCenter(choice.position);
      runtime.map.setZoom(propertyZoom(runtime.map.getDiv().clientWidth, zoom, choice.roadOnly));
      setSearching(false);
    }
    setMessage(choice.roadOnly ? "Approximate location. Zoom in to find the right building before measuring." : "Check the building before measuring.");
  }

  async function find(event: FormEvent, roadQuery = "") {
    event.preventDefault();
    if (!runtime || searching) return;
    setMessage("");
    setChoices([]);
    setRoad("");
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    const position = satelliteCoordinates(address);
    if (position) return choose({ position, label: address, roadOnly: false });
    setSearching(true);
    let timeout: number | undefined;
    try {
      const query = roadQuery || satelliteQuery(address);
      if (runtime.signal.aborted) return;
      if (!query) { setMessage("Enter a street number and street name, or paste latitude, longitude."); return; }
      let results: SatelliteChoice[];
      if (runtime.provider === "maptiler") {
        results = await Promise.race([
          satelliteChoices(runtime.api.geocoding.forward, runtime.apiKey, query, Boolean(roadQuery)),
          new Promise<never>((_, reject) => { timeout = window.setTimeout(() => reject(new Error()), 15_000); }),
        ]);
      } else {
        const result = await geocodeTradeMapAddress(new runtime.api.Geocoder(), query);
        if (result.status === "error") {
          setMessage((result.reason === "quota" ? "Google address search has reached its limit."
            : result.reason === "denied" ? "Google denied this address search." : "Google address search is unavailable.") + " " + manual);
          return;
        }
        results = result.status === "located" ? [{ label: query, position: result.position, roadOnly: result.approximate }] : [];
      }
      if (runtime.signal.aborted) return;
      setChoices(results);
      if (!results.length && !roadQuery) setRoad(satelliteRoad(query));
      setMessage(results.length ? "Select a match. Check the street number and suburb."
        : "No match for “" + query + "”. Add the suburb and postcode. " + manual);
    } catch (error) {
      if (runtime.signal.aborted) return;
      const reason = tlinkMapFailure(error instanceof Error && "res" in error ? error.res : error);
      const message = reason === "auth" ? "The map provider denied address search."
        : reason === "limit" ? "The address search limit has been reached." : "Address search is unavailable. Check your connection.";
      setMessage(message + " " + manual);
    } finally {
      clearTimeout(timeout);
      if (!runtime.signal.aborted) setSearching(false);
    }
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
      <input aria-label="Property address or latitude, longitude" autoComplete="off" placeholder="Street address and suburb" value={address}
        maxLength={500} disabled={!runtime || searching}
        onChange={event => { setAddress(event.target.value); setMessage(""); setChoices([]); setRoad(""); }} />
      <button type="submit" disabled={!runtime || searching}>{searching ? "Finding..." : "Find"}</button>
      {onClose && <button type="button" onClick={onClose}>Close</button>}
    </form>
    {message && <div className={styles.warning}>
      <span role="status">{message}</span>
      {road && <button type="button" onClick={event => void find(event, road)}>Search for the road only · {road}</button>}
      {choices.map(choice => <button key={choice.label} type="button" onClick={() => void choose(choice)}>
        {choice.roadOnly && <strong>Approximate · </strong>}{choice.label}
      </button>)}
    </div>}
    <div className={styles.map}>
      <div className={styles.canvas} ref={canvas} aria-label="Satellite map" />
      {runtime && <>
        <span className={styles.target} aria-hidden="true" />
        <div className={styles.mapActions}>
          <button type="button" disabled={searching} onClick={() => drawing.current?.addCentre()}>Add centre point</button>
          {runtime.provider === "maptiler" && reference && <>
            {!guideError && <button type="button" aria-pressed={guides} onClick={() => setGuides(value => !value)}>Outlines</button>}
            <a href={reference} target="_blank" rel="noopener noreferrer">View in Google Maps</a>
          </>}
        </div>
      </>}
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
      <p role="status">{copyStatus || (!runtime ? "" : measurement.points ? "Drag points to adjust. Check estimates on site."
        : runtime?.provider === "maptiler" ? guideError ? "Building outlines unavailable. You can still measure."
          : guides ? "Mapped outlines may differ from roof edges. Check on site." : "Backup imagery. Zoom in to check building outlines where available."
        : "Google satellite. Move the map under the crosshair for a precise tap.")}</p>
      <div className={styles.actions}>
        <button type="button" disabled={!measurement.points} onClick={() => drawing.current?.undo()}>Undo</button>
        <button type="button" disabled={!measurement.points} onClick={() => clear()}>Clear</button>
        <button type="button" disabled={!summary} onClick={() => void copy()}>Copy result</button>
      </div>
    </section>
  </main>;
}
