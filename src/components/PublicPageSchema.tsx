import type { Metadata } from "next";
import { PUBLIC_SITE } from "@/lib/public-site";
import { JsonLd } from "./JsonLd";

export function PublicPageSchema({ metadata }: { metadata: Metadata }) {
  const url = metadata.alternates?.canonical;
  const name = metadata.title;
  if (typeof url !== "string" || typeof name !== "string") return null;

  const guides = PUBLIC_SITE.apexUrl + "/guides";
  const trail = [{ name: "Home", item: PUBLIC_SITE.apexUrl + "/" }];
  if (url.startsWith(guides + "/")) trail.push({ name: "Guides", item: guides });
  trail.push({ name: name.split(" | ")[0], item: url });

  return <JsonLd data={{
    "@context": "https://schema.org",
    "@type": url === guides ? "CollectionPage" : "WebPage",
    "@id": url + "#webpage",
    url, name,
    description: metadata.description,
    inLanguage: "en-AU",
    isPartOf: { "@id": PUBLIC_SITE.apexWebsiteId },
    publisher: { "@id": PUBLIC_SITE.organizationId },
    breadcrumb: {
      "@type": "BreadcrumbList",
      itemListElement: trail.map((entry, index) => ({ "@type": "ListItem", position: index + 1, ...entry })),
    },
  }} />;
}
