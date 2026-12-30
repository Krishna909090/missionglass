export const DEPARTMENTS = [
  { id: 'management', name: 'Management', color: '#e6b450' },
  { id: 'architecture', name: 'Architecture', color: '#5c9dff' },
  { id: 'development', name: 'Development', color: '#3fd0e6' },
  { id: 'security', name: 'Security', color: '#35cf8b' },
  { id: 'testing', name: 'Testing and QA', color: '#a98bff' },
  { id: 'operations', name: 'Operations', color: '#ff9b4a' },
] as const;
export type DepartmentId = (typeof DEPARTMENTS)[number]['id'];

/** Where agents sit whose department nobody knows. */
export const OPEN_DESKS = { id: 'open', name: 'Open desks', color: '#9fb0c3' } as const;
export type RoomId = DepartmentId | (typeof OPEN_DESKS)['id'];
/** Rooms without desks: where a mission begins, and where agents go that have nothing to do. */
export type HallId = 'mission' | 'cafe' | 'cinema';
export const ROOMS = [...DEPARTMENTS, OPEN_DESKS];
export const roomName = (id: RoomId) => ROOMS.find((room) => room.id === id)!.name;

/** The first match counts, so that a code reviewer reviews and a release manager releases. */
const WORDS: [DepartmentId, RegExp][] = [
  ['security', /\b(security|secops|appsec|infosec|threats?|vulnerab\w*|pentest\w*|compliance)\b/],
  ['testing', /\b(qa|quality|test\w*|review\w*|verif\w*|critic|evaluat\w*)\b/],
  ['architecture', /\b(architect\w*|design\w*)\b/],
  ['operations', /\b(ops|devops|operations?|sre|deploy\w*|infra\w*|release\w*|incidents?)\b/],
  [
    'management',
    /\b(manag\w*|lead|leader|supervis\w*|orchestrat\w*|coordinat\w*|plann\w*|director|product owner)\b/,
  ],
  [
    'development',
    /\b(develop\w*|engineer\w*|coder?|coding|program\w*|software|backend|frontend|full ?stack|implement\w*)\b/,
  ],
];

/** "qa_agent" and "TestRunner" are made of words, too. */
const wordsOf = (text: string) =>
  text
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .toLowerCase();
const match = (text: string): DepartmentId | null => {
  const words = wordsOf(text);
  return WORDS.find(([, pattern]) => pattern.test(words))?.[0] ?? null;
};

export interface Assignment {
  room: RoomId;
  /** How the room was chosen, because only the first of these is something a person has said. */
  basis: 'profile' | 'role' | 'name' | 'none';
}

/**
 * The room of an agent. What a person wrote in its profile counts, also when no room fits it.
 * Otherwise its role and then its name are a hint, and the window says that it is a guess.
 */
export function assignRoom(agent: {
  department: string;
  roles: readonly (string | null | undefined)[];
  names: readonly string[];
}): Assignment {
  if (agent.department) return { room: match(agent.department) ?? 'open', basis: 'profile' };
  for (const [basis, texts] of [
    ['role', agent.roles],
    ['name', agent.names],
  ] as const)
    for (const text of texts) {
      const room = text && match(text);
      if (room) return { room, basis };
    }
  return { room: 'open', basis: 'none' };
}
