/**
 * The Atlantis mark: the triangle on a brand-blue tile.
 */
export default function BrandMark({ size = 32 }: { size?: number }) {
  const glyph = Math.round(size * 0.46);
  return (
    <span
      className="brand-mark flex items-center justify-center shrink-0"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.28) }}
    >
      <svg width={glyph} height={glyph} viewBox="0 0 16 16" fill="none" aria-hidden>
        <path d="M8 2L14 13H2L8 2Z" fill="currentColor" />
      </svg>
    </span>
  );
}
