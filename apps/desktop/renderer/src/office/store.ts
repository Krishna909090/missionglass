import { create } from 'zustand';
import type { CrewFilter, MissionFeed } from './crew';
import type { Cue } from './cues';
import type { HallId, RoomId } from './departments';

export type OfficeView = 'office' | 'above' | 'list';

/**
 * What the office shows and how. `feeds` is worked out from stored events, by the function that every
 * screen of a mission uses, and is thrown away when the page closes. Nothing here is ever sent.
 */
interface OfficeStore extends CrewFilter {
  projectId: string | null;
  feeds: Readonly<Record<string, MissionFeed>>;
  /** What has just been sent, oldest first. Each is shown once. */
  cues: readonly Cue[];
  view: OfficeView;
  names: boolean;
  signs: boolean;
  /** Also shows agents that take part in no current mission. */
  offDuty: boolean;
  selected: string | null;
  /** Someone wanted to see one room from close up. */
  focus: RoomId | HallId | null;
  /** The camera walks through the office by itself. */
  tour: boolean;
  open: (projectId: string) => void;
  close: () => void;
  publish: (missionId: string, feed: MissionFeed, cues: readonly Cue[]) => void;
  drop: (missionId: string) => void;
  set: (
    change: Partial<
      CrewFilter &
        Pick<OfficeStore, 'view' | 'names' | 'signs' | 'offDuty' | 'selected' | 'focus' | 'tour'>
    >,
  ) => void;
}

const MOST_CUES = 40;
const EVERYONE: CrewFilter = { presence: 'all', room: 'all', text: '' };

export const useOffice = create<OfficeStore>()((set) => ({
  ...EVERYONE,
  projectId: null,
  feeds: {},
  cues: [],
  view: 'office',
  names: true,
  signs: true,
  offDuty: false,
  selected: null,
  focus: null,
  tour: false,
  // What a person chose to see stays while the app is open. Agents of another project do not.
  open: (projectId) =>
    set((now) =>
      now.projectId === projectId
        ? { feeds: {}, cues: [] }
        : { projectId, feeds: {}, cues: [], selected: null, focus: null, ...EVERYONE },
    ),
  close: () => set({ feeds: {}, cues: [], tour: false }),
  publish: (missionId, feed, cues) =>
    set((now) => ({
      feeds: { ...now.feeds, [missionId]: feed },
      cues: cues.length > 0 ? [...now.cues, ...cues].slice(-MOST_CUES) : now.cues,
    })),
  drop: (missionId) =>
    set((now) => {
      const feeds = { ...now.feeds };
      delete feeds[missionId];
      return { feeds };
    }),
  set: (change) => set(change),
}));
