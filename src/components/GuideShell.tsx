import { SiteFooter, SiteHeader } from "./ComparatorChrome";
import type { SiteActive } from "./ComparatorChrome";
import { Children, isValidElement, type ReactNode } from "react";
import { PageSectionLinks, type PageSectionLink } from "./PageSectionLinks";
import styles from "./PageSectionLinks.module.css";

type GuideSectionProps = { eyebrow: string; title: string; children: ReactNode };

function headingId(title: string) {
  return "guide-" + title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-$/, "");
}

function guideLinks(children: ReactNode): PageSectionLink[] {
  const blocks = Children.toArray(children);
  // The guide library, solar and battery pages already have their own menus.
  if (blocks.some((block) => isValidElement(block) && block.type === "nav")) return [];

  return blocks.flatMap((block) => {
    // Project preparation also keeps its existing deep links on wrapping divs.
    const section = isValidElement<{ children: ReactNode }>(block) && block.type === "div"
      ? block.props.children : block;
    if (!isValidElement<GuideSectionProps>(section) || section.type !== GuideSection) return [];
    const { title, eyebrow } = section.props;
    // Keep numbered myths identifiable as myths even out of context.
    const label = /^(Myth|Step) \d+$/i.test(eyebrow) ? `${eyebrow}. ${title}` : title;
    return [{ id: headingId(title), label }];
  });
}

export function GuideShell({ label, title, introduction, active = "guides", action, children }: {
  label: string;
  title: string;
  introduction: string;
  active?: SiteActive;
  action?: PageSectionLink;
  children: ReactNode;
}) {
  return <main className="wrap guide-page">
    <SiteHeader active={active} />
    <header className="guide-hero">
      <span>{label}</span><h1>{title}</h1><p>{introduction}</p>
      <PageSectionLinks sections={guideLinks(children)} action={action} />
    </header>
    {children}
    <SiteFooter>Guidance is general and estimates are indicative. Obtain site-specific advice and confirm products, eligibility, incentives, warranties and network requirements before committing.</SiteFooter>
  </main>;
}

export function GuideSection({ eyebrow, title, children }: GuideSectionProps) {
  return <section className="guide-section">
    <div className="guide-section-heading">
      <span>{eyebrow}</span>
      <h2 className={styles.heading} id={headingId(title)} tabIndex={-1}>{title}</h2>
    </div>
    {children}
  </section>;
}
