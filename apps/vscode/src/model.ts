import type { Alert, LiveMessage, MissionSummary, Project } from '@missionglass/shared';
import type { ServerLink } from './link';

/** The projects, missions and open alerts that the sidebar and the status bar show. */
export class Model {
  projects: Project[] = [];
  missions = new Map<string, MissionSummary[]>();
  alerts: Alert[] = [];
  private readonly listeners = new Set<() => void>();
  private timer: NodeJS.Timeout | null = null;
  private loading = false;

  constructor(private readonly link: ServerLink) {
    link.onMessage((text) => {
      const { type } = JSON.parse(text) as LiveMessage;
      if (type === 'ready') void this.load();
      // Counts change with every event. Loading them again twice a second is plenty.
      else if (type !== 'event') this.loadSoon();
    });
    link.onState(() => this.changed());
  }

  onChange(listener: () => void) {
    this.listeners.add(listener);
  }

  mission(projectId: string, missionId: string): MissionSummary | undefined {
    return this.missions.get(projectId)?.find((mission) => mission.id === missionId);
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer);
    this.listeners.clear();
  }

  private changed() {
    for (const listener of this.listeners) listener();
  }

  private loadSoon() {
    this.timer ??= setTimeout(() => {
      this.timer = null;
      if (this.loading) this.loadSoon();
      else void this.load();
    }, 500);
  }

  private async load() {
    this.loading = true;
    try {
      const [projects, alerts] = await Promise.all([
        this.get<Project[]>('/api/projects'),
        this.get<Alert[]>('/api/alerts'),
      ]);
      const missions = await Promise.all(
        projects.map(async ({ id }) => {
          const path = `/api/projects/${encodeURIComponent(id)}/missions`;
          return [id, await this.get<MissionSummary[]>(path)] as const;
        }),
      );
      this.projects = projects;
      this.missions = new Map(missions);
      this.alerts = alerts.filter((alert) => alert.status === 'open');
      this.changed();
    } catch {
      // The connection was lost, or a project was just deleted. The next message loads it again.
    } finally {
      this.loading = false;
    }
  }

  private async get<T>(path: string): Promise<T> {
    const response = await this.link.request('GET', path);
    if (!response.ok) throw new Error(`The local server answered with ${response.status}.`);
    return (await response.json()) as T;
  }
}
