import type { AgentAvatar, AvatarColor } from '@missionglass/shared';
import * as glass from './glass.mjs';
import * as personas from './personas.mjs';

/** Two families of generated avatars. Every style id belongs to exactly one of them. */
export const AVATAR_FAMILIES = [
  { id: 'symbols', label: 'Symbols', styles: glass.STYLES, render: glass.renderAvatar },
  {
    id: 'personas',
    label: 'Personas',
    // "Noir" is too dark to tell agents apart when it is small.
    styles: personas.STYLES.filter((style) => style.id !== 'noir'),
    render: personas.renderAvatar,
  },
] as const;

export const AVATAR_HEX: Record<AvatarColor, string> = {
  teal: '#41dcc3',
  cyan: '#59cdf7',
  blue: '#6ea3ff',
  indigo: '#8a93ff',
  violet: '#ab93fc',
  magenta: '#dd8df2',
  rose: '#f58fb5',
  coral: '#fb8d7d',
  amber: '#f6b958',
  lime: '#b7e06a',
  green: '#63d897',
  slate: '#9fb0c3',
};

const familyOf = (style: string) =>
  AVATAR_FAMILIES.find((family) => family.styles.some((s) => s.id === style)) ?? AVATAR_FAMILIES[0];

const urls = new Map<string, string>();

/** The address of an avatar picture. Generated ones are drawn once and then remembered. */
export function avatarUrl(avatar: AgentAvatar): string {
  if (avatar.kind === 'image') return avatar.dataUrl;
  const key = `${avatar.style} ${avatar.color} ${avatar.seed}`;
  let url = urls.get(key);
  if (!url) {
    const svg = familyOf(avatar.style).render(avatar);
    url = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    if (urls.size > 2000) urls.clear();
    urls.set(key, url);
  }
  return url;
}

/** A starting avatar for an agent id: always the same one for the same id. */
export function suggestAvatar(agentId: string): AgentAvatar {
  let hash = 2166136261;
  for (const char of agentId) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619) >>> 0;
  const styles = AVATAR_FAMILIES[0].styles;
  const colors = Object.keys(AVATAR_HEX) as AvatarColor[];
  return {
    kind: 'generated',
    style: styles[hash % styles.length]!.id,
    color: colors[(hash >>> 8) % colors.length]!,
    seed: (hash >>> 16) % 1000,
  };
}
