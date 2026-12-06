/** MoveMirror's mark: a board square and its reflection, the move and how you thought about it. */
export function BrandMark({ size = 22 }: { size?: number }) {
  return <svg className="brand-mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <rect x="1" y="1" width="10" height="10" rx="2.2" fill="var(--accent)" />
    <rect x="13" y="13" width="10" height="10" rx="2.2" fill="var(--accent)" opacity=".45" />
    <rect x="13" y="1" width="10" height="10" rx="2.2" fill="none" stroke="var(--accent)" strokeWidth="1.6" opacity=".6" />
    <rect x="1" y="13" width="10" height="10" rx="2.2" fill="none" stroke="var(--accent)" strokeWidth="1.6" opacity=".6" />
  </svg>;
}
