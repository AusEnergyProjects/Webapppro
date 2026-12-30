import styles from "./PageSectionLinks.module.css";

export type PageSectionLink = { id: string; label: string };

export function PageSectionLinks({ sections, action }: {
  sections: readonly PageSectionLink[];
  action?: PageSectionLink;
}) {
  if (sections.length < 3) return null;

  return <div className={styles.controls}>
    {action && <a className={styles.action} href={`#${action.id}`}>{action.label}</a>}
    <details className={styles.menu}>
      <summary>On this page</summary>
      <nav aria-label="On this page">
        <ul>
          {sections.map(({ id, label }) => <li key={id}><a href={`#${id}`}>{label}</a></li>)}
        </ul>
      </nav>
    </details>
  </div>;
}
