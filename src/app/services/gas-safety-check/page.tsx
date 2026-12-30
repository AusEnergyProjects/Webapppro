import { AeaServiceLandingPage } from "@/components/AeaServices";
import { getAeaService, audPrice, gstInclusiveCents } from "@/lib/aea-services.mjs";
import { buildApexMetadata } from "@/lib/public-site";
const service = getAeaService("gas-safety-check")!;
const price = audPrice(gstInclusiveCents(service.priceExGstCents));
export const metadata = buildApexMetadata({ path: "/services/gas-safety-check", title: `Gas Safety Check for Victorian Rentals | ${price} incl. GST`, description: `${price} incl. GST per property, including all in-scope gas appliances. See what to prepare and how to get your service record.` });
export default function Page() { return <AeaServiceLandingPage serviceId="gas-safety-check" />; }
