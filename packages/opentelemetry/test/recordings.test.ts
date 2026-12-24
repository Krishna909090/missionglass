import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseEvent, type MissionglassEvent } from '@missionglass/event-protocol';
import { decodeTraces, type Span } from '../src/index';
import { story, translate } from './helpers';

/**
 * Real exports of real frameworks, made with scripted models. The names say which framework ran and
 * which library recorded it. Two of them record themselves.
 */
const folder = new URL('./recordings/', import.meta.url);
const read = (file: string) => {
  const type = file.endsWith('.json') ? 'application/json' : 'application/x-protobuf';
  const { spans, rejected } = decodeTraces(readFileSync(new URL(file, folder)), type);
  expect(rejected).toBe(0);
  return spans;
};
const files = readdirSync(folder);

const packing = [
  'User → researcher: What should I pack for Pune?',
  'researcher uses search',
  'researcher → writer: Pune is sunny, 24 degrees.',
  'writer → User: Pack sunglasses for Pune.',
  'mission.completed',
];
const crew = [
  'User → Researcher: Research the weather in Pune',
  'Researcher → Writer: Pune is sunny.',
  'Writer → User: Pack sunglasses.',
  'mission.completed',
];
const refund = [
  'User → Triage agent: My order 42 is late',
  'Triage agent hands over to Refund agent',
  'Refund agent uses find_order',
  'Refund agent uses translate',
  'Refund agent → Translator: Your order is late.',
  'Translator → Refund agent: Su pedido llega tarde.',
  'Refund agent → User: Su pedido llega tarde. Refunded.',
  'mission.completed',
];
/** A planner asks a specialist through a tool, and the specialist uses a tool of its own. */
const planner = (answer: string) => [
  'User → travel_planner: What should I pack for Pune?',
  'travel_planner uses ask_weather',
  'travel_planner → weather_specialist: How is Pune today?',
  'weather_specialist uses lookup',
  'weather_specialist → travel_planner: Sunny, 24 degrees.',
  `travel_planner → User: ${answer}`,
  'mission.completed',
];
const stories: Record<string, string[]> = {
  'agent-framework.bin': [
    'User → researcher: What should I pack for Pune?',
    'researcher uses lookup',
    'researcher → writer: Pune is sunny.',
    'writer → User: Pack sunglasses.',
    'mission.completed',
  ],
  'ai-sdk.json': planner('Take sunglasses.'),
  'ai-sdk-legacy.bin': planner('Take sunglasses.'),
  'crewai-openinference.bin': crew,
  'crewai-openllmetry.bin': crew,
  'google-adk.bin': [
    'User → travel_planner: What should I pack for Pune?',
    'travel_planner uses weather_specialist',
    'travel_planner → weather_specialist: How is Pune today?',
    'weather_specialist uses lookup',
    'weather_specialist → travel_planner: Sunny, 24 degrees.',
    'travel_planner uses transfer_to_agent',
    'travel_planner hands over to packer',
    'packer → User: Pack sunglasses.',
    'mission.completed',
  ],
  'google-adk-without-texts.bin': [
    'User → travel_planner: (withheld)',
    'travel_planner uses weather_specialist',
    'travel_planner → weather_specialist: (withheld)',
    'weather_specialist uses lookup',
    'weather_specialist → travel_planner: (withheld)',
    'travel_planner uses transfer_to_agent',
    'travel_planner hands over to packer',
    'packer → User: (withheld)',
    'mission.completed',
  ],
  'langgraph-langsmith.bin': packing,
  'langgraph-openinference.bin': packing,
  'langgraph-openllmetry.bin': packing,
  'openai-agents-openinference.bin': refund,
  'openai-agents-openllmetry.bin': refund,
  'pydantic-ai.bin': planner('Take sunglasses to Pune.'),
  'strands.bin': planner('Take sunglasses.'),
  'strands-latest-names.bin': planner('Take sunglasses.'),
};

/** A repeatable source of chance, so a failure can be looked at again. */
function chance(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return (state >>> 8) % below;
  };
}

/** The order in which steps end. Those that end at the same time go from the inside out. */
function asTheyEnd(spans: Span[]): Span[] {
  const steps: { span: Span; end: number; depth: number }[] = [];
  const visit = (parent: string | null, depth: number): number => {
    const ends = spans
      .filter((span) => span.parentId === parent)
      .map((span) => {
        // Rounded times can say that a step ended before the last one inside it.
        const end = Math.max(span.end, visit(span.spanId, depth + 1));
        steps.push({ span, end, depth });
        return end;
      });
    return Math.max(...ends);
  };
  visit(null, 0);
  return steps.sort((a, b) => a.end - b.end || b.depth - a.depth).map(({ span }) => span);
}

const inBatches = (spans: Span[], random: (below: number) => number) => {
  const batches: Span[][] = [];
  for (let at = 0; at < spans.length;) {
    const size = 1 + random(4);
    batches.push(spans.slice(at, at + size));
    at += size;
  }
  return batches;
};

describe('recordings of real frameworks', () => {
  it('covers every recording', () => expect(Object.keys(stories).sort()).toEqual(files.sort()));

  describe.each(files)('%s', (file) => {
    const spans = read(file);
    const whole = translate([spans]);

    it('tells who said what to whom', () => expect(story(whole)).toEqual(stories[file]));

    it('gives events that the protocol accepts, each with its own id', () => {
      for (const event of whole) expect(parseEvent(event)).toMatchObject({ ok: true });
      expect(new Set(whole.map((e) => e.eventId)).size).toBe(whole.length);
    });

    // An agent is announced as soon as it is seen, with what is known about it by then.
    const steady = (events: MissionglassEvent[]) =>
      events
        .toSorted((a, b) => (a.eventId < b.eventId ? -1 : 1))
        .map(({ occurredAt, spanId, model, provider, ...e }) =>
          e.eventType === 'agent.registered' ? e : { ...e, occurredAt, spanId, model, provider },
        );

    it('gives the same events when the steps arrive one after the other', () => {
      for (let seed = 1; seed <= 40; seed++) {
        const events = translate(inBatches(asTheyEnd(spans), chance(seed)));
        expect(steady(events), `seed ${seed}`).toEqual(steady(whole));
      }
    });

    it('gives the same events when they arrive together, in any order', () => {
      for (let seed = 1; seed <= 40; seed++) {
        const random = chance(seed);
        const mixed = spans.map((s) => ({ s, at: random(1000) })).sort((a, b) => a.at - b.at);
        expect(translate([mixed.map(({ s }) => s)]), `seed ${seed}`).toEqual(whole);
      }
    });

    it('sends nothing twice, even if the exporter does', () => {
      expect(translate([spans, spans])).toEqual(whole);
    });

    it('keeps the words out of the goal if the project does not store messages', () => {
      const [started] = translate([spans], false);
      expect(started!.payload!.goal).toMatch(/ run$/);
      expect(started!.payload!.goal).not.toMatch(/Pune|order 42|fake|invoke/);
    });
  });
});
