import { AVATAR_HEX } from '../workforce/avatars';
import type { CrewMember } from './crew';
import type { RoomId } from './departments';

/** What a character wears. The suit says what somebody does, so it follows from the room. */
export type Role = RoomId | 'commander';
export interface Outfit {
  role: Role;
  /** Helmet, chest, gauntlets and boots. */
  main: string;
  /** Everything between them. */
  trim: string;
  /** Eyes and emblem. */
  glow: string;
}
const SUITS: Record<Exclude<Role, 'open'>, Omit<Outfit, 'role'>> = {
  management: { main: '#e2a92f', trim: '#1b1d21', glow: '#ffd977' },
  architecture: { main: '#3c78ea', trim: '#c4ced9', glow: '#a9d2ff' },
  development: { main: '#cf3a3c', trim: '#3a4047', glow: '#ffb0a0' },
  testing: { main: '#8357e6', trim: '#767e8d', glow: '#d9c4ff' },
  security: { main: '#12a873', trim: '#15191c', glow: '#8dffcb' },
  operations: { main: '#ee8126', trim: '#454c55', glow: '#ffd09a' },
  // The person is no hero in a suit, and no agent.
  commander: { main: '#dcebf2', trim: '#a9c3d0', glow: '#dcebf2' },
};
/** An agent whose work nobody knows wears the colour of its own avatar. */
export const outfitOf = (role: Role, own: string): Outfit =>
  role === 'open' ? { role, main: own, trim: '#59646e', glow: own } : { role, ...SUITS[role] };
export const suitOf = (member: Pick<CrewMember, 'assignment' | 'color'>) =>
  outfitOf(member.assignment.room, AVATAR_HEX[member.color]);
