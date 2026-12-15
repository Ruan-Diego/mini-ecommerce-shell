import { expect, test } from '@playwright/test';
import { ADMIN, entrarNoKeycloak, PRODUTO } from './apoio';

/**
 * Preparo do E2E e, ao mesmo tempo, o fluxo do admin: o ajuste feito na tela de Estoque (mfe-admin) chega ao
 * Detalhe do produto (mfe-catalogo) pelo estoque-service, e ao filtro "Só disponíveis" pelo evento que ele publica.
 */
test('o admin ajusta o estoque e a vitrine passa a vender o produto', async ({ page }) => {
  await page.goto('/admin/estoque');
  await entrarNoKeycloak(page, ADMIN);

  await expect(page.getByRole('heading', { level: 1, name: 'Estoque' })).toBeVisible();
  const ajustar = page.getByRole('button', { name: `Ajustar ${PRODUTO}` });

  // Correção define o saldo: rodar de novo, com a sobra da rodada anterior, dá no mesmo. Vai a 3 (últimas unidades)
  // e depois a 500, para os dois avisos da vitrine aparecerem.
  for (const [saldo, aviso] of [
    ['3', 'Últimas 3 unidades'],
    ['500', 'Em estoque'],
  ]) {
    await ajustar.click();
    const modal = page.getByRole('dialog', { name: `Ajustar estoque de ${PRODUTO}` });
    await modal.getByLabel('Motivo').selectOption('CORRECAO');
    await modal.getByLabel('Saldo correto').fill(saldo);
    await modal.getByRole('button', { name: 'Salvar ajuste' }).click();
    await expect(modal).toBeHidden();
    await expect(page.getByRole('row', { name: new RegExp(PRODUTO) })).toContainText(saldo);

    const vitrine = await page.context().newPage();
    await vitrine.goto('/produtos/esfera-e2e');
    await expect(vitrine.getByText(aviso)).toBeVisible();
    await vitrine.close();
  }

  // O histórico do produto mostra o que acabou de ser lançado, o mais recente primeiro.
  await ajustar.click();
  await expect(page.getByRole('list', { name: 'Últimos ajustes' }).getByRole('listitem').first()).toContainText('Correção: 3 → 500');

  // A cópia do catálogo é atualizada por evento (outbox → RabbitMQ): leva um instante.
  await expect(async () => {
    await page.goto('/produtos?disponivel=true');
    await expect(page.getByRole('heading', { name: PRODUTO })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
});
