import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import {
  USER_ID,
  type AgentState,
  type MissionglassEvent,
  type StoredEvent,
} from '@missionglass/event-protocol/core';
import {
  missionStatusFromEvent,
  stateFromEvent,
  type MissionStatus,
} from '@missionglass/mission-model';
import type {
  AgentDetails,
  AgentIdentity,
  Alert,
  AlertCandidate,
  AlertStatus,
  AuditEntry,
  CollaborationPair,
  MissionAgent,
  MissionSummary,
  Project,
  ProjectSettings,
  SeenAgent,
  Team,
  TeamMember,
} from '@missionglass/shared';
import type { EventQuery, NewAgent, NewProject, Repository, TeamContent } from './repository';

type Row = Record<string, SQLInputValue>;

/** Each entry upgrades the schema by one version. Only ever append. */
const MIGRATIONS = [
  `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    created_at TEXT NOT NULL,
    is_demo INTEGER NOT NULL,
    key_hash TEXT UNIQUE,
    key_prefix TEXT,
    settings TEXT NOT NULL,
    last_ping_at TEXT
  ) STRICT;

  CREATE TABLE missions (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    name TEXT,
    goal TEXT,
    status TEXT NOT NULL,
    status_at TEXT NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    last_event_at TEXT NOT NULL,
    last_received_at TEXT NOT NULL,
    PRIMARY KEY (project_id, id)
  ) STRICT;

  CREATE TABLE agents (
    project_id TEXT NOT NULL,
    mission_id TEXT NOT NULL,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    state TEXT NOT NULL,
    last_event_at TEXT NOT NULL,
    last_event_id TEXT NOT NULL,
    PRIMARY KEY (project_id, mission_id, id),
    FOREIGN KEY (project_id, mission_id) REFERENCES missions(project_id, id) ON DELETE CASCADE
  ) STRICT;

  CREATE TABLE events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL,
    mission_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    type TEXT NOT NULL,
    agent_id TEXT,
    receiver_agent_id TEXT,
    occurred_ms INTEGER NOT NULL,
    received_at TEXT NOT NULL,
    body TEXT NOT NULL,
    search_text TEXT NOT NULL,
    UNIQUE (project_id, event_id),
    FOREIGN KEY (project_id, mission_id) REFERENCES missions(project_id, id) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX events_by_mission ON events (project_id, mission_id, seq);
  CREATE INDEX events_by_received ON events (project_id, received_at);

  CREATE TABLE alerts (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    mission_id TEXT NOT NULL,
    dedupe_key TEXT NOT NULL,
    status TEXT NOT NULL,
    note TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    body TEXT NOT NULL,
    FOREIGN KEY (project_id, mission_id) REFERENCES missions(project_id, id) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX alerts_by_mission ON alerts (project_id, mission_id, dedupe_key);

  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    action TEXT NOT NULL,
    detail TEXT NOT NULL
  ) STRICT;
  `,
  `
  CREATE TABLE agent_identities (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL,
    name TEXT NOT NULL,
    is_sample INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    body TEXT NOT NULL,
    PRIMARY KEY (project_id, agent_id)
  ) STRICT;

  CREATE TABLE teams (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    is_sample INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    body TEXT NOT NULL
  ) STRICT;

  CREATE TABLE team_projects (
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    PRIMARY KEY (team_id, project_id)
  ) STRICT;

  CREATE TABLE team_members (
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    PRIMARY KEY (team_id, project_id, agent_id),
    FOREIGN KEY (project_id, agent_id) REFERENCES agent_identities(project_id, agent_id)
      ON DELETE CASCADE ON UPDATE CASCADE
  ) STRICT;
  CREATE INDEX team_members_by_agent ON team_members (project_id, agent_id);

  CREATE TABLE mission_teams (
    project_id TEXT NOT NULL,
    mission_id TEXT NOT NULL,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    PRIMARY KEY (project_id, mission_id),
    FOREIGN KEY (project_id, mission_id) REFERENCES missions(project_id, id) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX mission_teams_by_team ON mission_teams (team_id);

  CREATE INDEX events_by_agent ON events (project_id, agent_id, seq);
  CREATE INDEX events_by_receiver ON events (project_id, receiver_agent_id, seq);
  `,
];

const PROJECT_SELECT = `
  SELECT p.*,
    (SELECT MAX(last_received_at) FROM missions m WHERE m.project_id = p.id) AS last_event_at,
    (SELECT COUNT(*) FROM missions m WHERE m.project_id = p.id) AS mission_count,
    (SELECT COUNT(*) FROM events e WHERE e.project_id = p.id) AS event_count,
    (SELECT COUNT(*) FROM alerts a WHERE a.project_id = p.id AND a.status = 'open') AS alert_count
  FROM projects p`;

const MISSION_SELECT = `
  SELECT m.*,
    (SELECT COUNT(*) FROM events e WHERE e.project_id = m.project_id AND e.mission_id = m.id) AS event_count,
    (SELECT COUNT(*) FROM agents g WHERE g.project_id = m.project_id AND g.mission_id = m.id AND g.id <> '${USER_ID}') AS agent_count,
    (SELECT COUNT(*) FROM alerts a WHERE a.project_id = m.project_id AND a.mission_id = m.id AND a.status = 'open') AS alert_count,
    (SELECT team_id FROM mission_teams t WHERE t.project_id = m.project_id AND t.mission_id = m.id) AS team_id
  FROM missions m`;

function searchText(event: MissionglassEvent): string {
  const p = event.payload;
  return [
    event.agentId,
    event.receiverAgentId,
    event.eventType,
    p?.agentName,
    p?.goal,
    p?.message,
    p?.toolName,
    p?.error?.code,
    p?.error?.message,
    p?.toolInput === undefined ? '' : JSON.stringify(p.toolInput),
    p?.toolOutput === undefined ? '' : JSON.stringify(p.toolOutput),
  ]
    .filter(Boolean)
    .join('\n')
    .toLowerCase();
}

const toEvent = (row: Row): StoredEvent => ({
  ...(JSON.parse(String(row.body)) as MissionglassEvent),
  receivedAt: String(row.received_at),
  seq: Number(row.seq),
});

export class SqliteRepository implements Repository {
  private readonly db: DatabaseSync;
  private readonly statements = new Map<string, StatementSync>();
  private dataVersion: number | null = null;

  /** Pass ":memory:" for a database that disappears when closed. */
  constructor(private readonly path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    if (path !== ':memory:') chmodSync(path, 0o600);
    // secure_delete overwrites deleted rows, so "delete" does not leave text behind in the file.
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA secure_delete = ON;
      PRAGMA busy_timeout = 3000;
    `);
    this.migrate();
  }

  private migrate() {
    const { user_version: current } = this.db.prepare('PRAGMA user_version').get() as {
      user_version: number;
    };
    if (current > MIGRATIONS.length)
      throw new Error('This database was created by a newer version of Missionglass.');
    for (let version = current; version < MIGRATIONS.length; version++) {
      this.transaction(() => {
        this.db.exec(MIGRATIONS[version]!);
        this.db.exec(`PRAGMA user_version = ${version + 1}`);
      });
    }
  }

  private sql(text: string): StatementSync {
    let statement = this.statements.get(text);
    if (!statement) this.statements.set(text, (statement = this.db.prepare(text)));
    return statement;
  }

  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private toProject = (row: Row): Project => ({
    id: String(row.id),
    name: String(row.name),
    description: String(row.description),
    createdAt: String(row.created_at),
    isDemo: row.is_demo === 1,
    keyPrefix: row.key_prefix as string | null,
    settings: JSON.parse(String(row.settings)) as ProjectSettings,
    lastEventAt: row.last_event_at as string | null,
    lastPingAt: row.last_ping_at as string | null,
    missionCount: Number(row.mission_count),
    eventCount: Number(row.event_count),
    openAlertCount: Number(row.alert_count),
  });

  private toMission = (row: Row): MissionSummary & { lastReceivedAt: string } => ({
    projectId: String(row.project_id),
    id: String(row.id),
    name: row.name as string | null,
    goal: row.goal as string | null,
    teamId: row.team_id as string | null,
    status: row.status as MissionStatus,
    startedAt: String(row.started_at),
    endedAt: row.ended_at as string | null,
    lastEventAt: String(row.last_event_at),
    lastReceivedAt: String(row.last_received_at),
    eventCount: Number(row.event_count),
    agentCount: Number(row.agent_count),
    openAlertCount: Number(row.alert_count),
  });

  private toAlert = (row: Row): Alert => ({
    ...(JSON.parse(String(row.body)) as AlertCandidate),
    id: String(row.id),
    projectId: String(row.project_id),
    missionId: String(row.mission_id),
    status: row.status as AlertStatus,
    note: String(row.note),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  });

  createProject(p: NewProject): Project {
    this.sql(
      `INSERT INTO projects (id, name, description, created_at, is_demo, key_hash, key_prefix, settings)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      p.id,
      p.name,
      p.description,
      new Date().toISOString(),
      p.isDemo ? 1 : 0,
      p.key?.hash ?? null,
      p.key?.prefix ?? null,
      JSON.stringify(p.settings),
    );
    return this.getProject(p.id)!;
  }

  listProjects(): Project[] {
    return (this.sql(`${PROJECT_SELECT} ORDER BY p.created_at`).all() as Row[]).map(this.toProject);
  }

  getProject(id: string): Project | null {
    const row = this.sql(`${PROJECT_SELECT} WHERE p.id = ?`).get(id) as Row | undefined;
    return row ? this.toProject(row) : null;
  }

  findProjectByKeyHash(hash: string): Project | null {
    const row = this.sql('SELECT id FROM projects WHERE key_hash = ?').get(hash) as Row | undefined;
    return row ? this.getProject(String(row.id)) : null;
  }

  updateProject(
    id: string,
    changes: { name?: string; description?: string; settings?: ProjectSettings },
  ): Project | null {
    this.sql(
      `UPDATE projects SET name = COALESCE(?, name), description = COALESCE(?, description),
         settings = COALESCE(?, settings) WHERE id = ?`,
    ).run(
      changes.name ?? null,
      changes.description ?? null,
      changes.settings ? JSON.stringify(changes.settings) : null,
      id,
    );
    return this.getProject(id);
  }

  setProjectKey(id: string, key: { hash: string; prefix: string }): void {
    this.sql('UPDATE projects SET key_hash = ?, key_prefix = ? WHERE id = ?').run(
      key.hash,
      key.prefix,
      id,
    );
  }

  recordPing(id: string): void {
    this.sql('UPDATE projects SET last_ping_at = ? WHERE id = ?').run(new Date().toISOString(), id);
  }

  deleteProject(id: string): boolean {
    const { changes } = this.sql('DELETE FROM projects WHERE id = ?').run(id);
    this.checkpoint();
    return changes > 0;
  }

  insertEvents(events: MissionglassEvent[]): { stored: StoredEvent[]; duplicates: number } {
    const stored: StoredEvent[] = [];
    let duplicates = 0;
    this.transaction(() => {
      for (const event of events) {
        const known = this.sql('SELECT 1 FROM events WHERE project_id = ? AND event_id = ?').get(
          event.projectId,
          event.eventId,
        );
        if (known) {
          duplicates++;
          continue;
        }
        const receivedAt = new Date().toISOString();
        this.applyToMission(event, receivedAt);
        const { lastInsertRowid } = this.sql(
          `INSERT INTO events (project_id, mission_id, event_id, type, agent_id, receiver_agent_id,
             occurred_ms, received_at, body, search_text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          event.projectId,
          event.missionId,
          event.eventId,
          event.eventType,
          event.agentId ?? null,
          event.receiverAgentId ?? null,
          Date.parse(event.occurredAt),
          receivedAt,
          JSON.stringify(event),
          searchText(event),
        );
        stored.push({ ...event, receivedAt, seq: Number(lastInsertRowid) });
      }
    });
    return { stored, duplicates };
  }

  /** Events can arrive late, so a status only changes when the event is not older than it. */
  private applyToMission(event: MissionglassEvent, receivedAt: string) {
    const at = new Date(event.occurredAt).toISOString();
    const status = missionStatusFromEvent(event);
    this.sql(
      `INSERT INTO missions (project_id, id, status, status_at, started_at, last_event_at, last_received_at)
       VALUES (?, ?, 'running', ?, ?, ?, ?)
       ON CONFLICT (project_id, id) DO UPDATE SET
         started_at = MIN(started_at, excluded.started_at),
         last_event_at = MAX(last_event_at, excluded.last_event_at),
         last_received_at = excluded.last_received_at`,
    ).run(event.projectId, event.missionId, at, at, at, receivedAt);
    if (event.eventType === 'mission.started') {
      this.sql('UPDATE missions SET goal = ?, name = ? WHERE project_id = ? AND id = ?').run(
        event.payload?.goal ?? null,
        event.payload?.missionName ?? null,
        event.projectId,
        event.missionId,
      );
    }
    if (status) {
      this.sql(
        `UPDATE missions SET status = ?, status_at = ?, ended_at = ?
         WHERE project_id = ? AND id = ? AND status_at <= ?`,
      ).run(status, at, status === 'running' ? null : at, event.projectId, event.missionId, at);
    }
    const agent = (id: string, state: AgentState | null, name: string | null) =>
      this.sql(
        `INSERT INTO agents (project_id, mission_id, id, name, state, last_event_at, last_event_id)
         VALUES (:project, :mission, :id, COALESCE(:name, :id), COALESCE(:state, 'unknown'), :at, :event)
         ON CONFLICT (project_id, mission_id, id) DO UPDATE SET
           name = COALESCE(:name, name),
           state = CASE WHEN :at >= last_event_at THEN COALESCE(:state, state) ELSE state END,
           last_event_id = CASE WHEN :at >= last_event_at THEN :event ELSE last_event_id END,
           last_event_at = MAX(last_event_at, :at)`,
      ).run({
        project: event.projectId,
        mission: event.missionId,
        id,
        name,
        state,
        at,
        event: event.eventId,
      });
    if (event.agentId)
      agent(event.agentId, stateFromEvent(event), event.payload?.agentName ?? null);
    // Being written to says nothing about what the receiver is doing.
    if (event.receiverAgentId)
      this.sql(
        `INSERT OR IGNORE INTO agents (project_id, mission_id, id, name, state, last_event_at, last_event_id)
         VALUES (:project, :mission, :id, :id, 'unknown', :at, :event)`,
      ).run({
        project: event.projectId,
        mission: event.missionId,
        id: event.receiverAgentId,
        at,
        event: event.eventId,
      });
  }

  queryEvents(q: EventQuery): StoredEvent[] {
    const where = ['project_id = ?'];
    const values: SQLInputValue[] = [q.projectId];
    const filter = (clause: string, ...params: SQLInputValue[]) => {
      where.push(clause);
      values.push(...params);
    };
    if (q.missionId) filter('mission_id = ?', q.missionId);
    if (q.agentId) filter('(agent_id = ? OR receiver_agent_id = ?)', q.agentId, q.agentId);
    if (q.types?.length) filter(`type IN (${q.types.map(() => '?').join(', ')})`, ...q.types);
    if (q.text) filter('instr(search_text, ?) > 0', q.text.toLowerCase());
    if (q.since) filter('occurred_ms >= ?', Date.parse(q.since));
    if (q.until) filter('occurred_ms <= ?', Date.parse(q.until));
    if (q.afterSeq !== undefined) filter('seq > ?', q.afterSeq);
    const latest = q.take === 'latest';
    // Not cached: the text varies with the filters.
    const rows = this.db
      .prepare(
        `SELECT seq, received_at, body FROM events WHERE ${where.join(' AND ')}
         ORDER BY seq ${latest ? 'DESC' : 'ASC'} LIMIT ?`,
      )
      .all(...values, q.limit) as Row[];
    if (latest) rows.reverse();
    return rows.map(toEvent);
  }

  listEventsAfter(seq: number, limit: number): StoredEvent[] {
    const rows = this.sql(
      'SELECT seq, received_at, body FROM events WHERE seq > ? ORDER BY seq LIMIT ?',
    ).all(seq, limit) as Row[];
    return rows.map(toEvent);
  }

  lastSeq(): number {
    return Number((this.sql('SELECT MAX(seq) AS seq FROM events').get() as Row).seq ?? 0);
  }

  changedElsewhere(): boolean {
    // SQLite changes this number for one connection when any other connection commits.
    const { data_version: version } = this.sql('PRAGMA data_version').get() as Row;
    const changed = this.dataVersion !== null && this.dataVersion !== version;
    this.dataVersion = Number(version);
    return changed;
  }

  countEvents(projectId: string, missionId: string): number {
    const row = this.sql(
      'SELECT COUNT(*) AS n FROM events WHERE project_id = ? AND mission_id = ?',
    ).get(projectId, missionId) as Row;
    return Number(row.n);
  }

  listMissions(projectId: string, limit = 200): MissionSummary[] {
    return (
      this.sql(`${MISSION_SELECT} WHERE m.project_id = ? ORDER BY m.started_at DESC LIMIT ?`).all(
        projectId,
        limit,
      ) as Row[]
    ).map(this.toMission);
  }

  getMission(projectId: string, missionId: string): MissionSummary | null {
    const row = this.sql(`${MISSION_SELECT} WHERE m.project_id = ? AND m.id = ?`).get(
      projectId,
      missionId,
    ) as Row | undefined;
    return row ? this.toMission(row) : null;
  }

  listRunningMissions(): (MissionSummary & { lastReceivedAt: string })[] {
    return (
      this.sql(
        `${MISSION_SELECT} WHERE m.status = 'running' ORDER BY m.last_received_at DESC LIMIT 200`,
      ).all() as Row[]
    ).map(this.toMission);
  }

  listMissionAgents(projectId: string, missionId: string): MissionAgent[] {
    return (
      this.sql(
        `SELECT g.*, i.name AS identity_name FROM agents g
         LEFT JOIN agent_identities i ON i.project_id = g.project_id AND i.agent_id = g.id
         WHERE g.project_id = ? AND g.mission_id = ?`,
      ).all(projectId, missionId) as Row[]
    ).map((row) => ({
      id: String(row.id),
      name: String(row.identity_name ?? row.name),
      state: row.state as AgentState,
      lastEventAt: String(row.last_event_at),
      lastEventId: String(row.last_event_id),
    }));
  }

  deleteMission(projectId: string, missionId: string): boolean {
    const { changes } = this.sql('DELETE FROM missions WHERE project_id = ? AND id = ?').run(
      projectId,
      missionId,
    );
    this.checkpoint();
    return changes > 0;
  }

  private toAgent = (row: Row): AgentIdentity => ({
    ...(JSON.parse(String(row.body)) as AgentDetails),
    projectId: String(row.project_id),
    agentId: String(row.agent_id),
    name: String(row.name),
    isSample: row.is_sample === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  });

  createAgent(agent: NewAgent): AgentIdentity | null {
    const now = new Date().toISOString();
    const { changes } = this.sql(
      `INSERT OR IGNORE INTO agent_identities
         (project_id, agent_id, name, is_sample, created_at, updated_at, body)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      agent.projectId,
      agent.agentId,
      agent.name,
      agent.isSample ? 1 : 0,
      now,
      now,
      JSON.stringify(agent.details),
    );
    return changes > 0 ? this.getAgent(agent.projectId, agent.agentId) : null;
  }

  listAgents(projectId?: string): AgentIdentity[] {
    return (
      this.sql(
        `SELECT * FROM agent_identities WHERE (:project IS NULL OR project_id = :project)
         ORDER BY name COLLATE NOCASE, agent_id`,
      ).all({ project: projectId ?? null }) as Row[]
    ).map(this.toAgent);
  }

  getAgent(projectId: string, agentId: string): AgentIdentity | null {
    const row = this.sql(
      'SELECT * FROM agent_identities WHERE project_id = ? AND agent_id = ?',
    ).get(projectId, agentId) as Row | undefined;
    return row ? this.toAgent(row) : null;
  }

  updateAgent(
    projectId: string,
    agentId: string,
    changes: { agentId?: string; name?: string; details?: AgentDetails },
  ): AgentIdentity | null | 'taken' {
    const nextId = changes.agentId ?? agentId;
    return this.transaction(() => {
      if (!this.getAgent(projectId, agentId)) return null;
      if (nextId !== agentId && this.getAgent(projectId, nextId)) return 'taken';
      // Team memberships follow the new id, because their foreign key cascades on update.
      this.sql(
        `UPDATE agent_identities SET agent_id = :next, name = COALESCE(:name, name),
           body = COALESCE(:body, body), updated_at = :now
         WHERE project_id = :project AND agent_id = :agent`,
      ).run({
        project: projectId,
        agent: agentId,
        next: nextId,
        name: changes.name ?? null,
        body: changes.details ? JSON.stringify(changes.details) : null,
        now: new Date().toISOString(),
      });
      return this.getAgent(projectId, nextId);
    });
  }

  deleteAgent(projectId: string, agentId: string): boolean {
    const { changes } = this.sql(
      'DELETE FROM agent_identities WHERE project_id = ? AND agent_id = ?',
    ).run(projectId, agentId);
    this.checkpoint();
    return changes > 0;
  }

  listSeenAgents(projectId?: string): SeenAgent[] {
    return (
      this.sql(
        `SELECT g.project_id, g.id, g.name, g.state, g.last_event_at, g.mission_id,
           m.name AS mission_name, m.status AS mission_status,
           (SELECT COUNT(*) FROM agents c WHERE c.project_id = g.project_id AND c.id = g.id)
             AS mission_count
         FROM agents g
         JOIN missions m ON m.project_id = g.project_id AND m.id = g.mission_id
         WHERE (:project IS NULL OR g.project_id = :project) AND g.id <> '${USER_ID}'
           AND NOT EXISTS (
             SELECT 1 FROM agents x WHERE x.project_id = g.project_id AND x.id = g.id
               AND (x.last_event_at > g.last_event_at
                 OR (x.last_event_at = g.last_event_at AND x.mission_id > g.mission_id)))
         ORDER BY g.last_event_at DESC`,
      ).all({ project: projectId ?? null }) as Row[]
    ).map((row) => ({
      projectId: String(row.project_id),
      agentId: String(row.id),
      reportedName: String(row.name),
      state: row.state as AgentState,
      lastEventAt: String(row.last_event_at),
      missionId: String(row.mission_id),
      missionName: row.mission_name as string | null,
      missionStatus: row.mission_status as MissionStatus,
      missionCount: Number(row.mission_count),
    }));
  }

  listCollaboration(projectId: string): CollaborationPair[] {
    return (
      this.sql(
        `SELECT agent_id, receiver_agent_id,
           SUM(type = 'agent.message.sent') AS messages, SUM(type = 'agent.handoff') AS handoffs,
           COUNT(DISTINCT mission_id) AS missions, MAX(occurred_ms) AS last_ms
         FROM events
         WHERE project_id = ? AND type IN ('agent.message.sent', 'agent.handoff')
           AND agent_id IS NOT NULL AND receiver_agent_id IS NOT NULL
         GROUP BY agent_id, receiver_agent_id`,
      ).all(projectId) as Row[]
    ).map((row) => ({
      from: String(row.agent_id),
      to: String(row.receiver_agent_id),
      messages: Number(row.messages),
      handoffs: Number(row.handoffs),
      missions: Number(row.missions),
      lastAt: new Date(Number(row.last_ms)).toISOString(),
    }));
  }

  private toTeam = (row: Row): Team => {
    const id = String(row.id);
    const members = this.sql(
      'SELECT project_id, agent_id FROM team_members WHERE team_id = ? ORDER BY project_id, agent_id',
    ).all(id) as Row[];
    const projects = this.sql(
      'SELECT project_id FROM team_projects WHERE team_id = ? ORDER BY project_id',
    ).all(id) as Row[];
    const missions = this.sql(
      'SELECT project_id, mission_id FROM mission_teams WHERE team_id = ? ORDER BY project_id, mission_id',
    ).all(id) as Row[];
    return {
      ...(JSON.parse(String(row.body)) as Omit<TeamContent, 'name' | 'projectIds' | 'members'>),
      id,
      name: String(row.name),
      isSample: row.is_sample === 1,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      projectIds: projects.map((p) => String(p.project_id)),
      members: members.map((m) => ({
        projectId: String(m.project_id),
        agentId: String(m.agent_id),
      })),
      missions: missions.map((m) => ({
        projectId: String(m.project_id),
        missionId: String(m.mission_id),
      })),
    };
  };

  private linkTeam(id: string, projectIds?: string[], members?: TeamMember[]) {
    if (projectIds) {
      this.sql('DELETE FROM team_projects WHERE team_id = ?').run(id);
      for (const projectId of projectIds)
        this.sql('INSERT INTO team_projects (team_id, project_id) VALUES (?, ?)').run(
          id,
          projectId,
        );
    }
    if (members) {
      this.sql('DELETE FROM team_members WHERE team_id = ?').run(id);
      for (const member of members)
        this.sql('INSERT INTO team_members (team_id, project_id, agent_id) VALUES (?, ?, ?)').run(
          id,
          member.projectId,
          member.agentId,
        );
    }
  }

  createTeam(team: TeamContent, isSample: boolean): Team {
    const id = randomUUID();
    const now = new Date().toISOString();
    const { name, projectIds, members, ...body } = team;
    this.transaction(() => {
      this.sql(
        `INSERT INTO teams (id, name, is_sample, created_at, updated_at, body)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(id, name, isSample ? 1 : 0, now, now, JSON.stringify(body));
      this.linkTeam(id, projectIds, members);
    });
    return this.getTeam(id)!;
  }

  listTeams(): Team[] {
    return (this.sql('SELECT * FROM teams ORDER BY name COLLATE NOCASE, id').all() as Row[]).map(
      this.toTeam,
    );
  }

  getTeam(id: string): Team | null {
    const row = this.sql('SELECT * FROM teams WHERE id = ?').get(id) as Row | undefined;
    return row ? this.toTeam(row) : null;
  }

  updateTeam(id: string, changes: Partial<TeamContent>): Team | null {
    return this.transaction(() => {
      const current = this.getTeam(id);
      if (!current) return null;
      const { name, projectIds, members, ...rest } = changes;
      const body = {
        department: current.department,
        description: current.description,
        responsibilities: current.responsibilities,
        missionTypes: current.missionTypes,
        color: current.color,
      };
      this.sql('UPDATE teams SET name = ?, body = ?, updated_at = ? WHERE id = ?').run(
        name ?? current.name,
        JSON.stringify({ ...body, ...rest }),
        new Date().toISOString(),
        id,
      );
      this.linkTeam(id, projectIds, members);
      return this.getTeam(id);
    });
  }

  deleteTeam(id: string): boolean {
    const { changes } = this.sql('DELETE FROM teams WHERE id = ?').run(id);
    this.checkpoint();
    return changes > 0;
  }

  deleteSampleTeams(): void {
    this.sql('DELETE FROM teams WHERE is_sample = 1').run();
  }

  assignMission(projectId: string, missionId: string, teamId: string | null): boolean {
    if (!this.getMission(projectId, missionId)) return false;
    if (teamId === null)
      this.sql('DELETE FROM mission_teams WHERE project_id = ? AND mission_id = ?').run(
        projectId,
        missionId,
      );
    else
      this.sql(
        `INSERT INTO mission_teams (project_id, mission_id, team_id) VALUES (:project, :mission, :team)
         ON CONFLICT (project_id, mission_id) DO UPDATE SET team_id = :team`,
      ).run({ project: projectId, mission: missionId, team: teamId });
    return true;
  }

  listMembersOf(projectId: string, agentId: string): string[] {
    return (
      this.sql('SELECT team_id FROM team_members WHERE project_id = ? AND agent_id = ?').all(
        projectId,
        agentId,
      ) as Row[]
    ).map((row) => String(row.team_id));
  }

  recordAlert(
    projectId: string,
    missionId: string,
    candidate: AlertCandidate,
    cooldownSeconds: number,
  ): Alert | null {
    const now = new Date();
    const row = this.sql(
      `SELECT * FROM alerts WHERE project_id = ? AND mission_id = ? AND dedupe_key = ?
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    ).get(projectId, missionId, candidate.dedupeKey) as Row | undefined;
    if (row) {
      const existing = this.toAlert(row);
      if (existing.evidence.at(-1) === candidate.evidence.at(-1)) return null;
      if (existing.status !== 'dismissed') {
        this.sql('UPDATE alerts SET body = ?, updated_at = ? WHERE id = ?').run(
          JSON.stringify(candidate),
          now.toISOString(),
          existing.id,
        );
        return this.getAlert(existing.id);
      }
      if (now.getTime() - Date.parse(existing.updatedAt) < cooldownSeconds * 1000) return null;
    }
    const id = randomUUID();
    this.sql(
      `INSERT INTO alerts (id, project_id, mission_id, dedupe_key, status, note, created_at, updated_at, body)
       VALUES (?, ?, ?, ?, 'open', '', ?, ?, ?)`,
    ).run(
      id,
      projectId,
      missionId,
      candidate.dedupeKey,
      now.toISOString(),
      now.toISOString(),
      JSON.stringify(candidate),
    );
    return this.getAlert(id);
  }

  private getAlert(id: string): Alert | null {
    const row = this.sql('SELECT * FROM alerts WHERE id = ?').get(id) as Row | undefined;
    return row ? this.toAlert(row) : null;
  }

  listAlerts(projectId?: string, missionId?: string): Alert[] {
    return (
      this.sql(
        `SELECT * FROM alerts WHERE (:project IS NULL OR project_id = :project) AND (:mission IS NULL OR mission_id = :mission)
         ORDER BY updated_at DESC, rowid DESC LIMIT 500`,
      ).all({ project: projectId ?? null, mission: missionId ?? null }) as Row[]
    ).map(this.toAlert);
  }

  updateAlert(id: string, changes: { status?: AlertStatus; note?: string }): Alert | null {
    this.sql(
      `UPDATE alerts SET status = COALESCE(?, status), note = COALESCE(?, note), updated_at = ?
       WHERE id = ?`,
    ).run(changes.status ?? null, changes.note ?? null, new Date().toISOString(), id);
    return this.getAlert(id);
  }

  audit(action: string, detail: string): void {
    this.sql('INSERT INTO audit_log (at, action, detail) VALUES (?, ?, ?)').run(
      new Date().toISOString(),
      action,
      detail,
    );
  }

  listAudit(limit: number): AuditEntry[] {
    return this.sql('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(
      limit,
    ) as unknown as AuditEntry[];
  }

  purgeExpired(now: Date): string[] {
    const affected = new Set<string>();
    for (const project of this.listProjects()) {
      const { retentionDays } = project.settings;
      if (retentionDays === null) continue;
      const cutoff = new Date(now.getTime() - retentionDays * 86_400_000).toISOString();
      this.transaction(() => {
        const events = this.sql('DELETE FROM events WHERE project_id = ? AND received_at < ?').run(
          project.id,
          cutoff,
        );
        // A mission left with no events holds only its goal and alerts, which are content too.
        const missions = this.sql(
          `DELETE FROM missions WHERE project_id = :project AND NOT EXISTS (
             SELECT 1 FROM events e WHERE e.project_id = :project AND e.mission_id = missions.id)`,
        ).run({ project: project.id });
        if (Number(events.changes) + Number(missions.changes) > 0) affected.add(project.id);
      });
    }
    if (affected.size > 0) this.checkpoint();
    return [...affected];
  }

  deleteEverything(): void {
    this.transaction(() =>
      this.db.exec('DELETE FROM projects; DELETE FROM teams; DELETE FROM audit_log;'),
    );
    this.checkpoint();
    this.db.exec('VACUUM');
    this.checkpoint();
  }

  /** Moves the write-ahead log into the database, so deleted rows do not survive in it. */
  private checkpoint() {
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }

  stats(): { path: string; bytes: number; events: number } {
    let bytes = 0;
    if (this.path !== ':memory:')
      for (const suffix of ['', '-wal', '-shm'])
        bytes += statSync(this.path + suffix, { throwIfNoEntry: false })?.size ?? 0;
    const row = this.sql('SELECT COUNT(*) AS n FROM events').get() as Row;
    return { path: this.path, bytes, events: Number(row.n) };
  }

  close(): void {
    this.statements.clear();
    this.db.close();
  }
}
