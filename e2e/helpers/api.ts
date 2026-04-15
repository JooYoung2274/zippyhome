import { APIRequestContext } from '@playwright/test';

const API_BASE = 'http://localhost:3000';

/** 백엔드 API 직접 호출 헬퍼 */
export async function apiGet(request: APIRequestContext, path: string) {
  const res = await request.get(`${API_BASE}${path}`);
  return { status: res.status(), body: await res.json().catch(() => null) };
}

export async function apiPost(
  request: APIRequestContext,
  path: string,
  data?: unknown,
) {
  const res = await request.post(`${API_BASE}${path}`, { data });
  return { status: res.status(), body: await res.json().catch(() => null) };
}

/** 헬스체크 — 백엔드가 살아있는지 확인 */
export async function waitForBackend(request: APIRequestContext, retries = 10) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await request.get(`${API_BASE}/health`);
      if (res.ok()) return true;
    } catch {
      // 아직 안 뜸
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('Backend did not start within timeout');
}
