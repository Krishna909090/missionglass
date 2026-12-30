import type { CrewMember } from './crew';
import type { RoomId } from './departments';
import { suitOf } from './suits';

/** The outline of each helmet, as in the picture. */
const CRESTS: Record<RoomId, string> = {
  management: 'M17 13l.5-7 3.5 4L24 3l3 7 3.5-4 .5 7z',
  architecture: 'M16 20L9 9l7 5zM32 20l7-11-7 5z',
  development: 'M22 4.5h4V14h-4z',
  testing: 'M30 14h9v7h-9z',
  security: 'M16 16L14 4l7 7zM32 16l2-12-7 7z',
  operations: 'M12 16h4v9h-4zM32 16h4v9h-4z',
  open: '',
};

/** The face of an agent in the panels: the same suit that it wears at its desk. */
export function Portrait({ member, size }: { member: CrewMember; size: number }) {
  const { role, main, trim, glow } = suitOf(member);
  return (
    <svg className="portrait" viewBox="0 0 48 48" width={size} height={size} aria-hidden>
      <circle cx="24" cy="24" r="24" fill="#10161d" />
      <circle cx="24" cy="24" r="23.25" fill={main} fillOpacity="0.2" stroke={main} />
      <path d="M8.5 42a16 16 0 0 1 31 0A24 24 0 0 1 8.5 42z" fill={trim} />
      <path d="M15 34h18l-4 13a24 24 0 0 1-10 0z" fill={main} />
      <path d={CRESTS[role as RoomId]} fill={main} />
      <rect x="15" y="10" width="18" height="22" rx="8.5" fill={main} />
      <rect x="16.5" y="17" width="15" height="8" rx="3.5" fill="#0a0e13" />
      <path d="M19 21h3.5M25.5 21H29" stroke={glow} strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="24" cy="39" r="2.2" fill={glow} />
    </svg>
  );
}
