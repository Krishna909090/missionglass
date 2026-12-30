import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { StoredEvent } from '@missionglass/event-protocol/core';
import { byOccurrence } from '@missionglass/mission-model';
import type {
  AgentListing,
  Alert,
  MissionSummary,
  Project,
  SeenAgent,
  Team,
} from '@missionglass/shared';
import { api, paths, type Connection } from './api';

export type Page =
  | 'overview'
  | 'office'
  | 'missions'
  | 'mission'
  | 'agents'
  | 'agent'
  | 'teams'
  | 'alerts'
  | 'connect'
  | 'settings';
export interface Route {
  page: Page;
  projectId: string | null;
  missionId?: string;
  alertId?: string;
  /** The event to show in the mission. */
  eventId?: string;
  /** The part of the mission to begin with, if not the network. */
  tab?: 'timeline';
  agentId?: string;
  /** Opened by itself, so the next one that begins may take its place. */
  follow?: boolean;
}
/** Where someone waits for a mission, and where they do so before the first one. */
const WAITING = new Set<Page>(['connect']);
const EMPTY = new Set<Page>(['overview', 'missions', 'agents']);

export interface AppData {
  connection: Connection;
  projects: Project[] | null;
  project: Project | null;
  /** Whether Claude Code reports to this project from the folder that is open in the editor. */
  claudeCodeHere: boolean;
  missions: MissionSummary[] | null;
  alerts: Alert[];
  /** Every agent of every project: identities, agents seen in events, or both. */
  agents: AgentListing[];
  teams: Team[];
  route: Route;
  go: (route: Partial<Route> & { page: Page }) => void;
  refresh: () => Promise<void>;
  /** Keys are shown once, so they only live here until the window closes. */
  freshKeys: Record<string, string>;
  keepKey: (projectId: string, key: string) => void;
}

const Context = createContext<AppData | null>(null);
export const DataProvider = Context.Provider;
export function useData(): AppData {
  const data = useContext(Context);
  if (!data) throw new Error('DataProvider is missing');
  return data;
}

export function useConnection(): Connection {
  return useSyncExternalStore(api.onState, () => api.connection);
}
function useGeneration(): number {
  return useSyncExternalStore(api.onState, () => api.generation);
}

/**
 * Several loads can be under way at once, and a slow one may finish after a newer one. This tells
 * a load whether its answer is still the newest, so that old data never replaces new data.
 */
function inOrder() {
  let started = 0;
  let applied = 0;
  return () => {
    const mine = ++started;
    return () => {
      if (mine < applied) return false;
      applied = mine;
      return true;
    };
  };
}

/** Loads projects, missions and alerts, and keeps them current from the live connection. */
export function useAppData(): AppData {
  const connection = useConnection();
  const generation = useGeneration();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [missions, setMissions] = useState<{ projectId: string; list: MissionSummary[] } | null>(
    null,
  );
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [listings, setListings] = useState<AgentListing[]>([]);
  const [seen, setSeen] = useState<SeenAgent[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [route, setRoute] = useState<Route>({ page: 'office', projectId: null });
  const [freshKeys, setFreshKeys] = useState<Record<string, string>>({});
  const [claudeCode, setClaudeCode] = useState<string[]>([]);

  const project =
    projects?.find((p) => p.id === route.projectId) ??
    // Whoever opens the tab in a folder looks for the work in that folder.
    projects?.find((p) => claudeCode.includes(p.id)) ??
    projects?.find((p) => !p.isDemo) ??
    projects?.[0] ??
    null;
  const projectId = project?.id ?? null;

  const [order] = useState(() => ({
    refresh: inOrder(),
    workforce: inOrder(),
    missions: inOrder(),
  }));

  const refresh = useCallback(async () => {
    const isNewest = order.refresh();
    try {
      const [nextProjects, nextAlerts, nextSeen] = await Promise.all([
        api.get<Project[]>('/api/projects'),
        api.get<Alert[]>('/api/alerts'),
        api.get<SeenAgent[]>('/api/agents/seen'),
      ]);
      if (!isNewest()) return;
      setProjects(nextProjects);
      setAlerts(nextAlerts);
      setSeen(nextSeen);
    } catch {
      // The connection indicator already says so, and reconnecting loads everything again.
    }
  }, [order]);

  // Identities carry pictures, so they are only loaded again when one of them changed.
  const loadWorkforce = useCallback(async () => {
    const isNewest = order.workforce();
    try {
      const [nextListings, nextTeams] = await Promise.all([
        api.get<AgentListing[]>('/api/agents'),
        api.get<Team[]>('/api/teams'),
      ]);
      if (!isNewest()) return;
      setListings(nextListings);
      setTeams(nextTeams);
    } catch {
      // Same as above.
    }
  }, [order]);

  const loadMissions = useCallback(async () => {
    if (!projectId) return;
    const isNewest = order.missions();
    try {
      const list = await api.get<MissionSummary[]>(`${paths.project(projectId)}/missions`);
      if (isNewest()) setMissions({ projectId, list });
    } catch {
      // Same as above.
    }
  }, [projectId, order]);

  useEffect(() => {
    if (generation > 0) void refresh();
  }, [generation, refresh]);
  useEffect(() => {
    if (generation > 0) void loadWorkforce();
  }, [generation, loadWorkforce]);
  useEffect(() => {
    if (generation > 0) void loadMissions();
  }, [generation, loadMissions]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Counts per project change with every event. Reloading them twice a second is plenty.
    const refreshSoon = () => {
      timer ??= setTimeout(() => {
        timer = undefined;
        void refresh();
      }, 500);
    };
    const stop = api.onMessage((message) => {
      if (message.type === 'mission') {
        const { mission } = message;
        setMissions((current) => {
          if (!current || current.projectId !== mission.projectId) return current;
          const list = [mission, ...current.list.filter((m) => m.id !== mission.id)];
          list.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
          return { ...current, list };
        });
        refreshSoon();
      } else if (message.type === 'alert') {
        const { alert } = message;
        setAlerts((current) => [alert, ...current.filter((a) => a.id !== alert.id)]);
        refreshSoon();
      } else if (message.type === 'projects') {
        refreshSoon();
      } else if (message.type === 'workforce') {
        void loadWorkforce();
        void loadMissions();
      } else if (message.type === 'cleared') {
        void refresh();
        void loadWorkforce();
        void loadMissions();
      }
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [refresh, loadWorkforce, loadMissions]);

  // What was seen changes with every event, so it is laid over the identities here.
  const agents = useMemo(() => {
    const key = (a: { projectId: string; agentId: string }) => `${a.projectId}\n${a.agentId}`;
    const latest = new Map(seen.map((s) => [key(s), s]));
    const known = new Set(listings.map(key));
    return [
      ...listings.map((listing) => ({ ...listing, seen: latest.get(key(listing)) ?? null })),
      ...seen
        .filter((s) => !known.has(key(s)))
        .map((s) => ({
          projectId: s.projectId,
          agentId: s.agentId,
          identity: null,
          seen: s,
          teamIds: [],
        })),
    ];
  }, [listings, seen]);

  const shownProject = useRef(projectId);
  useEffect(() => {
    shownProject.current = projectId;
  });
  const go = useCallback((next: Partial<Route> & { page: Page }) => {
    // From here on the project stays, whatever other projects come or go.
    const shown = shownProject.current;
    setRoute((current) => ({ projectId: current.projectId ?? shown, ...next }));
  }, []);
  useEffect(() => window.missionglass.editor?.onClaudeCode(setClaudeCode), []);
  const latestMissions = useRef(missions);
  useEffect(() => {
    latestMissions.current = missions;
  });
  useEffect(
    () =>
      window.missionglass.editor?.onOpen((target) => {
        if (!target.follow) return go(target);
        const { projectId: shown, list = [] } = latestMissions.current ?? {};
        const isFirst =
          shown === target.projectId && list.every((mission) => mission.id === target.missionId);
        setRoute((current) =>
          current.follow ||
          WAITING.has(current.page) ||
          (isFirst && EMPTY.has(current.page)) ||
          // Nobody has chosen a project yet. The office of a chosen one stays open.
          (current.page === 'office' && !current.projectId)
            ? { projectId: current.projectId, ...target }
            : current,
        );
      }),
    [go],
  );
  const keepKey = useCallback(
    (id: string, key: string) => setFreshKeys((current) => ({ ...current, [id]: key })),
    [],
  );

  return {
    connection,
    projects,
    project,
    claudeCodeHere: projectId !== null && claudeCode.includes(projectId),
    missions: missions?.projectId === projectId ? missions.list : null,
    alerts,
    agents,
    teams,
    route,
    go,
    refresh,
    freshKeys,
    keepKey,
  };
}

export const MAX_EVENTS = 5000;
const PAGE = 1000;

export interface MissionEvents {
  /** In the order things happened. null while loading. */
  events: StoredEvent[] | null;
  /** True when the mission is too long to show whole and only its newest part is here. */
  partial: boolean;
  error: string | null;
}

/** All events of one mission: loaded once, then extended live. */
export function useMissionEvents(
  projectId: string,
  missionId: string,
  eventCount: number,
): MissionEvents {
  const generation = useGeneration();
  const [bySeq, setBySeq] = useState<ReadonlyMap<number, StoredEvent> | null>(null);
  const [partial, setPartial] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resets, setResets] = useState(0);
  const count = useRef(eventCount);
  useEffect(() => {
    count.current = eventCount;
  });

  useEffect(() => {
    if (generation === 0) return;
    let cancelled = false;
    const add = (events: StoredEvent[]) =>
      setBySeq((current) => {
        const next = new Map(current);
        for (const event of events) next.set(event.seq, event);
        return next;
      });
    // Subscribing before loading means nothing falls between the two. Doubles share a seq.
    const stop = api.onMessage((message) => {
      if (message.type === 'event') {
        const { event } = message;
        if (event.projectId === projectId && event.missionId === missionId) add([event]);
      } else if (message.type === 'cleared' && message.projectId === projectId) {
        setBySeq(null);
        setResets((n) => n + 1);
      }
    });
    const load = async () => {
      const base = `${paths.project(projectId)}/events?missionId=${encodeURIComponent(missionId)}&limit=${PAGE}`;
      try {
        if (count.current > MAX_EVENTS) {
          const latest = await api.get<StoredEvent[]>(`${base}&take=latest`);
          if (cancelled) return;
          setPartial(true);
          add(latest);
          return;
        }
        for (let after = 0; ;) {
          const page = await api.get<StoredEvent[]>(`${base}&after=${after}`);
          if (cancelled) return;
          add(page);
          if (page.length < PAGE) break;
          after = page.at(-1)!.seq;
        }
        setError(null);
      } catch (problem) {
        if (!cancelled) setError(problem instanceof Error ? problem.message : String(problem));
      }
    };
    void load();
    return () => {
      cancelled = true;
      stop();
    };
  }, [projectId, missionId, generation, resets]);

  const events = useMemo(() => (bySeq ? [...bySeq.values()].sort(byOccurrence) : null), [bySeq]);
  return { events, partial, error };
}

/** Re-renders on a timer, for text such as "3 minutes ago". */
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** The agents of one project by id, for showing names and avatars wherever an agent appears. */
export function useProjectAgents(projectId: string | undefined): ReadonlyMap<string, AgentListing> {
  const { agents } = useData();
  return useMemo(
    () => new Map(agents.filter((a) => a.projectId === projectId).map((a) => [a.agentId, a])),
    [agents, projectId],
  );
}
