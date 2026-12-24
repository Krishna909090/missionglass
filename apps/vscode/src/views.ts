import * as vscode from 'vscode';
import type { Alert, MissionSummary, Project, Severity } from '@missionglass/shared';
import type { Target } from '../../desktop/electron/bridge';
import type { Model } from './model';

export const SHOW = 'missionglass.show';

const icon = (name: string, color: string) =>
  new vscode.ThemeIcon(name, new vscode.ThemeColor(color));
const STATUS_ICON: Record<MissionSummary['status'], vscode.ThemeIcon> = {
  running: icon('play-circle', 'charts.blue'),
  completed: icon('pass', 'charts.green'),
  failed: icon('error', 'charts.red'),
  stopped: icon('debug-pause', 'descriptionForeground'),
};
const SEVERITY_ICON: Record<Severity, vscode.ThemeIcon> = {
  info: icon('info', 'charts.blue'),
  warning: icon('warning', 'charts.yellow'),
  critical: icon('error', 'charts.red'),
};

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const titleOf = (mission: MissionSummary) => mission.name ?? mission.goal ?? mission.id;
const opens = (title: string, target: Target): vscode.Command => ({
  command: SHOW,
  title,
  arguments: [target],
});

/** Redraws a view when the model changes. */
abstract class Tree<T> implements vscode.TreeDataProvider<T> {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;
  constructor(protected readonly model: Model) {
    model.onChange(() => this.emitter.fire());
  }
  abstract getTreeItem(element: T): vscode.TreeItem;
  abstract getChildren(element?: T): T[];
}

type MissionNode = { project: Project; mission?: MissionSummary };

/** The missions of the only project, or of each project below its name. */
export class MissionTree extends Tree<MissionNode> {
  getChildren(parent?: MissionNode): MissionNode[] {
    const { projects } = this.model;
    const missionsOf = (project: Project) =>
      (this.model.missions.get(project.id) ?? []).map((mission) => ({ project, mission }));
    if (parent) return parent.mission ? [] : missionsOf(parent.project);
    return projects.length === 1
      ? missionsOf(projects[0]!)
      : projects.map((project) => ({ project }));
  }

  getTreeItem({ project, mission }: MissionNode): vscode.TreeItem {
    if (!mission) {
      const item = new vscode.TreeItem(project.name, vscode.TreeItemCollapsibleState.Expanded);
      item.id = project.id;
      item.description = project.isDemo ? 'simulated' : '';
      if (project.missionCount === 0) {
        item.collapsibleState = vscode.TreeItemCollapsibleState.None;
        item.description = 'no missions yet';
        item.command = opens('Connect agents', { page: 'connect', projectId: project.id });
      }
      return item;
    }
    const item = new vscode.TreeItem(titleOf(mission));
    item.id = `${project.id}/${mission.id}`;
    item.iconPath = STATUS_ICON[mission.status];
    // Only the demo is made up, and it says so wherever it appears.
    item.description = [
      ...(project.isDemo ? ['simulated'] : []),
      mission.status,
      plural(mission.agentCount, 'agent'),
      ...(mission.openAlertCount ? [plural(mission.openAlertCount, 'alert')] : []),
    ].join(' · ');
    item.tooltip = [
      titleOf(mission),
      `Started ${new Date(mission.startedAt).toLocaleString()}`,
      plural(mission.eventCount, 'event'),
    ].join('\n');
    item.command = opens('Open mission', {
      page: 'mission',
      projectId: project.id,
      missionId: mission.id,
    });
    return item;
  }
}

export class AlertTree extends Tree<Alert> {
  getChildren(parent?: Alert): Alert[] {
    return parent ? [] : this.model.alerts;
  }

  getTreeItem(alert: Alert): vscode.TreeItem {
    const mission = this.model.mission(alert.projectId, alert.missionId);
    const item = new vscode.TreeItem(alert.title);
    item.id = alert.id;
    item.iconPath = SEVERITY_ICON[alert.severity];
    item.description = mission ? titleOf(mission) : '';
    item.tooltip = `${alert.title}\n\n${alert.explanation}\n\nNext step: ${alert.suggestion}`;
    item.command = opens('Show evidence', {
      page: 'mission',
      projectId: alert.projectId,
      missionId: alert.missionId,
      alertId: alert.id,
    });
    return item;
  }
}

/** Shows the number of open alerts, and that agents can connect. */
export function statusBar(model: Model, endpoint: () => string | null): vscode.StatusBarItem {
  const item = vscode.window.createStatusBarItem('missionglass', vscode.StatusBarAlignment.Left, 0);
  item.name = 'Missionglass';
  item.command = 'missionglass.open';
  model.onChange(() => {
    const address = endpoint();
    const count = model.alerts.length;
    item.text = count ? `$(eye) Missionglass $(warning) ${count}` : '$(eye) Missionglass';
    item.tooltip = address
      ? `${count ? plural(count, 'open alert') : 'No open alerts'}\nAgents can send events to ${address}`
      : 'The local server is not running';
    item.show();
  });
  return item;
}
