"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import type { User } from "firebase/auth";
import type { FleetTarget } from "@/lib/trade-fleet";
import { useTradeBusiness, useTradeSupportReadOnly } from "./TradeBusinessProvider";
import { TLinkNavigationIcon } from "./TLinkNavigationIcon";

const FleetDialog = dynamic(() => import("./TradeFleetDialog"), { ssr: false });

export function TradeFleetButton({ user, className, staff, target, onOpenJob }: {
  user: User; className?: string; staff?: boolean; target?: FleetTarget; onOpenJob?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ownerUid = useTradeBusiness()?.ownerUid || user.uid;
  const support = useTradeSupportReadOnly();
  if (support) return null;
  return <>
    <button type="button" className={className} onClick={() => setOpen(true)} aria-haspopup="dialog">
      {!className && <TLinkNavigationIcon name="map" />}
      <span>{staff ? "Share location" : target ? "Nearest team" : "Locate team"}</span>
    </button>
    {open && <FleetDialog key={user.uid + ":" + ownerUid} user={user} target={target} onOpenJob={onOpenJob} close={() => setOpen(false)} />}
  </>;
}
