import type { MissionglassEvent, StoredEvent } from '@missionglass/event-protocol/core';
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
} from '@missionglass/shared';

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

export interface NewAgent {
  projectId: string;
  agentId: string;
  name: string;
  details: AgentDetails;
  isSample: boolean;
}

/** What a team is made of, apart from its id and dates. */
export type TeamContent = Omit<Team, 'id' | 'isSample' | 'createdAt' | 'updatedAt' | 'missions'>;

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
  insertEvents(events: MissionglassEvent[]): { stored: StoredEvent[]; duplicates: number };
  queryEvents(query: EventQuery): StoredEvent[];
  countEvents(projectId: string, missionId: string): number;
  /** Events of every project stored after this position, in the order they were stored. */
  listEventsAfter(seq: number, limit: number): StoredEvent[];
  /** The position of the newest event, or 0 when there is none. */
  lastSeq(): number;
  /** Whether another process has written to this database since the last call. */
  changedElsewhere(): boolean;

  listMissions(projectId: string, limit?: number): MissionSummary[];
  getMission(projectId: string, missionId: string): MissionSummary | null;
  listRunningMissions(): (MissionSummary & { lastReceivedAt: string })[];
  /** An agent with an identity is listed under the name of that identity. */
  listMissionAgents(projectId: string, missionId: string): MissionAgent[];
  deleteMission(projectId: string, missionId: string): boolean;

  /** Returns null when the project already has an identity for this agent id. */
  createAgent(agent: NewAgent): AgentIdentity | null;
  /** All identities, or those of one project. */
  listAgents(projectId?: string): AgentIdentity[];
  getAgent(projectId: string, agentId: string): AgentIdentity | null;
  /**
   * `agentId` moves the identity, and its team memberships, to another agent id. Returns null when
   * there is no such identity, and "taken" when the new id already has one.
   */
  updateAgent(
    projectId: string,
    agentId: string,
    changes: { agentId?: string; name?: string; details?: AgentDetails },
  ): AgentIdentity | null | 'taken';
  deleteAgent(projectId: string, agentId: string): boolean;
  /** Every agent id that appears in stored events, with where it was seen last. */
  listSeenAgents(projectId?: string): SeenAgent[];
  /** Who wrote or handed work to whom in a project, counted over all stored missions. */
  listCollaboration(projectId: string): CollaborationPair[];

  createTeam(team: TeamContent, isSample: boolean): Team;
  listTeams(): Team[];
  getTeam(id: string): Team | null;
  updateTeam(id: string, changes: Partial<TeamContent>): Team | null;
  deleteTeam(id: string): boolean;
  deleteSampleTeams(): void;
  /** null takes the mission away from its team. Returns false when the mission does not exist. */
  assignMission(projectId: string, missionId: string, teamId: string | null): boolean;
  listMembersOf(projectId: string, agentId: string): string[];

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
