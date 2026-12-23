import { useEffect, useRef, useState } from 'react';
import type { Place } from './geometry';

const DURATION = 700;
const ease = (t: number) => 1 - (1 - t) ** 4;

/**
 * Moves agents to their new places when the network grows. Newcomers come out of the core. The
 * lines have to follow every step, which is why this needs animation frames instead of CSS.
 */
export function useGlide(target: Map<string, Place>, still: boolean): Map<string, Place> {
  const [shown, setShown] = useState(target);
  const latest = useRef(target);

  useEffect(() => {
    const origin = latest.current;
    if (origin === target) return;
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = still ? 1 : Math.min(1, Math.max(0, (now - start) / DURATION));
      const k = ease(t);
      const next = new Map<string, Place>();
      for (const [id, place] of target) {
        const from = origin.get(id) ?? { x: place.x * 0.45, y: place.y * 0.45 };
        next.set(id, {
          ...place,
          x: from.x + (place.x - from.x) * k,
          y: from.y + (place.y - from.y) * k,
        });
      }
      latest.current = t < 1 ? next : target;
      setShown(latest.current);
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target, still]);

  return shown;
}
