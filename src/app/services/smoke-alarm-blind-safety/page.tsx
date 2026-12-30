import { AeaServiceLandingPage } from "@/components/AeaServices";
import { getAeaService, audPrice, gstInclusiveCents } from "@/lib/aea-services.mjs";
import { buildApexMetadata } from "@/lib/public-site";
const service = getAeaService("smoke-alarm-blind-safety")!;
const price = audPrice(gstInclusiveCents(service.priceExGstCents));
export const metadata = buildApexMetadata({ path: "/services/smoke-alarm-blind-safety", title: `Smoke Alarm & Blind Safety Checks Victoria | ${price} incl. GST`, description: `${price} incl. GST for the annual visit. See which replacements, batteries and cord anchors are included and how to request a check.` });
export default function Page() { return <AeaServiceLandingPage serviceId="smoke-alarm-blind-safety" />; }
