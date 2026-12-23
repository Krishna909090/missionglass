import { api } from './api';
import type { AppData } from './data';

export async function startDemo(go: AppData['go']) {
  const { projectId, missionId } = await api.request<{ projectId: string; missionId: string }>(
    'POST',
    '/api/demo',
  );
  go({ page: 'mission', projectId, missionId });
}
