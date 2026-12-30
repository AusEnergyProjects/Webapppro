import { AeaServiceLandingPage } from "@/components/AeaServices";
import { getAeaService, audPrice, gstInclusiveCents } from "@/lib/aea-services.mjs";
import { buildApexMetadata } from "@/lib/public-site";
const service = getAeaService("electrical-safety-check")!;
const price = audPrice(gstInclusiveCents(service.priceExGstCents));
export const metadata = buildApexMetadata({ path: "/services/electrical-safety-check", title: `Electrical Safety Check for Victorian Rentals | ${price} incl. GST`, description: `${price} incl. GST per property. See what the electrician tests, how to prepare and what your written report covers.` });
export default function Page() { return <AeaServiceLandingPage serviceId="electrical-safety-check" />; }
