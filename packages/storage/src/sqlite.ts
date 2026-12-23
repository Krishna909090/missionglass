import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import type { AgentRadarEvent, AgentState, StoredEvent } from '@agentradar/event-protocol/core';
import {
  missionStatusFromEvent,
  stateFromEvent,
  type MissionStatus,
} from '@agentradar/mission-model';
import type {
  Alert,
  AlertCandidate,
  AlertStatus,
  AuditEntry,
  MissionAgent,
  MissionSummary,
  Project,
  ProjectSettings,
} from '@agentradar/shared';
import type { EventQuery, NewProject, Repository } from './repository';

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
    (SELECT COUNT(*) FROM agents g WHERE g.project_id = m.project_id AND g.mission_id = m.id) AS agent_count,
    (SELECT COUNT(*) FROM alerts a WHERE a.project_id = m.project_id AND a.mission_id = m.id AND a.status = 'open') AS alert_count
  FROM missions m`;

function searchText(event: AgentRadarEvent): string {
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

export class SqliteRepository implements Repository {
  private readonly db: DatabaseSync;
  private readonly statements = new Map<string, StatementSync>();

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
      throw new Error('This database was created by a newer version of AgentRadar.');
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

  insertEvents(events: AgentRadarEvent[]): { stored: StoredEvent[]; duplicates: number } {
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
  private applyToMission(event: AgentRadarEvent, receivedAt: string) {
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
    return rows.map((row) => ({
      ...(JSON.parse(String(row.body)) as AgentRadarEvent),
      receivedAt: String(row.received_at),
      seq: Number(row.seq),
    }));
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
      this.sql('SELECT * FROM agents WHERE project_id = ? AND mission_id = ?').all(
        projectId,
        missionId,
      ) as Row[]
    ).map((row) => ({
      id: String(row.id),
      name: String(row.name),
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
    this.transaction(() => this.db.exec('DELETE FROM projects; DELETE FROM audit_log;'));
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
