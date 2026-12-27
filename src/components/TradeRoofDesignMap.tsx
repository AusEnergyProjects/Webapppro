"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { useTradeBusinessFetch } from "./TradeBusinessProvider";
import { GoogleMapsClientError, loadGoogleMaps, onGoogleMapsAuthFailure } from "@/lib/google-maps-client";
import { TradeSatelliteMeasure } from "./TradeSatelliteMeasure";
import { TradeMapTools } from "./TradeMapTools";
import type { SolarMapContext } from "./TradeMapSolarTools";
import type { SolarDesign } from "@/lib/trade-solar-design";
import type { MapQuoteMeasurement } from "@/lib/trade-map-quote";
import styles from "./TradeRecordMap.module.css";

type Props = {
  user: User;
  context?: SolarMapContext;
  position?: { lat: number; lng: number };
  linkedDesign: SolarDesign | null;
  onRegisterMapSave?: (save: (() => Promise<unknown>) | null) => void;
  onQuote?: (measurement: MapQuoteMeasurement) => void;
  onClose: () => void;
  closeLabel?: string;
};
type Runtime = { api: typeof google.maps; map: google.maps.Map };
function configured(value: unknown): value is { ok: true; configured: true; apiKey: string; mapId: string } {
  return typeof value === "object" && value !== null && "ok" in value && value.ok === true
    && "configured" in value && value.configured === true && "apiKey" in value && typeof value.apiKey === "string" && value.apiKey.trim().length > 0
    && "mapId" in value && typeof value.mapId === "string" && value.mapId.trim().length > 0 && value.mapId !== "DEMO_MAP_ID";
}

/** Mounted only after an explicit request for the existing satellite/design tools. */
export function TradeRoofDesignMap({ user, context, position, linkedDesign, onRegisterMapSave, onQuote, onClose, closeLabel = "Back to customer map" }: Props) {
  const fetch = useTradeBusinessFetch();
  const canvasRef = useRef<HTMLDivElement>(null);
  const initialPosition = useRef(position);
  const saveRef = useRef<(() => Promise<unknown>) | null>(null);
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [message, setMessage] = useState("Loading satellite and design tools...");
  const [attempt, setAttempt] = useState(0);
  const [closing, setClosing] = useState(false);
  const [saveError, setSaveError] = useState("");
  const measureDialog = useRef<HTMLDialogElement>(null);
  const [quickMap, setQuickMap] = useState<{ launch: string; position?: google.maps.LatLngLiteral }>();
  const [measureError, setMeasureError] = useState("");
  const [opening, setOpening] = useState(false);
  const registerSave = useCallback((save: (() => Promise<unknown>) | null) => {
    saveRef.current = save;
    onRegisterMapSave?.(save);
  }, [onRegisterMapSave]);
  const unchanged = useCallback(() => {}, []);

  useEffect(() => {
    const controller = new AbortController();
    const canvas = canvasRef.current;
    let created: Runtime | null = null;
    const removeAuthListener = onGoogleMapsAuthFailure(() => {
      if (!controller.signal.aborted) { setRuntime(null); setMessage("Google could not authorise this site. Choose Measure area or distance above to use the alternative satellite map."); }
    });
    void (async () => {
      setRuntime(null); setMessage("Loading satellite and design tools...");
      const response = await fetch("/api/trade-map/config?provider=design", { headers: { Authorization: `Bearer ${await user.getIdToken()}` }, cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error("The satellite tools could not be loaded. Refresh your session and try again.");
      const config: unknown = await response.json();
      if (!configured(config)) throw new Error("Satellite design tools are not connected yet. Your customer map is still available.");
      const api = await loadGoogleMaps(config.apiKey);
      if (controller.signal.aborted || !canvas) return;
      const map = new api.Map(canvas, {
        mapId: config.mapId, center: initialPosition.current ?? { lat: -25.5, lng: 134 }, zoom: initialPosition.current ? 19 : 4,
        mapTypeId: "satellite", mapTypeControl: false, scaleControl: true, zoomControl: true, cameraControl: false, tilt: 0, heading: 0,
        tiltInteractionEnabled: false, headingInteractionEnabled: false, rotateControl: false, streetViewControl: false,
        clickableIcons: false, fullscreenControl: true, gestureHandling: "cooperative",
        colorScheme: document.documentElement.dataset.tlinkColourMode === "night" ? "DARK" : "LIGHT",
      });
      created = { api, map }; setRuntime(created); setMessage("");
    })().catch(error => {
      if (!controller.signal.aborted) setMessage(error instanceof GoogleMapsClientError && error.reason === "auth" ? "The satellite connection could not authorise this site." : error instanceof Error ? error.message : "Satellite design is temporarily unavailable.");
    });
    return () => {
      controller.abort(); removeAuthListener();
      if (created) created.api.event.clearInstanceListeners(created.map);
      canvas?.replaceChildren();
    };
  }, [fetch, user, attempt]);

  async function openMeasure() {
    setOpening(true);
    setMeasureError("");
    try {
      const response = await fetch("/api/trade-map/measure", {
        method: "POST", body: JSON.stringify({ address: "" }),
        headers: { Authorization: "Bearer " + await user.getIdToken(), "Content-Type": "application/json" }, cache: "no-store",
      });
      if (!response.ok) {
        setMeasureError("Could not check access to satellite imagery. Refresh your session and try again.");
        return;
      }
      const config: unknown = await response.json();
      if (!config || typeof config !== "object" || !("launch" in config) || typeof config.launch !== "string" || !config.launch) {
        setMeasureError("Could not start Measure. Reopen the map and try again.");
        return;
      }
      setQuickMap({ launch: config.launch, position: runtime && (runtime.map.getZoom() ?? 0) >= 14
        ? runtime.map.getCenter()?.toJSON() : position });
      measureDialog.current?.showModal();
    } catch {
      setMeasureError("Could not open satellite imagery. Check your connection and try again.");
    } finally {
      setOpening(false);
    }
  }

  async function close() {
    setClosing(true); setSaveError("");
    try { await saveRef.current?.(); onClose(); }
    catch (error) { setSaveError(error instanceof Error ? error.message : "Your design could not be saved. Keep this view open and try again."); setClosing(false); }
  }

  return <section className={styles.design} aria-label="Solar designs and insulation measurements">
    <div className={styles.designHeading}>
      <div><strong>Solar designs & measurements</strong><p>Use the satellite map for a quick estimate, or use the design tools below to lay out panels and add measurements to a quote.</p></div>
      <button type="button" className={styles.primaryButton} disabled={opening} onClick={() => void openMeasure()}>{opening ? "Opening..." : "Measure area or distance"}</button>
      <button type="button" className={styles.button} onClick={() => void close()} disabled={closing}>{closing ? "Saving design..." : closeLabel}</button>
    </div>
    {measureError && <p className={styles.designError} role="alert">{measureError}</p>}
    <dialog ref={measureDialog} aria-label="Satellite measure" onClose={() => setQuickMap(undefined)}>
      {quickMap && <TradeSatelliteMeasure desktopLaunch={quickMap.launch} position={quickMap.position} onClose={() => measureDialog.current?.close()} />}
    </dialog>
    {saveError && <p className={styles.designError} role="alert">{saveError}</p>}
    {runtime && <TradeMapTools user={user} context={context} linkedDesign={linkedDesign} onRegisterMapSave={registerSave} api={runtime.api} map={runtime.map} onExplore={unchanged} onMeasuring={unchanged} onQuote={onQuote} />}
    <div className={styles.mapArea}><div ref={canvasRef} className={styles.canvas} aria-label="Satellite design map" />{message && <div className={styles.overlay} role="status"><strong>{message}</strong>{!message.startsWith("Loading") && <button type="button" className={styles.button} onClick={() => setAttempt(value => value + 1)}>Retry satellite tools</button>}</div>}</div>
  </section>;
}
