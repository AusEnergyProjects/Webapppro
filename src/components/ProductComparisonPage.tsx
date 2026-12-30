import Link from "next/link";
import { SiteFooter, SiteHeader } from "./ComparatorChrome";
import { JsonLd } from "./JsonLd";
import { ProductComparisonBrowser } from "./ProductComparisonBrowser";
import { PRODUCT_GUIDE_CATEGORIES, PRODUCT_GUIDE_REVIEW_DATE, type ProductGuideCategory } from "@/lib/product-guides";
import { PUBLIC_SITE } from "@/lib/public-site";
import { productRatingMethods } from "@/lib/product-ratings";
import { buildProductComparisonItem } from "@/lib/product-comparison-item";
import { productComparisonCard } from "./product-comparison-data";

const directory = "/guides/products";
const directoryUrl = `${PUBLIC_SITE.apexUrl}${directory}`;
const directoryHeading = "Compare home energy products";

function ProductDirectory() {
  return (
    <nav className="product-directory" aria-label="Product categories">
      {PRODUCT_GUIDE_CATEGORIES.map(item => (
        <Link key={item.slug} href={`${directory}/${item.slug}`}>
          <strong>{item.title}</strong>
          <span>{item.options.length} models</span>
          <small>{productRatingMethods(item.slug).map(method => method.label).join(" · ")}</small>
        </Link>
      ))}
    </nav>
  );
}

export function ProductComparisonPage({ category, overview = false }: { category: ProductGuideCategory; overview?: boolean }) {
  const url = overview ? directoryUrl : `${directoryUrl}/${category.slug}`;
  const methods = productRatingMethods(category.slug);
  const products = [...category.options].sort((a, b) => a.name.localeCompare(b.name, "en-AU")).map(option => productComparisonCard(buildProductComparisonItem(option, category.slug)));
  const additions = category.options.filter(option => option.addedOn === PRODUCT_GUIDE_REVIEW_DATE).map(option => option.id);
  const updateMonth = new Intl.DateTimeFormat("en-AU", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(PRODUCT_GUIDE_REVIEW_DATE));
  const planLink = (
    <Link href={category.comparePath}>
      {category.slug === "ev-chargers" ? "Compare electricity plans" : category.comparePath === "/gas-compare" ? "Check upgrade savings" : "Check solar savings"} ↗
    </Link>
  );
  return (
    <main className="wrap product-comparison-page">
      <SiteHeader active="products" />
      {overview ? <>
        <header className="product-comparison-hero">
          <h1>{directoryHeading}</h1>
          <Link href="/guides/home-energy-upgrades">Which upgrade should I tackle first? ↗</Link>
        </header>
        <p className="product-directory-intro">
          Pick a category to compare up to three models. Have a quote handy? Search for the model number and open Specs to check the figures and sources.
        </p>
        <ProductDirectory />
        <header className="product-comparison-hero">
          <h2>{category.heading}</h2>
          {planLink}
        </header>
      </> : <>
        <header className="product-comparison-hero">
          <h1>{category.heading}</h1>
          {planLink}
        </header>
        <nav className="product-comparison-categories" aria-label="Product categories">
          <Link href={directory}>All products</Link>
          {PRODUCT_GUIDE_CATEGORIES.map(item => (
            <Link key={item.slug} href={`${directory}/${item.slug}`} aria-current={item.slug === category.slug ? "page" : undefined}>
              {item.title}
            </Link>
          ))}
        </nav>
      </>}
      <p className="product-comparison-measurement-note">
        {category.comparisonNote} Photos may show a range. Match the model code in Specs to your quote.{" "}<Link href={category.guide.path}>{category.guide.label}</Link>
      </p>
      <JsonLd data={{
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: overview ? directoryHeading : category.heading,
        url,
        dateModified: PRODUCT_GUIDE_REVIEW_DATE,
        ...(overview ? {
          hasPart: PRODUCT_GUIDE_CATEGORIES.map(item => ({
            "@type": "CollectionPage", name: item.heading, url: `${directoryUrl}/${item.slug}`,
          })),
        } : {
          isPartOf: { "@type": "CollectionPage", name: directoryHeading, url: directoryUrl },
          description: category.description,
          mainEntity: {
            "@type": "ItemList",
            itemListOrder: "https://schema.org/ItemListUnordered",
            numberOfItems: products.length,
            itemListElement: products.map(product => ({ "@type": "ListItem", name: product.name, url: `${url}#${product.id}` })),
          },
        }),
      }} />
      <ProductComparisonBrowser key={category.slug} category={category.slug} additions={{ ids: additions, month: updateMonth }} products={products} methods={methods.map(({ id, label, explanation }) => ({ id, label, explanation }))} />
      <SiteFooter>Open Specs for sources and conditions. Match the quoted model and installation to your home.</SiteFooter>
    </main>
  );
}
