'use client';

/** Plain-language meaning of the AI priority labels, shared by the Reader and AI Workspace. */
export function PriorityGlossary() {
  return (
    <details className="label-glossary">
      <summary>What do Essential, Useful and Optional mean?</summary>
      <dl>
        <dt><span className="guide-badge badge-essential">Essential</span></dt>
        <dd>A core idea the book builds on: a foundational concept, key tradeoff, or mechanism you need to understand the rest.</dd>
        <dt><span className="guide-badge badge-useful">Useful</span></dt>
        <dd>Worth knowing. It supports or applies an essential idea.</dd>
        <dt><span className="guide-badge badge-optional">Optional</span></dt>
        <dd>Detail, an example, or background you can skip on a first pass.</dd>
        <dt><span className="guide-badge badge-accepted">Accepted</span></dt>
        <dd>A practice draft you reviewed and accepted. The AI did not rank it.</dd>
      </dl>
      <p style={{ margin: '8px 0 0' }}>The AI assigns these labels while reading the whole book. Treat them as a starting point, not a verdict.</p>
    </details>
  );
}
