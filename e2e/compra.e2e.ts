import { expect, test, type Page } from '@playwright/test';
import { entrarNoKeycloak, PRODUTO } from './apoio';

/**
 * Compra de ponta a ponta contra a stack real: catálogo → carrinho → login no Keycloak → endereço → frete →
 * pagamento → confirmação. O produto "Esfera E2E" (R$ 100,00) vem do seed (e2e/stack/seed.sql) e o saldo dele, do
 * preparo (estoque.setup.ts).
 *
 * Cartões do gateway fake: o último dígito PAR aprova e o ÍMPAR recusa. Os dois abaixo passam no Luhn.
 */
const CARTAO_APROVADO = '5555 5555 5555 4444';
const CARTAO_RECUSADO = '4111 1111 1111 1111';

/** A busca garante que o produto apareça, seja qual for o catálogo local. O drawer do mini-carrinho abre sozinho. */
async function adicionar(page: Page) {
  await page.goto(`/produtos?busca=${encodeURIComponent(PRODUTO)}`);
  await page.getByRole('button', { name: `Adicionar ${PRODUTO} ao carrinho` }).click();
}

async function preencherEndereco(page: Page) {
  await expect(page.getByRole('heading', { level: 1, name: 'Onde entregamos?' })).toBeVisible();
  await page.getByLabel('Destinatário').fill('Ana Souza');
  await page.getByLabel('CEP').fill('01310100');
  await page.getByLabel('Rua').fill('Avenida Paulista');
  await page.getByLabel('Número').fill('1000');
  await page.getByLabel('Bairro').fill('Bela Vista');
  await page.getByLabel('Cidade').fill('São Paulo');
  await page.getByLabel('UF').fill('SP');
  await page.getByRole('button', { name: 'Continuar' }).click();
}

/** Do mini-carrinho até a tela de pagamento, com a compra de 1 unidade (R$ 100,00 + frete padrão de R$ 19,90). */
async function irAtePagamento(page: Page, total = '119,90') {
  await page.getByRole('button', { name: 'Finalizar compra' }).click();
  await entrarNoKeycloak(page); // sem login, o shell leva ao Keycloak e volta para /checkout/endereco
  await expect(page).toHaveURL(/\/checkout\/endereco$/);
  await preencherEndereco(page);

  await expect(page.getByRole('heading', { level: 1, name: 'Como prefere receber?' })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Padrão/ })).toBeChecked(); // a mais barata vem marcada
  await page.getByRole('button', { name: 'Continuar' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Pagamento' })).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(`Pagar R\\$\\s*${total}`) })).toBeVisible();
}

async function preencherCartao(page: Page, numero: string) {
  await page.getByLabel('Número do cartão').fill(numero);
  await page.getByLabel('Nome impresso no cartão').fill('ANA SOUZA');
  await page.getByLabel('Validade (MM/AA)').fill('12/39');
  await page.getByLabel('CVV').fill('123');
}

const badge = (page: Page, quantidade: number) => page.getByRole('button', { name: `Carrinho, ${quantidade} itens` });

test('compra com cupom e parcelas termina em Pedido confirmado, zera o carrinho e aparece na conta', async ({ page }) => {
  await adicionar(page);
  await page.getByRole('button', { name: 'Ver carrinho' }).click();
  await page.getByLabel('Cupom de desconto').fill('BEMVINDO');
  await page.getByRole('button', { name: 'Aplicar' }).click();
  await expect(page.getByText(/Cupom BEMVINDO aplicado/)).toBeVisible();

  await irAtePagamento(page, '109,90'); // 10% de desconto nos itens; o frete não entra no desconto
  await preencherCartao(page, CARTAO_APROVADO);
  await page.getByLabel('Parcelas').selectOption('3');
  await page.getByRole('button', { name: /Pagar/ }).click();

  await expect(page).toHaveURL(/\/checkout\/confirmado\/.+/);
  await expect(page.getByRole('heading', { level: 1, name: 'Pedido confirmado' })).toBeVisible();
  await expect(page.getByText(/Obrigado pela compra/)).toBeVisible();
  const resumo = page.getByRole('region', { name: 'Resumo do pedido' });
  await expect(resumo).toContainText('1× Esfera E2E');
  await expect(resumo).toContainText('Desconto (BEMVINDO)');
  await expect(resumo).toContainText('109,90');
  await expect(page.getByText('Cartão final 4444 · 3× sem juros')).toBeVisible();
  await expect(badge(page, 0)).toBeVisible(); // carrinho:limpo

  // O mesmo pedido na conta (outro MFE), com o número, o desconto e a linha do tempo.
  const numero = (await page.getByRole('status').filter({ hasText: 'Obrigado pela compra' }).locator('strong').textContent())!;
  expect(numero).toMatch(/^#\d+$/);
  await page.getByRole('button', { name: 'Acompanhar pedido' }).click();
  await expect(page).toHaveURL(/\/conta\/pedidos\/.+/);
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(numero) })).toBeVisible();
  await expect(page.getByText('Desconto (BEMVINDO)')).toBeVisible();
  await expect(page.getByText(/Cartão final 4444/).first()).toBeVisible();
});

test('cartão recusado cancela o pedido; outro cartão, na mesma tela, refaz a compra sem passar pelo carrinho', async ({ page }) => {
  await adicionar(page);
  await irAtePagamento(page);
  await preencherCartao(page, CARTAO_RECUSADO);
  await page.getByRole('button', { name: /Pagar/ }).click();

  // Pagamento recusado cancela o pedido (e libera o estoque). A nova tentativa cria outro pedido com os mesmos itens.
  const alerta = page.getByRole('alert').filter({ hasText: 'Pagamento recusado' });
  await expect(alerta).toContainText('Nada foi cobrado');

  await preencherCartao(page, CARTAO_APROVADO);
  await page.getByRole('button', { name: /Pagar R\$\s*119,90/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Pedido confirmado' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Resumo do pedido' })).toContainText('1× Esfera E2E');
  await expect(page.getByText('Cartão final 4444 · à vista')).toBeVisible();
});

test('Pix: gera o código, simula o pagamento e chega em Pedido confirmado', async ({ page }) => {
  await adicionar(page);
  await irAtePagamento(page);
  await page.getByRole('tab', { name: 'Pix' }).click();
  await page.getByRole('button', { name: /Pagar/ }).click();

  await expect(page).toHaveURL(/\/checkout\/pix\/.+/);
  await expect(page.getByRole('heading', { level: 1, name: 'Pague com Pix' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'QR code do Pix' })).toBeVisible();
  await expect(page.getByLabel('Pix copia e cola')).not.toBeEmpty();
  await expect(page.getByRole('timer')).toContainText(/^(29|30):\d{2}$/);

  await page.getByRole('button', { name: 'Simular pagamento' }).click(); // webhook do gateway fake
  await expect(page).toHaveURL(/\/checkout\/confirmado\/.+/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { level: 1, name: 'Pedido confirmado' })).toBeVisible();
  await expect(page.getByText('Pix', { exact: true })).toBeVisible();
});
