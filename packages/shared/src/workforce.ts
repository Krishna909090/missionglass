import { z } from 'zod';
import { idSchema } from '@missionglass/event-protocol';
import type { AgentState } from '@missionglass/event-protocol/core';
import type { AgentHistory, MissionStatus } from '@missionglass/mission-model';

/**
 * An identity describes an agent. It is written by a person and enforces nothing: what an agent
 * really did is only known from its events.
 */
export const AVATAR_COLORS = [
  'teal',
  'cyan',
  'blue',
  'indigo',
  'violet',
  'magenta',
  'rose',
  'coral',
  'amber',
  'lime',
  'green',
  'slate',
] as const;
export type AvatarColor = (typeof AVATAR_COLORS)[number];

export const AVATAR_LIMITS = {
  /** An uploaded picture is scaled down in the window before it is sent. */
  imageBytes: 131_072,
  imageSize: 256,
  seeds: 10_000,
} as const;

const IMAGE_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
/** The first bytes of each picture format, in base64. A file that claims a type has to start so. */
const IMAGE_START: Record<string, string[]> = {
  png: ['iVBORw0KGgo'],
  jpeg: ['/9j/'],
  webp: ['UklGR'],
};

export const avatarSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('generated'),
    style: z.string().regex(/^[a-z][a-z-]{0,23}$/),
    color: z.enum(AVATAR_COLORS),
    seed: z.number().int().min(0).max(AVATAR_LIMITS.seeds),
  }),
  z.strictObject({
    kind: z.literal('image'),
    dataUrl: z
      .string()
      .max(Math.ceil((AVATAR_LIMITS.imageBytes * 4) / 3) + 64, 'the picture is too large')
      .regex(IMAGE_URL, 'must be a PNG, JPEG or WebP picture')
      .refine((url) => {
        const [, type, data] = /^data:image\/(\w+);base64,(.*)$/.exec(url) ?? [];
        return IMAGE_START[type ?? '']?.some((start) => data?.startsWith(start)) ?? false;
      }, 'the picture does not match its type'),
  }),
]);
export type AgentAvatar = z.infer<typeof avatarSchema>;

const line = (max: number) => z.string().trim().max(max);
const list = (items: number, max: number) =>
  z
    .array(z.string().trim().min(1).max(max))
    .max(items)
    .transform((values) => [...new Set(values)]);

const identityFields = {
  name: z.string().trim().min(1).max(80),
  avatar: avatarSchema,
  role: line(120),
  department: line(80),
  description: line(2000),
  personality: list(12, 40),
  communicationStyle: line(500),
  responsibilities: list(20, 200),
  restrictions: list(20, 200),
  expectedBehaviour: line(1000),
  missionTypes: list(12, 60),
  provider: line(60),
  model: line(120),
  framework: line(60),
  runtime: line(80),
  allowedTools: list(50, 80),
  /** Where the instructions live, for example a file path. Missionglass never reads it. */
  instructionsRef: line(300),
};

export const createAgentSchema = z.strictObject({
  agentId: idSchema,
  name: identityFields.name,
  avatar: identityFields.avatar,
  role: identityFields.role.default(''),
  department: identityFields.department.default(''),
  description: identityFields.description.default(''),
  personality: identityFields.personality.default([]),
  communicationStyle: identityFields.communicationStyle.default(''),
  responsibilities: identityFields.responsibilities.default([]),
  restrictions: identityFields.restrictions.default([]),
  expectedBehaviour: identityFields.expectedBehaviour.default(''),
  missionTypes: identityFields.missionTypes.default([]),
  provider: identityFields.provider.default(''),
  model: identityFields.model.default(''),
  framework: identityFields.framework.default(''),
  runtime: identityFields.runtime.default(''),
  allowedTools: identityFields.allowedTools.default([]),
  instructionsRef: identityFields.instructionsRef.default(''),
});
export type CreateAgent = z.input<typeof createAgentSchema>;

/** Every field is optional. Sending `agentId` moves the identity to another agent id. */
export const updateAgentSchema = z.strictObject({ agentId: idSchema, ...identityFields }).partial();
export type UpdateAgent = z.input<typeof updateAgentSchema>;

export type AgentDetails = Omit<z.output<typeof createAgentSchema>, 'agentId' | 'name'>;

export interface AgentIdentity extends AgentDetails {
  projectId: string;
  agentId: string;
  name: string;
  /** Sample identities belong to the demo and are labelled as such. */
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
}

const NOT_DETAILS = ['projectId', 'agentId', 'name', 'isSample', 'createdAt', 'updatedAt'] as const;

/** The part of an identity that a person describes, without its ids, name and dates. */
export function detailsOf(identity: AgentDetails & Partial<AgentIdentity>): AgentDetails {
  const details: Partial<AgentIdentity> = { ...identity };
  for (const key of NOT_DETAILS) delete details[key];
  return details as AgentDetails;
}

/** What the events of a project say about one agent id, without reading the events themselves. */
export interface SeenAgent {
  projectId: string;
  agentId: string;
  /** The name the runtime reported. */
  reportedName: string;
  /** The last state it reported, in the mission where it was seen last. */
  state: AgentState;
  lastEventAt: string;
  missionId: string;
  missionName: string | null;
  missionStatus: MissionStatus;
  missionCount: number;
}

/** One entry of the directory: an identity, an agent that was seen, or both. */
export interface AgentListing {
  projectId: string;
  agentId: string;
  identity: AgentIdentity | null;
  seen: SeenAgent | null;
  teamIds: string[];
}

export interface AgentProfile extends AgentListing {
  /** Worked out from recorded events. null when the agent has not sent any. */
  history: AgentHistory | null;
  /** false when the agent has more events than a profile reads, so the oldest are left out. */
  historyComplete: boolean;
}

const teamFields = {
  name: z.string().trim().min(1).max(80),
  department: line(80),
  description: line(1000),
  responsibilities: list(20, 200),
  missionTypes: list(12, 60),
  color: z.enum(AVATAR_COLORS),
  projectIds: z
    .array(idSchema)
    .max(50)
    .transform((ids) => [...new Set(ids)]),
  members: z
    .array(z.strictObject({ projectId: idSchema, agentId: idSchema }))
    .max(200)
    .transform((members) => [
      ...new Map(members.map((m) => [`${m.projectId}\n${m.agentId}`, m])).values(),
    ]),
};

export const createTeamSchema = z.strictObject({
  name: teamFields.name,
  department: teamFields.department.default(''),
  description: teamFields.description.default(''),
  responsibilities: teamFields.responsibilities.default([]),
  missionTypes: teamFields.missionTypes.default([]),
  color: teamFields.color.default('teal'),
  projectIds: teamFields.projectIds.default([]),
  members: teamFields.members.default([]),
});
export type CreateTeam = z.input<typeof createTeamSchema>;
export const updateTeamSchema = z.strictObject(teamFields).partial();
export type UpdateTeam = z.input<typeof updateTeamSchema>;

export interface TeamMember {
  projectId: string;
  agentId: string;
}

export interface Team extends z.output<typeof createTeamSchema> {
  id: string;
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
  /** Missions that someone assigned to this team. */
  missions: { projectId: string; missionId: string }[];
}

export const assignMissionSchema = z.strictObject({ teamId: z.string().min(1).max(64).nullable() });

/** How often two agents of a project wrote to each other, over all stored missions. */
export interface CollaborationPair {
  from: string;
  to: string;
  messages: number;
  handoffs: number;
  missions: number;
  lastAt: string;
}
