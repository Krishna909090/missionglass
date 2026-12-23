export const STYLES: { id: string; label: string }[];
/** One complete SVG document for an avatar. The same input always gives the same picture. */
export function renderAvatar(spec: { style: string; color: string; seed: number }): string;
