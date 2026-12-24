import { randomBytes } from 'node:crypto';
import { parseEvent, type MissionglassEvent } from '@missionglass/event-protocol';
import { byOccurrence } from '@missionglass/mission-model';
import { evaluateEvents, evaluateTime } from '@missionglass/monitoring-engine';
import type { AlertCandidate, IngestResult, LiveMessage, Project } from '@missionglass/shared';
import type { Repository } from '@missionglass/storage';
import { applyPolicy } from './policy';

/** Rules look at the newest events of a mission, which keeps each check cheap. */
const RULE_WINDOW = 1000;
/** The most events of another process that are passed on at once. The rest follow a moment later. */
const FOLLOW_BATCH = 2000;

/** The path every event takes: validate, apply the capture policy, store, publish, check. */
export class Core {
  private readonly salt = randomBytes(32);
  private readonly listeners = new Set<(message: LiveMessage) => void>();
  private readonly pending = new Map<string, { projectId: string; missionId: string }>();
  private flushTimer: NodeJS.Timeout | null = null;
  private followed: { seq: number; auditId: number };
  private behind = false;

  constructor(readonly repo: Repository) {
    repo.changedElsewhere();
    this.followed = { seq: repo.lastSeq(), auditId: this.lastAuditId() };
  }

  subscribe(listener: (message: LiveMessage) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  publish(message: LiveMessage) {
    for (const listener of this.listeners) listener(message);
  }

  ingest(project: Project, inputs: unknown[]): IngestResult {
    const valid: MissionglassEvent[] = [];
    const rejected: IngestResult['rejected'] = [];
    inputs.forEach((input, index) => {
      const parsed = parseEvent(input);
      if (!parsed.ok) {
        rejected.push({
          index,
          ...(parsed.eventId && { eventId: parsed.eventId }),
          errors: parsed.errors,
        });
      } else if (parsed.event.projectId !== project.id) {
        rejected.push({
          index,
          eventId: parsed.event.eventId,
          errors: ['projectId: does not match the project this key belongs to'],
        });
      } else {
        valid.push(applyPolicy(parsed.event, project.settings.capture, this.salt));
      }
    });
    const { stored, duplicates } = this.repo.insertEvents(valid);
    for (const event of stored) {
      this.publish({ type: 'event', event });
      this.pending.set(JSON.stringify([event.projectId, event.missionId]), {
        projectId: event.projectId,
        missionId: event.missionId,
      });
    }
    // A short pause lets one check cover a burst of small batches.
    if (this.pending.size > 0) this.flushTimer ??= setTimeout(() => this.runChecks(), 50);
    return { accepted: stored.length, duplicates, rejected };
  }

  runChecks() {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    const missions = [...this.pending.values()];
    this.pending.clear();
    for (const { projectId, missionId } of missions) {
      const project = this.repo.getProject(projectId);
      if (!project) continue;
      const events = this.repo
        .queryEvents({ projectId, missionId, limit: RULE_WINDOW, take: 'latest' })
        .sort(byOccurrence);
      const agents = this.repo.listMissionAgents(projectId, missionId);
      for (const candidate of evaluateEvents(events, project.settings.monitor, agents))
        this.raise(project, missionId, candidate);
      this.publishMission(projectId, missionId);
    }
  }

  /** Runs on a timer, because a stall is the absence of events. */
  runTimeChecks(now = Date.now()) {
    for (const mission of this.repo.listRunningMissions()) {
      const project = this.repo.getProject(mission.projectId);
      if (!project || project.isDemo) continue;
      const agents = this.repo.listMissionAgents(mission.projectId, mission.id);
      let raised = false;
      for (const candidate of evaluateTime({ ...mission, agents }, project.settings.monitor, now))
        raised = this.raise(project, mission.id, candidate) || raised;
      if (raised) this.publishMission(mission.projectId, mission.id);
    }
  }

  raise(project: Project, missionId: string, candidate: AlertCandidate): boolean {
    const alert = this.repo.recordAlert(
      project.id,
      missionId,
      candidate,
      project.settings.monitor.cooldownSeconds,
    );
    if (alert) this.publish({ type: 'alert', alert });
    return alert !== null;
  }

  publishMission(projectId: string, missionId: string) {
    const mission = this.repo.getMission(projectId, missionId);
    if (mission) this.publish({ type: 'mission', mission });
  }

  /**
   * Publishes what another process has stored since the last call. That process has already checked
   * the events, so this runs no rules. Some of our own events can come along, which clients ignore.
   */
  followOthers() {
    // Read before asking for changes: a write in between is then found now or the next time.
    const newest = { seq: this.repo.lastSeq(), auditId: this.lastAuditId() };
    if (!this.repo.changedElsewhere() && !this.behind) {
      this.followed = newest;
      return;
    }
    const events = this.repo.listEventsAfter(this.followed.seq, FOLLOW_BATCH);
    this.behind = events.length === FOLLOW_BATCH;
    this.followed.seq = events.at(-1)?.seq ?? newest.seq;
    const missions = new Map(events.map((e) => [JSON.stringify([e.projectId, e.missionId]), e]));
    for (const event of events) this.publish({ type: 'event', event });
    for (const { projectId, missionId } of missions.values())
      this.publishMission(projectId, missionId);
    this.publish({ type: 'projects' });
    // Every change to an identity or a team, and every deletion, is in the audit list.
    const auditId = this.lastAuditId();
    if (auditId !== this.followed.auditId) this.publish({ type: 'workforce' });
    this.followed.auditId = auditId;
  }

  private lastAuditId(): number {
    return this.repo.listAudit(1)[0]?.id ?? 0;
  }

  purge(now = new Date()) {
    for (const projectId of this.repo.purgeExpired(now))
      this.publish({ type: 'cleared', projectId });
  }

  stop() {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.listeners.clear();
  }
}
