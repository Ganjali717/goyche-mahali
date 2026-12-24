import { expect, test } from '@playwright/test';
import { login, ROLES, stateFile } from './helpers';

// Один вход на роль: код одноразовый, а число входов ограничено.
for (const role of ROLES)
  test(`вход: ${role}`, async ({ page }) => {
    await page.goto('/cms');
    await login(page, role);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Salam');
    await page.context().storageState({ path: stateFile(role) });
  });
