"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type { User } from "firebase/auth";
import { rankFleet, shiftHours, type FleetState, type FleetTarget } from "@/lib/trade-fleet";
import { useTradeBusinessFetch } from "./TradeBusinessProvider";
import { TradeFleetMap } from "./TradeFleetMap";
import styles from "./TradeFleet.module.css";

type WriteResult = { id?: string; token?: string };
type Phone = { id: string; timer?: number };
const time = (ms: number) => new Date(ms).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" });
const failure = (error: unknown) => error instanceof Error ? error.message : "Could not reach TLink.";

function phoneLocation() {
  return new Promise<GeolocationPosition>((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("Open TLink in a browser with location enabled."));
    navigator.geolocation.getCurrentPosition(resolve, error => reject(new Error(error.code === 1
      ? "Allow location for TLink in your browser to share this phone."
      : "No GPS fix. Check your signal, then try sharing again.")), { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 });
  });
}

export default function TradeFleetDialog({ user, close, target, onOpenJob }: {
  user: User; close: () => void; target?: FleetTarget; onOpenJob?: () => void;
}) {
  const request = useTradeBusinessFetch();
  const dialog = useRef<HTMLDialogElement>(null);
  const phone = useRef<Phone | null>(null);
  const sequence = useRef(0);
  const [state, setState] = useState<FleetState | null>(null);
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [offline, setOffline] = useState("");
  const [vehicleId, setVehicleId] = useState("");
  const [token, setToken] = useState("");
  const [confirmId, setConfirmId] = useState("");
  const [sharingHere, setSharingHere] = useState(false);
  const api = useCallback(async (body?: object) => {
    const response = await request("/api/trade-fleet", {
      headers: { Authorization: "Bearer " + await user.getIdToken(), "Content-Type": "application/json" },
      cache: "no-store", method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined,
      keepalive: !!body && "action" in body && body.action === "stop",
      signal: AbortSignal.timeout(20_000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not access team locations.");
    return data;
  }, [request, user]);

  const refresh = useCallback(async () => {
    const current = ++sequence.current;
    try {
      const data: FleetState = await api();
      if (current !== sequence.current) return;
      setState(data);
      setNow(data.now);
      if (!data.manager) setToken("");
      setOffline("");
    } catch (error) {
      if (current !== sequence.current) return;
      setOffline(failure(error));
      setState(null);
      setToken("");
    }
  }, [api]);

  const stopPhone = useCallback(async () => {
    const current = phone.current;
    phone.current = null;
    setSharingHere(false);
    if (!current) return;
    window.clearTimeout(current.timer);
    if (current.id) {
      try { await api({ action: "stop", id: current.id }); }
      catch { setProblem("Phone updates stopped. The last location may remain visible for up to two minutes."); }
    }
  }, [api]);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    let timer: number;
    let disposed = false;
    async function poll() {
      if (!document.hidden) await refresh();
      if (!disposed) timer = window.setTimeout(poll, 20_000);
    }
    void poll();
    const hide = () => { void stopPhone(); };
    const visibility = () => {
      if (document.hidden) hide();
      else void refresh();
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", hide);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", hide);
      hide();
      element?.close();
    };
  }, [refresh, stopPhone]);

  async function act(operation: () => Promise<void>) {
    setProblem("");
    setBusy(true);
    try { await operation(); }
    catch (error) { setProblem(failure(error)); }
    finally { await refresh(); setBusy(false); }
  }

  async function publish(current: Phone, position?: GeolocationPosition) {
    try {
      const fix = position || await phoneLocation();
      if (current !== phone.current || document.hidden) return;
      await api({ action: "point", id: current.id, lat: fix.coords.latitude, lng: fix.coords.longitude,
        accuracy: fix.coords.accuracy, capturedAt: Math.round(fix.timestamp) });
      if (current === phone.current) current.timer = window.setTimeout(() => void publish(current), 25_000);
    } catch (error) {
      if (phone.current !== current) return;
      setProblem("Phone updates stopped. " + failure(error));
      await stopPhone();
      await refresh();
    }
  }

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = { action: "start", consent: form.has("consent"), hours: Number(form.get("hours")), vehicleId: vehicleId || null };
    void act(async () => {
      if (vehicleId) { await api(body); return; }
      const current: Phone = { id: "" };
      phone.current = current;
      try {
        const fix = await phoneLocation();
        if (current !== phone.current || document.hidden) return;
        const result: WriteResult = await api(body);
        if (!result.id) throw new Error("Could not start phone sharing.");
        current.id = result.id;
        if (current !== phone.current || document.hidden) {
          await api({ action: "stop", id: current.id });
          return;
        }
        setSharingHere(true);
        await publish(current, fix);
      } catch (error) {
        if (current === phone.current) await stopPhone();
        throw error;
      }
    });
  }

  function pair(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void act(async () => {
      const result: WriteResult = await api({ action: "pair", name: data.get("name"), serial: data.get("serial"), authorised: data.has("authorised") });
      if (!result.token) throw new Error("Device key unavailable. Remove the vehicle and reconnect it.");
      setToken(result.token);
    });
  }

  const rows = rankFleet(state?.shares || [], now, target);
  const mine = state?.mine;
  return createPortal(<dialog ref={dialog} aria-labelledby="fleet-title" className={styles.dialog} onCancel={event => { event.preventDefault(); close(); }}>
    <header className={styles.heading}>
      <div><small>{state?.business || "TLink"}</small><h2 id="fleet-title">{state && !state.manager ? "Share location" : "Locate team"}</h2></div>
      <button type="button" onClick={close}>{sharingHere ? "Stop & close" : "Close"}</button>
    </header>
    <div className={styles.content}>
      {problem && <p role="alert" className={styles.warning}>{problem}</p>}
      {offline && <div role="alert">{offline} <button type="button" onClick={() => void refresh()}>Retry</button></div>}
      {!state && !offline && <p role="status">Checking team access…</p>}
      {!state && sharingHere && <button type="button" onClick={() => void stopPhone()}>Stop phone updates</button>}
      {state && <>
        {mine ? <section className={styles.active} aria-live="polite">
          <div><strong>Sharing {mine.vehicle || (mine.background ? "from the TLink app" : sharingHere ? "this browser" : "from a browser")} until {time(mine.endsAt)}</strong>
            <p>{mine.vehicle ? "Vehicle sharing continues when you close this window. Stop when you finish driving."
              : mine.background ? "The app can share while the phone is locked. Stop here or in the app when you finish."
              : "Keep the sharing window visible. Leaving it stops updates. Your last position expires within two minutes."}</p></div>
          <button type="button" className={styles.stop} disabled={busy} onClick={() => void act(async () => {
            if (phone.current?.id === mine.id) await stopPhone();
            else await api({ action: "stop", id: mine.id });
          })}>Stop sharing</button>
        </section> : <details className={styles.block} open={!state.manager}>
          <summary>Share my location</summary>
          <form onSubmit={start}>
            <div className={styles.fields}>
              <label>Location source<select value={vehicleId} onChange={e => setVehicleId(e.target.value)}>
                <option value="">This browser</option>
                {state.vehicles.map(vehicle => <option key={vehicle.id} value={vehicle.id}>{vehicle.name}</option>)}
              </select></label>
              <label>Stop after<select name="hours" defaultValue="4">
                {shiftHours.map(hours => <option value={hours} key={hours}>{hours} hour{hours > 1 && "s"}</option>)}
              </select></label>
            </div>
            <p>{vehicleId ? "Only choose the vehicle you are driving. Its tracker keeps sharing when this window closes. Stop when you finish driving."
              : "Keep this window visible and the screen on. For a locked phone, start sharing in the TLink app (1.3.5 or newer). Locations disappear after two minutes without an update."}</p>
            <label className={styles.check}><input required type="checkbox" name="consent" key={vehicleId} />
              I agree to share {vehicleId ? "my vehicle’s" : "my phone’s"} latest location with the owner and team managers of {state.business} for this shift. I can stop at any time.</label>
            <button className={styles.primary} disabled={busy} type="submit">{busy ? "Connecting…" : "Start sharing"}</button>
          </form>
        </details>}
        {state.manager && <>
          <div className={styles.toolbar}><div><h3>{target ? "Nearest to " + target.label : rows.length + " sharing now"}</h3>
            <p>{target ? (target.approximate ? "Approximate job pin. " : "") + "Straight-line distance for recent fixes. Check availability before assigning." : "Refreshes every 20 seconds. Grey pins show older fixes."}</p></div>
            {onOpenJob && <button type="button" onClick={() => { close(); onOpenJob(); }}>Open job</button>}
            <button type="button" onClick={() => void refresh()}>Refresh</button>
          </div>
          {!rows.length ? <div className={styles.empty}><strong>No active shifts</strong>
            <p>In the TLink app (1.3.5 or later), drivers open Schedule and tap Share location for a shift. Sharing can continue with the screen locked. Drivers can stop at any time.</p>
            <p>In a browser, open Specialist tools and select Share location. Keep the sharing window visible for phone updates.</p>
            <p>Select a job pin on the customer and job map to find the nearest team.</p></div>
            : <TradeFleetMap user={user} rows={rows} target={target} />}
          <details className={styles.block}>
            <summary>Vehicle trackers ({state.vehicles.length})</summary>
            {state.vehicles.map(vehicle => <div key={vehicle.id} className={styles.toolbar}>
              <div><strong>{vehicle.name} · {vehicle.serial}</strong>
                <p>{vehicle.lastContact ? "Connected · Last upload " + new Date(vehicle.lastContact).toLocaleString("en-AU") : "Awaiting first Bolt2 upload"}</p></div>
              {confirmId === vehicle.id ? <>
                <button type="button" disabled={busy} className={styles.stop} onClick={() => void act(async () => {
                  await api({ action: "unpair", id: vehicle.id });
                  setToken(""); setVehicleId(""); setConfirmId("");
                })}>Stop &amp; remove</button>
                <button type="button" onClick={() => setConfirmId("")}>Cancel</button>
              </> : <button type="button" onClick={() => setConfirmId(vehicle.id)}>Remove</button>}
            </div>)}
            {token ? <section className={styles.key}>
              <strong>Set up the Digital Matter HTTPS JSON connector</strong>
              <p>Save this device key now. It is shown once. Configure a POST for this tracker in Device Manager or ask your authorised provider to do it securely.</p>
              <code>{window.location.origin}/api/trade-fleet/bolt2</code>
              <code>Authorization: Bearer {token}</code>
              <p>Select the vehicle under Share my location at the start of each shift. TLink only keeps positions during active sharing.</p>
              <button type="button" onClick={() => setToken("")}>Hide key</button>
            </section> : <form onSubmit={pair}>
              <strong>Connect a Digital Matter Bolt2</strong>
              <p>Requires a connected tracker and access to Device Manager. Removing the vehicle revokes its key and ends sharing in TLink. The provider may still collect data.</p>
              <div className={styles.fields}>
                <label>Vehicle name<input name="name" required maxLength={64} placeholder="Van 1" /></label>
                <label>Bolt2 serial<input name="serial" inputMode="numeric" pattern="[1-9][0-9]{0,11}" required /></label>
              </div>
              <label className={styles.check}><input type="checkbox" name="authorised" required />I’m authorised to connect this vehicle and have informed drivers and obtained the required permissions.</label>
              <button type="submit" disabled={busy} className={styles.primary}>Create device key</button>
            </form>}
          </details>
        </>}
      </>}
    </div>
  </dialog>, document.body);
}
