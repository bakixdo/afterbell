/**
 * FAQ with schema.org FAQPage data, so search engines and scanners read the same answers people do.
 * Answers are plain facts the rest of the site already proves; keep them that way.
 */
export interface FaqItem { q: string; a: string }

export function Faq({ items }: { items: FaqItem[] }) {
  const ld = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((i) => ({ "@type": "Question", name: i.q, acceptedAnswer: { "@type": "Answer", text: i.a } })),
  };
  return (
    <section className="section" id="faq" aria-labelledby="faq-h">
      <div className="sec-head">
        <h2 id="faq-h">Questions.<span className="l2">Straight answers.</span></h2>
        <p>What people and scanners ask before they trust a number, or a contract.</p>
      </div>
      <div className="faq">
        {items.map((i) => (
          <details key={i.q} className="faq-i">
            <summary>{i.q}</summary>
            <p>{i.a}</p>
          </details>
        ))}
      </div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />
    </section>
  );
}
