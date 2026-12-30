import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { USER_ID } from '@missionglass/event-protocol/core';
import { ClaudeCodeWaits } from '../ClaudeCode';
import { useData, useNow } from '../data';
import { missionTitle, plural } from '../format';
import { useStill } from '../mission/network/useStill';
import { Segments } from '../ui';
import { ActivityFeed } from './ActivityFeed';
import { AgentPanel } from './AgentPanel';
import {
  buildCrew,
  currentMissions,
  matches,
  missionsToFollow,
  namesOf,
  needsAttention,
  onDuty,
  partnersOf,
  reportMission,
  reportRooms,
  silentMissions,
  type CrewMember,
  type Presence,
} from './crew';
import { CrewList } from './CrewList';
import { ROOMS, type HallId, type RoomId } from './departments';
import { Feeds } from './Feeds';
import { isActive } from './look';
import type { CameraOrder } from './scene/Camera';
import { useOffice, type OfficeView } from './store';
import { CommanderTag, Tag } from './Tags';
import './office.css';

/** The 3D libraries are large. They are loaded when someone looks at the office, and not before. */
const Scene = lazy(() => import('./scene/Scene'));

const NOBODY: readonly string[] = [];
/** With more agents than this, names appear when the camera comes closer. */
const CROWD = 24;

type Trouble = 'missing' | 'slow' | 'lost';
const TROUBLE: Record<Trouble, string> = {
  missing: 'This computer cannot draw the 3D office here, so the agents are shown as a list.',
  slow: 'Drawing the 3D office is slow on this computer, so the agents are shown as a list.',
  lost: 'The 3D office stopped drawing, so the agents are shown as a list.',
};

/** Names of programs that draw without a graphics card. Everything waits while they do. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|basic render|software/i;

let known: Trouble | null | undefined;
/** Asked once, because every answer costs one of the few drawing contexts that a window has. */
function troubleWith3D(): Trouble | null {
  if (known === undefined) {
    const context = document.createElement('canvas').getContext('webgl2');
    const info = context?.getExtension('WEBGL_debug_renderer_info');
    const drawnBy = info ? String(context!.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    known = !context ? 'missing' : SOFTWARE.test(drawnBy) ? 'slow' : null;
    context?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return known;
}
/** Whoever asks for the picture gets it, also where it is slow, and also the next time. */
function drawAnyway() {
  if (known === 'slow') known = null;
}

export function Office() {
  const { project, agents, missions, alerts, connection, claudeCodeHere, go } = useData();
  const office = useOffice();
  const { open, close, set, feeds, view, names, signs, presence, room, text, focus, tour } = office;
  const { offDuty } = office;
  const projectId = project!.id;
  const [trouble, setTrouble] = useState(troubleWith3D);
  const [order, setOrder] = useState<CameraOrder | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const tags = useRef(new Map<string, HTMLElement>());
  const page = useRef<HTMLDivElement>(null);
  const isWide = useIsWide(page);
  const still = useStill();
  const now = useNow(5000);

  useEffect(() => {
    open(projectId);
    return close;
  }, [projectId, open, close]);

  const silent = silentMissions(missions ?? [], now, project!.settings.monitor.stallSeconds);
  const silentKey = silent.join('\n');
  const own = useMemo(() => agents.filter((a) => a.projectId === projectId), [agents, projectId]);
  const ownAlerts = useMemo(
    () => alerts.filter((a) => a.projectId === projectId),
    [alerts, projectId],
  );
  // Every few seconds it is checked who went silent. Only a different answer changes the office.
  const everyone = useMemo(
    () =>
      buildCrew({
        agents: own,
        missions: missions ?? [],
        feeds,
        alerts: ownAlerts,
        silent: new Set(silentKey.split('\n')),
      }),
    [own, missions, feeds, ownAlerts, silentKey],
  );
  const current = currentMissions(missions ?? [], now);
  const currentIds = current.map((m) => m.id);
  // Whoever is looked at does not leave.
  const present = [
    ...onDuty(everyone, currentIds, feeds).map((m) => m.id),
    ...(office.selected ? [office.selected] : []),
  ];
  const presentKey = present.join('\n');
  const members = useMemo(() => {
    const ids = new Set(presentKey.split('\n'));
    return offDuty ? everyone : everyone.filter((m) => ids.has(m.id));
  }, [everyone, offDuty, presentKey]);
  const away = everyone.filter((m) => !present.includes(m.id));
  const shown = useMemo(
    () => members.filter((m) => matches(m, { presence, room, text })),
    [members, presence, room, text],
  );
  const shownIds = useMemo(() => new Set(shown.map((m) => m.id)), [shown]);
  const reports = useMemo(() => reportRooms(members, feeds), [members, feeds]);
  const known = useMemo(() => namesOf(own, feeds), [own, feeds]);
  const nameOf = useCallback((id: string) => known.get(id) ?? id, [known]);

  const selected = members.find((m) => m.id === office.selected) ?? null;
  // Their roles, and with them their rooms, are known from the events of their missions.
  const others = offDuty ? away.flatMap((m) => m.missionId ?? []) : [];
  const follow = missionsToFollow(currentIds, others, selected?.missionId ?? null);
  const followed = follow.flatMap((id) => missions?.find((m) => m.id === id) ?? []);
  const running = current.filter((m) => m.status === 'running').length;
  const mission = followed[0];
  const missionView = (mission && feeds[mission.id]?.view) ?? null;
  const waiting = members.filter((m) => m.look === 'blocked');
  const partners = selected?.missionId
    ? partnersOf(feeds[selected.missionId], selected.id)
    : NOBODY;

  const onSelect = useCallback((id: string | null) => set({ selected: id, tour: false }), [set]);
  const onRoom = useCallback(
    (id: RoomId | HallId) => set({ focus: id, selected: null, tour: false }),
    [set],
  );
  const onDrag = useCallback(() => set({ tour: false }), [set]);
  const onTrouble = useCallback((kind: 'slow' | 'lost') => setTrouble(kind), []);
  const showIn3D = () => {
    drawAnyway();
    setTrouble(null);
  };

  useEffect(() => {
    if (!office.selected) return;
    const leave = (event: KeyboardEvent) => event.key === 'Escape' && set({ selected: null });
    window.addEventListener('keydown', leave);
    return () => window.removeEventListener('keydown', leave);
  }, [office.selected, set]);

  // The panels lie over the picture, so the camera keeps to what is free of them.
  const isEmpty = everyone.length === 0;
  const inset = useMemo(() => {
    // Below an empty office stands how agents get there.
    const bottom = isEmpty ? 190 : isWide ? 40 : 30;
    return isWide ? { top: 120, right: 372, bottom } : { top: 0, right: 0, bottom };
  }, [isWide, isEmpty]);

  if (!missions)
    return (
      <div className="page" aria-busy>
        <p>Opening the headquarters…</p>
      </div>
    );

  const asList = view === 'list' || trouble !== null;
  const press = (kind: CameraOrder['kind']) =>
    setOrder((last) => ({ kind, count: (last?.count ?? 0) + 1 }));

  return (
    <div className="office" ref={page} data-view={asList ? 'list' : 'scene'} data-wide={isWide}>
      <Feeds key={projectId} ids={follow} missions={missions} />
      <div className="office-floor" data-names={names} data-signs={signs}>
        {asList ? (
          <CrewList members={shown} selected={office.selected} onSelect={onSelect} />
        ) : (
          <Boundary onError={() => setTrouble('lost')}>
            <Suspense fallback={<p className="hint opening">Opening the headquarters…</p>}>
              <Scene
                key={projectId}
                members={members}
                shown={shownIds}
                selected={office.selected}
                partners={partners}
                reports={reports}
                mission={reportMission({
                  id: mission?.id,
                  title: mission && missionTitle(mission),
                  status: missionView?.status ?? mission?.status ?? null,
                  view: missionView,
                  running,
                  members,
                })}
                missionStatus={missionView?.status ?? mission?.status ?? null}
                missionView={missionView}
                above={view === 'above'}
                room={focus ?? (room === 'all' ? null : room)}
                order={order}
                tour={tour}
                inset={inset}
                still={still}
                offline={connection !== 'live'}
                tags={tags}
                onSelect={onSelect}
                onHover={setHovered}
                onRoom={onRoom}
                onDrag={onDrag}
                onTrouble={onTrouble}
              />
            </Suspense>
            <ul
              className="office-tags"
              data-crowded={shown.length > CROWD}
              // The names lie over the picture, which would not notice the wheel below them.
              onWheel={(event) =>
                page.current
                  ?.querySelector('canvas')
                  ?.dispatchEvent(new WheelEvent('wheel', event.nativeEvent))
              }
            >
              {shown.map((m) => (
                <Tag
                  key={m.id}
                  member={m}
                  isSelected={m.id === office.selected}
                  isHovered={m.id === hovered}
                  tags={tags}
                  onSelect={onSelect}
                  onHover={setHovered}
                />
              ))}
              <CommanderTag
                id={USER_ID}
                waiting={waiting.length}
                tags={tags}
                onOpen={() => (waiting[0] ? onSelect(waiting[0].id) : onRoom('mission'))}
              />
            </ul>
            <div className="office-controls office-panel" role="group" aria-label="Camera">
              <button type="button" aria-label="Zoom in" onClick={() => press('in')}>
                +
              </button>
              <button type="button" aria-label="Zoom out" onClick={() => press('out')}>
                −
              </button>
              <button
                type="button"
                onClick={() => {
                  set({ focus: null, room: 'all', selected: null, tour: false });
                  press('reset');
                }}
              >
                Whole office
              </button>
              {!still && (
                <button
                  type="button"
                  aria-pressed={tour}
                  title="The camera visits the rooms in which somebody works"
                  onClick={() => set({ tour: !tour, selected: null, focus: null })}
                >
                  Cinematic
                </button>
              )}
            </div>
          </Boundary>
        )}
        {isEmpty ? (
          <Nobody waits={claudeCodeHere} onConnect={() => go({ page: 'connect' })} />
        ) : (
          shown.length === 0 && (
            <p className="hint nobody">
              {members.length === 0
                ? 'No agent has reported from this mission yet.'
                : 'No agent matches these filters.'}
            </p>
          )
        )}
      </div>

      <header className="office-panel">
        <div className="title">
          <h1>Agent Alliance</h1>
          <Counts members={members} />
          <div className="toggles">
            {away.length > 0 && (
              <Toggle
                title="Agents that take part in no current mission. The office grows when they are shown."
                isOn={offDuty}
                onChange={(value) => set({ offDuty: value })}
              >
                Off duty ({away.length})
              </Toggle>
            )}
            {!asList && (
              <>
                <Toggle isOn={names} onChange={(value) => set({ names: value })}>
                  Names
                </Toggle>
                <Toggle isOn={signs} onChange={(value) => set({ signs: value })}>
                  Status
                </Toggle>
              </>
            )}
          </div>
        </div>
        <div className="filters">
          <input
            type="search"
            aria-label="Search agents"
            placeholder="Search"
            title="Name, role, tool or id"
            value={text}
            onChange={(event) => set({ text: event.target.value })}
          />
          <Segments<Presence>
            label="Which agents"
            value={presence}
            onChange={(value) => set({ presence: value })}
            options={[
              ['all', 'All'],
              ['active', 'Active'],
              ['idle', 'Idle'],
              ['attention', 'Needs attention'],
            ]}
          />
          <select
            aria-label="Department"
            value={room}
            onChange={(event) =>
              set({ room: event.target.value as RoomId | 'all', focus: null, tour: false })
            }
          >
            <option value="all">Every department</option>
            {ROOMS.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <Segments<OfficeView>
            label="View"
            value={asList ? 'list' : view}
            onChange={(value) => {
              if (value !== 'list' && trouble !== 'missing') showIn3D();
              set({ view: value });
            }}
            options={[
              ['office', '3D'],
              ['above', 'From above'],
              ['list', 'List'],
            ]}
          />
        </div>
        {connection !== 'live' && (
          <p className="notice" role="status">
            Disconnected from the local server. This is the last known state.
          </p>
        )}
        {trouble && view !== 'list' && (
          <p className="notice">
            {TROUBLE[trouble]}{' '}
            {trouble !== 'missing' && (
              <button type="button" className="link" onClick={showIn3D}>
                Show it in 3D
              </button>
            )}
          </p>
        )}
      </header>

      {selected ? (
        <AgentPanel
          key={selected.id}
          member={selected}
          nameOf={nameOf}
          onClose={() => onSelect(null)}
        />
      ) : (
        <ActivityFeed followed={followed} running={running} alerts={ownAlerts} nameOf={nameOf} />
      )}
    </div>
  );
}

function Toggle({
  isOn,
  title,
  onChange,
  children,
}: {
  isOn: boolean;
  title?: string;
  onChange: (isOn: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="toggle" title={title}>
      <input type="checkbox" checked={isOn} onChange={(event) => onChange(event.target.checked)} />
      {children}
    </label>
  );
}

const WIDE = 1000;
/** Whether there is room for panels over the picture. In a narrow tab they stand below it. */
function useIsWide(ref: RefObject<HTMLElement | null>) {
  const [isWide, setIsWide] = useState(true);
  const loaded = useData().missions !== null;
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([entry]) => setIsWide(entry!.contentRect.width >= WIDE));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, loaded]);
  return isWide;
}

function Counts({ members }: { members: CrewMember[] }) {
  const active = members.filter((m) => isActive(m.look)).length;
  const attention = members.filter(needsAttention).length;
  return (
    <p className="office-counts">
      {[
        plural(members.length, 'agent'),
        `${active} active`,
        attention > 0 && `${attention} need${attention === 1 ? 's' : ''} attention`,
      ]
        .filter(Boolean)
        .join(' · ')}
    </p>
  );
}

function Nobody({ waits, onConnect }: { waits: boolean; onConnect: () => void }) {
  return (
    <div className="nobody office-panel">
      {waits ? (
        <ClaudeCodeWaits />
      ) : (
        <>
          <h2>Nobody is here yet</h2>
          <p>Every agent that sends events gets a desk. Nothing here is made up.</p>
          <button type="button" className="primary" onClick={onConnect}>
            Connect agents
          </button>
        </>
      )}
    </div>
  );
}

/** Without a picture, the list still works. */
class Boundary extends Component<{ onError: () => void; children: ReactNode }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override componentDidCatch() {
    this.props.onError();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}
