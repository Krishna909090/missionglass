import type { AgentRadarEvent, StoredEvent } from '@agentradar/event-protocol/core';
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

export interface EventQuery {
  projectId: string;
  missionId?: string;
  agentId?: string;
  types?: string[];
  text?: string;
  since?: string;
  until?: string;
  afterSeq?: number;
  /** "latest" returns the newest matches; both orders are returned oldest first. */
  take?: 'earliest' | 'latest';
  limit: number;
}

export interface NewProject {
  id: string;
  name: string;
  description: string;
  isDemo: boolean;
  key: { hash: string; prefix: string } | null;
  settings: ProjectSettings;
}

/** Storage boundary. The rest of the app never sees SQL, so a server database can replace it. */
export interface Repository {
  createProject(project: NewProject): Project;
  listProjects(): Project[];
  getProject(id: string): Project | null;
  findProjectByKeyHash(hash: string): Project | null;
  updateProject(
    id: string,
    changes: { name?: string; description?: string; settings?: ProjectSettings },
  ): Project | null;
  setProjectKey(id: string, key: { hash: string; prefix: string }): void;
  recordPing(id: string): void;
  deleteProject(id: string): boolean;

  /** Returns the stored events; ones whose id was already known come back in `duplicates`. */
  insertEvents(events: AgentRadarEvent[]): { stored: StoredEvent[]; duplicates: number };
  queryEvents(query: EventQuery): StoredEvent[];
  countEvents(projectId: string, missionId: string): number;

  listMissions(projectId: string, limit?: number): MissionSummary[];
  getMission(projectId: string, missionId: string): MissionSummary | null;
  listRunningMissions(): (MissionSummary & { lastReceivedAt: string })[];
  listMissionAgents(projectId: string, missionId: string): MissionAgent[];
  deleteMission(projectId: string, missionId: string): boolean;

  /** Creates or updates the alert for this key. Returns null when nothing changed. */
  recordAlert(
    projectId: string,
    missionId: string,
    candidate: AlertCandidate,
    cooldownSeconds: number,
  ): Alert | null;
  listAlerts(projectId?: string, missionId?: string): Alert[];
  updateAlert(id: string, changes: { status?: AlertStatus; note?: string }): Alert | null;

  audit(action: string, detail: string): void;
  listAudit(limit: number): AuditEntry[];

  /** Applies each project's retention period. Returns the ids of projects that lost events. */
  purgeExpired(now: Date): string[];
  deleteEverything(): void;
  stats(): { path: string; bytes: number; events: number };
  close(): void;
}
