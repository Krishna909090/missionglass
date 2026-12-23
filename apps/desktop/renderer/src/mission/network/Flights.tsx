import { useViewportStore } from '@xyflow/react';
import { AnimatePresence, m } from 'motion/react';
import { memo, useEffect, useRef, useState } from 'react';
import type { Flight } from './flow';
import { covered, normalAt, pointAt, type Curve, type Point, type Spot } from './geometry';

/** How long a message travels, and how long its preview stays, at normal speed. */
export const TRAVEL = 1150;
const LINGER = 2600;
const PARTICLES = 9;
const SAMPLES = 24;
const TEXT = { width: 236, oneLine: 57, twoLines: 76, perLine: 30 };
/** Text beside a line stays readable when the camera moves away, up to this factor. */
const LARGEST_UNZOOM = 2;
/** In the corner, a text stays at least this long, so that it can be read. */
const HOLD = 1100;
/** How much of an older text may lie over an agent, the core or another text. */
const MOST_HIDDEN = 0.04;

export interface Airborne extends Named {
  curve: Curve;
  /** The outermost line between these two agents. The text stays clear of it. */
  rim: Curve;
}

/** Where along its line a text may stand, and on which side. The first one is the usual place. */
const ANCHORS = [0.5, 0.36, 0.64, 0.24, 0.76].flatMap((t) => [
  { t, side: 1 },
  { t, side: -1 },
]);
type Anchor = (typeof ANCHORS)[number];

interface Box extends Spot {
  flight: Airborne;
}

export function Flights({
  flights,
  avoid,
  pace,
  previews,
  still,
  onLand,
}: {
  flights: Airborne[];
  /** What a text should not cover. */
  avoid: Spot[];
  pace: number;
  /** How many message texts may be open at once. */
  previews: number;
  /** No movement, for people who asked their system for that. */
  still: boolean;
  onLand: (id: string) => void;
}) {
  const [x, y, zoom] = useViewportStore((s) => s.transform);
  const width = useViewportStore((s) => s.width);
  const height = useViewportStore((s) => s.height);
  const scale = Math.min(LARGEST_UNZOOM, Math.max(1, 1 / zoom));
  const edge = 10 / zoom;
  const within = (value: number, low: number, high: number) =>
    low > high ? (low + high) / 2 : Math.min(high, Math.max(low, value));
  /** A text keeps the place it got, so that it does not jump while it is read. */
  const [chosen, setChosen] = useState<ReadonlyMap<string, Anchor>>(new Map());

  const place = (flight: Airborne, anchor: Anchor): Spot & { moved: number } => {
    const lines = (flight.text?.length ?? 0) > TEXT.perLine ? TEXT.twoLines : TEXT.oneLine;
    const [halfX, halfY] = [(TEXT.width * scale) / 2, (lines * scale) / 2];
    const from = pointAt(flight.rim, anchor.t);
    const away = normalAt(flight.rim, anchor.t);
    // Far enough for the whole box to lie beyond the line.
    const reach = (Math.abs(away.x) * halfX + Math.abs(away.y) * halfY + 14 * scale) * anchor.side;
    const wanted = { x: from.x + away.x * reach, y: from.y + away.y * reach };
    const inView = {
      x: within(wanted.x, -x / zoom + halfX + edge, (width - x) / zoom - halfX - edge),
      y: within(wanted.y, -y / zoom + halfY + edge, (height - y) / zoom - halfY - edge),
    };
    const moved = Math.hypot(inView.x - wanted.x, inView.y - wanted.y);
    return { ...inView, halfX, halfY, moved };
  };

  // The newest texts win. Each takes the place where it covers least.
  const boxes: Box[] = [];
  const kept = new Map<string, Anchor>();
  for (const flight of flights.toReversed()) {
    if (boxes.length >= previews) break;
    // Of two agents that answer each other quickly, only the latest words are shown.
    const samePair = ({ flight: other }: Box) =>
      (other.from === flight.from && other.to === flight.to) ||
      (other.from === flight.to && other.to === flight.from);
    if (boxes.some(samePair)) continue;
    const hiddenBy = (spot: Spot) =>
      [...avoid, ...boxes].reduce((sum, other) => sum + covered(spot, other), 0);
    let anchor = chosen.get(flight.id);
    if (!anchor) {
      let least = Infinity;
      for (const [order, candidate] of ANCHORS.entries()) {
        const spot = place(flight, candidate);
        const cost = hiddenBy(spot) + spot.moved / (240 * scale) + order * 0.02;
        if (cost < least) [least, anchor] = [cost, candidate];
      }
    }
    const spot = place(flight, anchor!);
    // The newest text is always shown. An older one only where it is not in the way.
    if (boxes.length > 0 && hiddenBy(spot) > MOST_HIDDEN) continue;
    kept.set(flight.id, anchor!);
    boxes.push({ ...spot, flight });
  }
  if (kept.size !== chosen.size || [...kept].some(([id, anchor]) => chosen.get(id) !== anchor))
    setChosen(kept);

  return (
    <div className="flights" aria-hidden>
      {flights.map((flight) => (
        <Courier key={flight.id} flight={flight} pace={pace} still={still} onLand={onLand} />
      ))}
      <AnimatePresence>
        {boxes.map(({ flight, x: boxX, y: boxY }) => (
          <Preview key={flight.id} flight={flight} centre={{ x: boxX, y: boxY }} scale={scale} />
        ))}
      </AnimatePresence>
    </div>
  );
}

/** The text of a message, beside its line on the side away from the core, and always in view. */
function Preview({ flight, centre, scale }: { flight: Airborne; centre: Point; scale: number }) {
  return (
    <m.div
      className="preview"
      style={{ left: centre.x, top: centre.y, width: TEXT.width, scale, x: '-50%', y: '-50%' }}
      initial={{ opacity: 0 }}
      // A text that takes the place of another waits until that one is gone.
      animate={{ opacity: 1, transition: { duration: 0.2, delay: 0.14 } }}
      exit={{ opacity: 0, transition: { duration: 0.12 } }}
    >
      <m.div
        initial={{ scale: 0.92, y: 8 }}
        animate={{ scale: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 320, damping: 26 }}
      >
        <Words flight={flight} />
      </m.div>
    </m.div>
  );
}

function Words({ flight }: { flight: Named }) {
  const { kind, text, withheld, fromName, toName } = flight;
  return (
    <div className="words" data-kind={kind}>
      <header>
        {fromName} <span>to</span> {toName}
        {kind === 'handoff' && <b>Handoff</b>}
      </header>
      {text ? (
        <p>{text}</p>
      ) : (
        <p className="missing">{withheld ? 'Text not captured' : 'No text reported'}</p>
      )}
    </div>
  );
}

export type Named = Flight & { fromName: string; toName: string };

/**
 * From far away, a text beside its line would cover agents. The newest message is shown in the
 * corner instead, and each one long enough to be read.
 */
export function Caption({ latest }: { latest: Named | undefined }) {
  const [shown, setShown] = useState(latest);
  const since = useRef(0);
  useEffect(() => {
    if (latest?.id === shown?.id) return;
    const timer = setTimeout(
      () => {
        since.current = performance.now();
        setShown(latest);
      },
      Math.max(0, since.current + HOLD - performance.now()),
    );
    return () => clearTimeout(timer);
  }, [latest, shown]);
  return (
    <AnimatePresence mode="wait">
      {shown && (
        <m.div
          key={shown.id}
          className="caption"
          aria-hidden
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
        >
          <Words flight={shown} />
        </m.div>
      )}
    </AnimatePresence>
  );
}

interface CourierProps {
  flight: Airborne;
  pace: number;
  still: boolean;
  onLand: (id: string) => void;
}
/** A message that is under way keeps its course, whatever else is drawn again. */
const sameFlight = (a: CourierProps, b: CourierProps) =>
  a.flight.id === b.flight.id && a.onLand === b.onLand;

/** Light that runs along the line from sender to receiver, once, for one recorded message. */
const Courier = memo(function Courier({ flight, pace, still, onLand }: CourierProps) {
  const box = useRef<HTMLDivElement>(null);
  const { id, curve } = flight;
  // Where the agents stood when the message left. Moving one meanwhile does not restart it.
  const launch = useRef({ curve, pace, still });

  useEffect(() => {
    const { curve: path, pace: speed, still: calm } = launch.current;
    const animations: Animation[] = [];
    if (!calm) {
      // Only transform and opacity change, so the compositor runs this without the main thread.
      const frames = Array.from({ length: SAMPLES + 1 }, (_, i) => {
        const p = pointAt(path, i / SAMPLES);
        return { transform: `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)` };
      });
      for (const [i, particle] of [...box.current!.children].entries())
        animations.push(
          particle.animate(frames, {
            duration: TRAVEL / speed,
            delay: (i * 46) / speed,
            easing: 'cubic-bezier(0.45, 0.05, 0.35, 1)',
            fill: 'backwards',
          }),
          particle.animate([{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1 }], {
            duration: TRAVEL / speed,
            delay: (i * 46) / speed,
            fill: 'backwards',
          }),
        );
    }
    const timer = setTimeout(() => onLand(id), Math.max(TRAVEL / speed + 500, LINGER / speed));
    return () => {
      clearTimeout(timer);
      for (const animation of animations) animation.cancel();
    };
  }, [id, onLand]);

  return (
    <div ref={box} className="courier" data-kind={flight.kind}>
      {!still && Array.from({ length: PARTICLES }, (_, i) => <i key={i} />)}
    </div>
  );
}, sameFlight);
