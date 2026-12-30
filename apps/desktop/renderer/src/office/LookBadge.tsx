import { LOOK_LABELS, LOOK_TONES, type Look } from './look';

export function LookBadge({ look }: { look: Look }) {
  return (
    <span className="badge" data-state={LOOK_TONES[look]}>
      <i aria-hidden />
      {LOOK_LABELS[look]}
    </span>
  );
}
