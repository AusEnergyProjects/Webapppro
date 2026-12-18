import type { Metadata } from "next";
import { PublicRebateCalculatorWorkspace } from "@/components/PublicRebateCalculatorWorkspace";
import styles from "./rebates.module.css";

export const metadata: Metadata = {
  title: "Rebate calculator | TLink",
  robots: { index: false, follow: false },
};

export default function TradeRebatesPage() {
  return <main className={styles.screen}>
    <h1>Rebate calculator</h1>
    <PublicRebateCalculatorWorkspace embedded />
    <p>For quotes only. Check eligibility before promising a rebate.</p>
  </main>;
}
