// Neutral on purpose, not shaped like the browse grid app/knowledge/loading.tsx
// would otherwise draw here: recite can open on the place picker, straight into
// a card, or on a summary; only the back link's slot is common to all of them.
export default function ReciteLoading() {
  return (
    <div className="mx-auto max-w-3xl" aria-busy="true">
      <span className="sr-only">Loading recite</span>
      <div className="h-5 w-24 animate-pulse rounded bg-white/[0.05]" />
    </div>
  );
}
