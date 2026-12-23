import { z } from 'zod';
import { LIMITS, type AgentState, type StoredEvent } from '@missionglass/event-protocol/core';
import type { MissionStatus } from '@missionglass/mission-model';

/** What a project is allowed to store. The default keeps metadata only. */
export const captureSchema = z.strictObject({
  messageContent: z.boolean(),
  toolInputs: z.boolean(),
  toolOutputs: z.boolean(),
  redactSecrets: z.boolean(),
  redactEmails: z.boolean(),
  redactPhones: z.boolean(),
  redactCards: z.boolean(),
  /** null keeps every attribute; a list keeps only the named ones. */
  attributeAllowlist: z.array(z.string().min(1).max(LIMITS.attributeKeyLength)).max(100).nullable(),
});
export type CapturePolicy = z.infer<typeof captureSchema>;

const seconds = z.number().int().min(5).max(604_800);
const times = z.number().int().min(2).max(100);
export const monitorSchema = z.strictObject({
  repeatThreshold: times,
  repeatWindowSeconds: seconds,
  toolFailureThreshold: times,
  retryThreshold: times,
  handoffCycleThreshold: times,
  stallSeconds: seconds,
  missionTimeoutSeconds: seconds,
  cooldownSeconds: seconds,
});
export type MonitorConfig = z.infer<typeof monitorSchema>;

export const retentionSchema = z.number().int().min(1).max(3650).nullable();

export interface ProjectSettings {
  capture: CapturePolicy;
  monitor: MonitorConfig;
  /** null keeps events until they are deleted by hand. */
  retentionDays: number | null;
}

export const DEFAULT_SETTINGS: ProjectSettings = {
  capture: {
    messageContent: false,
    toolInputs: false,
    toolOutputs: false,
    redactSecrets: true,
    redactEmails: false,
    redactPhones: false,
    redactCards: true,
    attributeAllowlist: null,
  },
  monitor: {
    repeatThreshold: 3,
    repeatWindowSeconds: 600,
    toolFailureThreshold: 3,
    retryThreshold: 4,
    handoffCycleThreshold: 2,
    stallSeconds: 120,
    missionTimeoutSeconds: 3600,
    cooldownSeconds: 300,
  },
  retentionDays: 30,
};

const name = z.string().trim().min(1).max(80);
export const createProjectSchema = z.strictObject({
  name,
  description: z.string().trim().max(500).default(''),
  captureMessageContent: z.boolean().default(false),
});
export const updateProjectSchema = z.strictObject({
  name: name.optional(),
  description: z.string().trim().max(500).optional(),
  capture: captureSchema.partial().optional(),
  monitor: monitorSchema.partial().optional(),
  retentionDays: retentionSchema.optional(),
});
export type UpdateProject = z.infer<typeof updateProjectSchema>;

export const ALERT_STATUSES = ['open', 'acknowledged', 'dismissed'] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];
export const updateAlertSchema = z.strictObject({
  status: z.enum(ALERT_STATUSES).optional(),
  note: z.string().max(2000).optional(),
});

export interface Project {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  isDemo: boolean;
  /** Enough to recognise a key, not enough to use it. */
  keyPrefix: string | null;
  settings: ProjectSettings;
  lastEventAt: string | null;
  lastPingAt: string | null;
  missionCount: number;
  eventCount: number;
  openAlertCount: number;
}

export interface MissionSummary {
  projectId: string;
  id: string;
  name: string | null;
  goal: string | null;
  /** The team someone assigned this mission to. */
  teamId: string | null;
  status: MissionStatus;
  startedAt: string;
  endedAt: string | null;
  lastEventAt: string;
  eventCount: number;
  agentCount: number;
  openAlertCount: number;
}

export interface MissionAgent {
  id: string;
  name: string;
  state: AgentState;
  lastEventAt: string;
  lastEventId: string;
}

export type AlertRule =
  | 'repeated_message'
  | 'repeated_tool_call'
  | 'repeated_tool_failure'
  | 'excessive_retries'
  | 'circular_handoff'
  | 'stalled'
  | 'mission_timeout'
  | 'agent_failed'
  | 'mission_failed'
  | 'potential_goal_drift';

export type Severity = 'info' | 'warning' | 'critical';

export interface AlertCandidate {
  rule: AlertRule;
  severity: Severity;
  title: string;
  explanation: string;
  suggestion: string;
  agentId: string | null;
  evidence: string[];
  /** Alerts with the same key in a mission are one alert that gets updated. */
  dedupeKey: string;
  /** "rule" is an exact check of recorded events; "simulated" only appears in the demo. */
  basis: 'rule' | 'simulated';
}

export interface Alert extends AlertCandidate {
  id: string;
  projectId: string;
  missionId: string;
  status: AlertStatus;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuditEntry {
  id: number;
  at: string;
  action: string;
  detail: string;
}

export interface ServerStatus {
  version: string;
  endpoint: string;
  startedAt: string;
  database: { path: string; bytes: number; events: number };
  /** Local files the SDKs can be installed from, when this build ships them. */
  sdkPackage: string | null;
  pythonPackage: string | null;
  demoRunning: boolean;
}

export type LiveMessage =
  | { type: 'ready' }
  | { type: 'event'; event: StoredEvent }
  | { type: 'mission'; mission: MissionSummary }
  | { type: 'alert'; alert: Alert }
  | { type: 'projects' }
  /** Identities, teams or mission assignments changed. Clients load them again. */
  | { type: 'workforce' }
  | { type: 'cleared'; projectId: string; missionId?: string };

export interface IngestResult {
  accepted: number;
  duplicates: number;
  rejected: { index: number; eventId?: string; errors: string[] }[];
}

/** What GET /v1/ping tells an SDK about the project its key belongs to. */
export interface PingResult {
  ok: true;
  projectId: string;
  projectName: string;
  capture: Pick<CapturePolicy, 'messageContent' | 'toolInputs' | 'toolOutputs'>;
}

export * from './workforce';
