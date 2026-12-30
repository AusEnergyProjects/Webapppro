import { buildPlatformMetadata } from "@/lib/public-site";

export const metadata = buildPlatformMetadata({
  path: "/guides/products",
  title: "Compare home energy products in Australia",
  description: "Compare solar panels, inverters, batteries, heat pump hot water systems, air conditioners and EV chargers. Search by model and check the specs side by side.",
});

export default async function ProductGuidesPage() {
  const { ProductComparisonPage } = await import("@/components/ProductComparisonPage");
  const { PRODUCT_GUIDE_CATEGORIES } = await import("@/lib/product-guides");
  return <ProductComparisonPage category={PRODUCT_GUIDE_CATEGORIES[0]} overview />;
}
