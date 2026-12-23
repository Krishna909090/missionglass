import type { AgentState } from '@missionglass/event-protocol/core';
import type { AgentAvatar } from '@missionglass/shared';
import { avatarUrl } from './avatars';

/** Two characters for an agent without an identity. */
export const initials = (name: string) => {
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
  const first = [...(words[0] ?? '?')];
  const second = words[1] ? [...words[1]][0]! : (first[1] ?? '');
  return (first[0]! + second).slice(0, 3);
};

/**
 * The face of an agent. An agent without an identity gets its initials on a plain disc, so that it
 * is easy to see who has not been given one yet.
 */
export function Avatar({
  avatar,
  name,
  size = 40,
  state,
}: {
  avatar: AgentAvatar | null | undefined;
  name: string;
  size?: number;
  /** Draws a ring in the colour of this state around the avatar. */
  state?: AgentState | 'absent' | undefined;
}) {
  return (
    <span
      className="avatar"
      data-state={state}
      data-ringed={state !== undefined}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
    >
      {avatar ? (
        <img src={avatarUrl(avatar)} alt="" width={size} height={size} draggable={false} />
      ) : (
        <span aria-hidden>{initials(name)}</span>
      )}
    </span>
  );
}
