import { api } from './api';
import type { AppData } from './data';

/** Plays the demo, and shows it in the office unless another page is asked for. */
export async function startDemo(go: AppData['go'], page: 'office' | 'mission' = 'office') {
  const { projectId, missionId } = await api.request<{ projectId: string; missionId: string }>(
    'POST',
    '/api/demo',
  );
  go({ page, projectId, missionId });
}
