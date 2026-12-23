import { useState } from 'react';
import { AVATAR_COLORS, AVATAR_LIMITS, avatarSchema, type AgentAvatar } from '@missionglass/shared';
import { ErrorText, Segments } from '../ui';
import { Avatar } from './Avatar';
import { AVATAR_FAMILIES, AVATAR_HEX } from './avatars';

const VARIANTS = 10;
type Tab = (typeof AVATAR_FAMILIES)[number]['id'] | 'picture';

/**
 * Scales a picture down to a small square in the window. Drawing it again also drops whatever the
 * file carried besides the picture, such as where a photo was taken.
 */
async function toAvatarImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(AVATAR_LIMITS.imageSize, side);
  canvas
    .getContext('2d')!
    .drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      canvas.width,
      canvas.height,
    );
  bitmap.close();
  for (const quality of [0.86, 0.7, 0.5]) {
    const dataUrl = canvas.toDataURL('image/webp', quality);
    if (avatarSchema.safeParse({ kind: 'image', dataUrl }).success) return dataUrl;
  }
  throw new Error('This picture is too detailed to store. Try a simpler one.');
}

export function AvatarPicker({
  value,
  name,
  onChange,
}: {
  value: AgentAvatar;
  name: string;
  onChange: (avatar: AgentAvatar) => void;
}) {
  const generated = value.kind === 'generated' ? value : null;
  const owner = AVATAR_FAMILIES.find((f) => f.styles.some((s) => s.id === generated?.style));
  const [tab, setTab] = useState<Tab>(generated ? (owner ?? AVATAR_FAMILIES[0]).id : 'picture');
  /** What the generated tabs go back to after a picture was chosen. */
  const [last, setLast] = useState(
    generated ?? { kind: 'generated' as const, style: 'orbit', color: 'teal' as const, seed: 1 },
  );
  const [page, setPage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const family = AVATAR_FAMILIES.find((f) => f.id === tab);
  const current = generated ?? last;
  const pick = (changes: Partial<typeof current>) => {
    const next = { ...current, ...changes };
    setLast(next);
    onChange(next);
  };

  return (
    <div className="avatar-picker">
      <Segments
        label="Kind of avatar"
        value={tab}
        onChange={(next) => {
          setTab(next);
          setError(null);
          const target = AVATAR_FAMILIES.find((f) => f.id === next);
          if (target && !target.styles.some((s) => s.id === current.style))
            pick({ style: target.styles[0]!.id });
          else if (target) onChange(current);
        }}
        options={[
          ...AVATAR_FAMILIES.map((f) => [f.id, f.label] as const),
          ['picture', 'Your picture'],
        ]}
      />

      {family && (
        <>
          <div className="swatches" role="group" aria-label="Colour">
            {AVATAR_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                aria-label={color}
                title={color}
                aria-pressed={current.color === color}
                style={{ background: AVATAR_HEX[color] }}
                onClick={() => pick({ color })}
              />
            ))}
          </div>
          <div className="avatar-row" role="group" aria-label="Style">
            {family.styles.map((style) => (
              <button
                key={style.id}
                type="button"
                className="avatar-choice"
                aria-pressed={current.style === style.id}
                onClick={() => pick({ style: style.id })}
              >
                <Avatar avatar={{ ...current, style: style.id }} name={name} size={44} />
                <span>{style.label}</span>
              </button>
            ))}
          </div>
          <div className="avatar-row" role="group" aria-label="Variant">
            {Array.from({ length: VARIANTS }, (_, i) => page * VARIANTS + i).map((seed) => (
              <button
                key={seed}
                type="button"
                className="avatar-choice"
                aria-label={`Variant ${seed + 1}`}
                aria-pressed={current.seed === seed}
                onClick={() => pick({ seed })}
              >
                <Avatar avatar={{ ...current, seed }} name={name} size={44} />
              </button>
            ))}
            <button type="button" className="small" onClick={() => setPage((page + 1) % 100)}>
              More variants
            </button>
          </div>
        </>
      )}

      {tab === 'picture' && (
        <div className="upload">
          <Avatar avatar={value.kind === 'image' ? value : null} name={name} size={72} />
          <div>
            <label className="file">
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (!file) return;
                  setError(null);
                  toAvatarImage(file).then(
                    (dataUrl) => onChange({ kind: 'image', dataUrl }),
                    (problem: Error) =>
                      setError(
                        problem.message.startsWith('This picture')
                          ? problem.message
                          : 'This file could not be read as a picture. Use PNG, JPEG or WebP.',
                      ),
                  );
                }}
              />
              <span>{value.kind === 'image' ? 'Choose another picture' : 'Choose a picture'}</span>
            </label>
            <p className="hint">
              PNG, JPEG or WebP. It is cropped to a square, scaled to {AVATAR_LIMITS.imageSize}{' '}
              pixels and stored on this computer only.
            </p>
            <ErrorText text={error} />
          </div>
        </div>
      )}
    </div>
  );
}
