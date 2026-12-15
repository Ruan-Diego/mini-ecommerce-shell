import { expect, type Page } from '@playwright/test';

/** Usuários de teste do realm local (infra/keycloak/realm-export.json, no backend). */
export const CLIENTE = { usuario: 'cliente@mini.dev', senha: 'cliente' };
export const ADMIN = { usuario: 'admin@mini.dev', senha: 'admin' };

export const PRODUTO = 'Esfera E2E';

/** Preenche o login do Keycloak local, depois que o shell redirecionou para lá. */
export async function entrarNoKeycloak(page: Page, { usuario, senha } = CLIENTE) {
  await expect(page).toHaveURL(/localhost:8180\/realms\/mini/);
  await page.locator('#username').fill(usuario);
  await page.locator('#password').fill(senha);
  await page.locator('#kc-login').click();
}
