import { test as base, expect } from '@playwright/test';

/** 테스트용 계정 정보 */
export const TEST_USER = {
  email: `e2e-test-${Date.now()}@test.com`,
  password: 'Test1234!@',
};

export const TEST_ADMIN = {
  email: 'admin@test.com',
  password: 'Admin1234!@',
};

type AuthFixtures = {
  /** 로그인 완료된 accessToken */
  accessToken: string;
  /** API 요청 헬퍼 (인증 헤더 포함) */
  authedRequest: (path: string, options?: RequestInit) => Promise<Response>;
};

/**
 * 인증 픽스처가 포함된 테스트 베이스.
 * - `accessToken`: 테스트 시작 시 자동 로그인하여 JWT 토큰 제공
 * - `authedRequest`: 인증 헤더가 포함된 fetch 래퍼
 */
export const test = base.extend<AuthFixtures>({
  accessToken: async ({ request }, use) => {
    // 테스트 사용자 등록 (이미 있으면 로그인만)
    let token: string;
    try {
      const registerRes = await request.post('/api/auth/register', {
        data: { email: TEST_USER.email, password: TEST_USER.password },
      });
      if (registerRes.ok()) {
        const body = await registerRes.json();
        token = body.accessToken;
      } else {
        // 이미 등록됨 → 로그인
        const loginRes = await request.post('/api/auth/login', {
          data: { email: TEST_USER.email, password: TEST_USER.password },
        });
        const body = await loginRes.json();
        token = body.accessToken;
      }
    } catch {
      const loginRes = await request.post('/api/auth/login', {
        data: { email: TEST_USER.email, password: TEST_USER.password },
      });
      const body = await loginRes.json();
      token = body.accessToken;
    }
    await use(token);
  },

  authedRequest: async ({ accessToken, request }, use) => {
    const authed = async (path: string, options: RequestInit = {}) => {
      const url = path.startsWith('http') ? path : `http://localhost:3000${path}`;
      return fetch(url, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
          ...(options.headers as Record<string, string>),
        },
      });
    };
    await use(authed);
  },
});

export { expect };
