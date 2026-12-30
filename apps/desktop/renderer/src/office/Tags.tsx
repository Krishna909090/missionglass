import type { RefObject } from 'react';
import { plural } from '../format';
import type { CrewMember } from './crew';
import { LOOK_LABELS, LOOK_TONES, type Look } from './look';

/** Small signs that can be told apart without their colour. */
const SIGNS: Partial<Record<Look, string>> = {
  thinking: 'M3 8h.01M8 8h.01M13 8h.01',
  blocked: 'M6 3v10M10 3v10',
  waiting: 'M8 4v4l3 2M8 1.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 0 0 0-13',
  failed: 'M4 4l8 8M12 4l-8 8',
  done: 'M3 8.5l3.5 3.5L13 4.5',
  quiet: 'M1.5 8H5M11 8h3.5M5 5v6M11 5v6',
};
export function LookSign({ look }: { look: Look }) {
  const path = SIGNS[look];
  return path ? (
    <svg viewBox="0 0 16 16" aria-hidden>
      <path d={path} />
    </svg>
  ) : (
    <i aria-hidden />
  );
}

/** Puts an element where the picture can move it. */
export type TagMap = RefObject<Map<string, HTMLElement>>;
const placed = (tags: TagMap, id: string) => (element: HTMLElement | null) => {
  if (!element) return;
  const all = tags.current;
  all.set(id, element);
  return () => void all.delete(id);
};

/** A name over a head. It is a button, so the office can be used without a mouse as well. */
export function Tag({
  member: { id, name, look, tool, alerts, activity },
  isSelected,
  isHovered,
  tags,
  onSelect,
  onHover,
}: {
  member: CrewMember;
  isSelected: boolean;
  isHovered: boolean;
  tags: TagMap;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  return (
    <li ref={placed(tags, id)}>
      <button
        type="button"
        aria-pressed={isSelected}
        data-state={LOOK_TONES[look]}
        data-look={look}
        data-hovered={isHovered || undefined}
        onClick={() => onSelect(id)}
        onPointerEnter={() => onHover(id)}
        onPointerLeave={() => onHover(null)}
      >
        <strong>
          {name}
          {alerts.length > 0 && <b title={plural(alerts.length, 'open alert')}>!</b>}
        </strong>
        <span className="sign">
          <LookSign look={look} />
          <span>{look === 'tool' ? tool : LOOK_LABELS[look]}</span>
        </span>
        {isHovered && look !== 'absent' && <span className="hint">{activity}</span>}
      </button>
    </li>
  );
}

/** The person at the head of the table. They are no agent, so they have no state. */
export function CommanderTag({
  id,
  waiting,
  tags,
  onOpen,
}: {
  id: string;
  waiting: number;
  tags: TagMap;
  onOpen: () => void;
}) {
  return (
    <li ref={placed(tags, id)} className="commander">
      <button type="button" onClick={onOpen} data-look={waiting === 0 ? 'commander' : 'called'}>
        <strong>You</strong>
        <span className="sign">
          <span>{waiting === 0 ? 'Mission commander' : `${plural(waiting, 'agent')} waiting`}</span>
        </span>
      </button>
    </li>
  );
}
