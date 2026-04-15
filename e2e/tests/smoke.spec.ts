import { test, expect } from '@playwright/test';

test.describe('Smoke Tests', () => {
  test('메인 페이지 로딩', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/.*/, { timeout: 10_000 });
    // 페이지가 에러 없이 렌더링되는지 확인
    await expect(page.locator('body')).toBeVisible();
  });

  test('백엔드 헬스체크', async ({ request }) => {
    const res = await request.get('http://localhost:3000/health');
    expect(res.status()).toBe(200);
  });

  test('공고 목록 API 응답', async ({ request }) => {
    const res = await request.get('http://localhost:3000/announcements');
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body) || body.items).toBeTruthy();
  });
});
