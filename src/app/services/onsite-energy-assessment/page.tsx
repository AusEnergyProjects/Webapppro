import { AeaServiceLandingPage } from "@/components/AeaServices";
import { getAeaService, audPrice, gstInclusiveCents } from "@/lib/aea-services.mjs";
import { buildApexMetadata } from "@/lib/public-site";
const service = getAeaService("onsite-energy-assessment")!;
const price = audPrice(gstInclusiveCents(service.priceExGstCents));
export const metadata = buildApexMetadata({ path: "/services/onsite-energy-assessment", title: `Onsite Home Energy Audit in NSW & Victoria | ${price} incl. GST`, description: `${price} incl. GST for an onsite assessment. Get written advice on comfort, energy use and which upgrades to tackle first. No rating certificate.` });
export default function Page() { return <AeaServiceLandingPage serviceId="onsite-energy-assessment" />; }
