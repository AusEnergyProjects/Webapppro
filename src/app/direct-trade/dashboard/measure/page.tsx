import type { Metadata } from "next";
import { TradeSatelliteMeasure } from "@/components/TradeSatelliteMeasure";

export const metadata: Metadata = {
  title: "Satellite measure | TLink",
  robots: { index: false, follow: false, noarchive: true, nosnippet: true },
};

export default function SatelliteMeasurePage() {
  return <TradeSatelliteMeasure />;
}
