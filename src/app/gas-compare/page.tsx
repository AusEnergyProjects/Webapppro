import { PublicPageSchema } from "@/components/PublicPageSchema";
import { ComparatorHero, SiteFooter, SiteHeader } from "@/components/ComparatorChrome";
import { GasComparator } from "@/components/GasComparator";
import { buildPlatformMetadata } from "@/lib/public-site";

export const metadata = buildPlatformMetadata({
  path: "/gas-compare",
  title: "Compare Gas Plans | Australian Energy Assessments",
  description: "Compare mains gas plans using your postcode and bill usage. Check annual costs and explore efficient electric heating and heat pump hot water.",
});

export default function GasComparisonPage() {
  return (
    <main className="wrap gas-comparison-page">
      <SiteHeader active="gas" />
      <PublicPageSchema metadata={metadata} />
      <ComparatorHero title="Compare gas plans">
        <p>Start with your postcode and gas use. We will guide you to comparable current offers and explain what to check before switching.</p>
        <div className="fresh"><span className="dot" /> Current published gas plan records</div>
      </ComparatorHero>
      <GasComparator />
      <SiteFooter>Estimates are indicative only, are not financial advice and use the tariff data retailers publish under the Consumer Data Right. Always confirm rates, eligibility and conditions with the retailer before switching.</SiteFooter>
    </main>
  );
}
