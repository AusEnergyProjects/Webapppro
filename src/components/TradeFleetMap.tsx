"use client";

import { useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import type { Map as FleetMap, Marker } from "@maptiler/sdk";
import "@maptiler/sdk/dist/maptiler-sdk.css";
import { createTLinkMapAttribution, isTLinkMapConfiguration } from "@/lib/tlink-map-client";
import type { FleetTarget, rankFleet } from "@/lib/trade-fleet";
import { useTradeBusinessFetch } from "./TradeBusinessProvider";
import mapStyles from "./TradeRecordMap.module.css";
import styles from "./TradeFleet.module.css";

type Runtime = { api: typeof import("@maptiler/sdk"); map: FleetMap };
type Rows = ReturnType<typeof rankFleet>;

function fit({ map, api }: Runtime, rows: Rows, target?: FleetTarget) {
  const bounds = new api.LngLatBounds();
  if (target) bounds.extend([target.lng, target.lat]);
  for (const { point } of rows) if (point) bounds.extend([point.lng, point.lat]);
  if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 65, maxZoom: 15, duration: 0 });
}

export function TradeFleetMap({ user, rows, target }: { user: User; rows: Rows; target?: FleetTarget }) {
  const request = useTradeBusinessFetch();
  const canvas = useRef<HTMLDivElement>(null);
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [failed, setFailed] = useState(false);
  const roster = useRef("");
  const [selected, setSelected] = useState("");
  const selectedId = rows.some(row => row.id === selected) ? selected : "";

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const container = canvas.current;
    let map: FleetMap | undefined;
    let observer: ResizeObserver | undefined;
    const timeout = setTimeout(() => setFailed(true), 20_000);
    async function load() {
      const response = await request("/api/trade-map/config", { headers: { Authorization: "Bearer " + await user.getIdToken() }, signal, cache: "no-store" });
      if (!response.ok) throw new Error();
      const config: unknown = await response.json();
      if (!isTLinkMapConfiguration(config) || !config.configured) throw new Error();
      const api = await import("@maptiler/sdk");
      if (signal.aborted || !container) return;
      const instance = new api.Map({
        apiKey: config.apiKey, container, center: [134, -25.5], zoom: 4,
        style: document.documentElement.dataset.tlinkColourMode === "night" ? api.MapStyle.STREETS.DARK : api.MapStyle.STREETS.DEFAULT,
        scaleControl: false, navigationControl: false, fullscreenControl: false, terrainControl: false, geolocateControl: false,
        projectionControl: false, forceNoAttributionControl: true, cooperativeGestures: true, renderWorldCopies: false,
      });
      map = instance;
      instance.addControl(new api.NavigationControl({ showCompass: false }), "bottom-right");
      instance.addControl(createTLinkMapAttribution(document, mapStyles.mapAttribution), "bottom-left");
      instance.on("load", () => {
        clearTimeout(timeout);
        if (!signal.aborted) { setFailed(false); setRuntime({ map: instance, api }); }
      });
      observer = new ResizeObserver(() => instance.resize());
      observer.observe(container);
    }
    void load().catch(() => { if (!signal.aborted) setFailed(true); });
    return () => { controller.abort(); clearTimeout(timeout); observer?.disconnect(); map?.remove(); };
  }, [user, request]);

  useEffect(() => {
    if (!runtime) return;
    const { api, map } = runtime;
    const markers: Marker[] = [];
    if (target) {
      const label = document.createElement("span");
      label.className = styles.job;
      label.textContent = "Job";
      markers.push(new api.Marker({ element: label }).setLngLat([target.lng, target.lat]).addTo(map));
    }
    for (const [index, row] of rows.entries()) {
      if (!row.point) continue;
      const pin = document.createElement("button");
      pin.className = styles.pin;
      pin.type = "button";
      pin.dataset.fresh = String(row.fresh);
      pin.setAttribute("aria-label", (row.vehicle || row.name) + (row.fresh ? "" : " · Last known"));
      pin.setAttribute("aria-pressed", String(row.id === selectedId));
      pin.textContent = String(index + 1);
      pin.onclick = () => {
        setSelected(row.id);
        document.getElementById("fleet-" + row.id)?.scrollIntoView({ block: "nearest" });
      };
      markers.push(new api.Marker({ element: pin, anchor: "bottom" }).setLngLat([row.point.lng, row.point.lat]).addTo(map));
    }
    const next = rows.filter(row => row.point).map(row => row.id).sort().join(",") + (target?.label || "");
    if (roster.current !== next) { fit(runtime, rows, target); roster.current = next; }
    return () => { for (const marker of markers) marker.remove(); };
  }, [runtime, rows, target, selectedId]);

  return <div className={styles.board}>
    <div className={styles.map}>
      <div className={styles.canvas} ref={canvas} aria-label="Team locations" />
      {!runtime && <p role="status">{failed ? "Map unavailable. Locations and distances are listed below." : "Loading map…"}</p>}
      {runtime && <button type="button" className={styles.fit} onClick={() => { setSelected(""); fit(runtime, rows, target); }}>Fit all pins</button>}
    </div>
    <ol className={styles.list}>
      {rows.map(({ id, point, vehicle, background, crew, name, fresh, km }, index) => <li key={id}>
        <button type="button" id={"fleet-" + id} disabled={!point || !runtime} aria-pressed={selectedId === id}
          onClick={() => {
            setSelected(id);
            if (point) runtime?.map.easeTo({ center: [point.lng, point.lat], zoom: 15 });
            if (window.innerWidth < 740) canvas.current?.scrollIntoView({ block: "nearest" });
          }}>
          <span className={styles.number} data-fresh={fresh}>{index + 1}</span>
          <span><strong>{vehicle || name}</strong>
            <small>{[vehicle && name, crew, vehicle ? "Bolt2" : background ? "TLink app" : "Browser"].filter(Boolean).join(" · ")}</small>
            <small>{!point ? "Waiting for GPS" : <>
              {fresh ? "Updated" : "Last known"} {new Date(point.capturedAt).toLocaleTimeString("en-AU")}
              {point.accuracy !== null && " · ±" + Math.ceil(point.accuracy) + " m"}
            </>}</small>
            {failed && point && <small>{point.lat.toFixed(5)}, {point.lng.toFixed(5)}</small>}
          </span>
          {km !== null && <strong>{km < 0.1 ? "<0.1" : km.toFixed(1)} km</strong>}
        </button>
      </li>)}
    </ol>
  </div>;
}
