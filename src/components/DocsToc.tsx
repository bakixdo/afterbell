"use client";
import { useEffect, useState } from "react";

/** Docs contents: sticky sidebar on desktop, horizontal scroller on phones; highlights the section in view. */
export function DocsToc({ sections }: { sections: [string, string][] }) {
  const [active, setActive] = useState(sections[0]?.[0] ?? "");
  useEffect(() => {
    const els = sections.map(([id]) => document.getElementById(id)).filter(Boolean) as HTMLElement[];
    const io = new IntersectionObserver((entries) => {
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (vis[0]) setActive(vis[0].target.id);
    }, { rootMargin: "-90px 0px -60% 0px", threshold: 0 });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [sections]);
  return (
    <nav className="docs-toc" aria-label="Documentation contents">
      <p className="docs-toc-h">On this page</p>
      <ol>
        {sections.map(([id, label]) => (
          <li key={id}><a href={`#${id}`} aria-current={active === id ? "location" : undefined}>{label}</a></li>
        ))}
      </ol>
    </nav>
  );
}
