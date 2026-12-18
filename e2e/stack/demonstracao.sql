-- Vitrine de demonstração, com os produtos do canvas de design: DEMONSTRACAO=true node e2e/stack/subir.mjs
-- Não faz parte do E2E. Idempotente (ids fixos). Para tirar: desative os produtos na tela do admin.
-- O saldo entra por SQL nos dois serviços só aqui, para a demonstração não depender do login do admin.
SET NAMES utf8mb4;

INSERT IGNORE INTO catalogo.categoria (id, nome, slug, pai_id) VALUES
  ('00000000-0000-4000-8000-0000000000c1', 'Esferas', 'esferas', NULL),
  ('00000000-0000-4000-8000-0000000000c2', 'Anéis', 'aneis', NULL),
  ('00000000-0000-4000-8000-0000000000c3', 'Cápsulas', 'capsulas', NULL),
  ('00000000-0000-4000-8000-0000000000c4', 'Blocos', 'blocos', NULL);

INSERT IGNORE INTO catalogo.produto
  (id, sku, nome, slug, descricao, preco, categoria_id, ativo, altura_cm, largura_cm, comprimento_cm, peso_gramas) VALUES
  ('00000000-0000-4000-8000-0000000000d1', 'ESF-CR-012', 'Orbe Cromo', 'orbe-cromo', 'Esfera maciça em aço inox polido espelhado. Reflete o ambiente inteiro e funciona como peso de papel ou peça de estante.', 289.00, '00000000-0000-4000-8000-0000000000c1', TRUE, 14, 14, 14, 1400),
  ('00000000-0000-4000-8000-0000000000d2', 'ESF-LI-010', 'Orbe Vidro Lima', 'orbe-vidro-lima', 'Vidro soprado verde-lima, com 10 cm de diâmetro.', 249.00, '00000000-0000-4000-8000-0000000000c1', TRUE, 12, 12, 12, 700),
  ('00000000-0000-4000-8000-0000000000d3', 'ESF-IR-012', 'Orbe Íris', 'orbe-iris', 'Vidro dicroico: muda de cor conforme a luz.', 279.00, '00000000-0000-4000-8000-0000000000c1', TRUE, 14, 14, 14, 900),
  ('00000000-0000-4000-8000-0000000000d4', 'ESF-AM-010', 'Orbe Âmbar', 'orbe-ambar', 'Vidro âmbar, com 10 cm de diâmetro.', 239.00, '00000000-0000-4000-8000-0000000000c1', TRUE, 12, 12, 12, 700),
  ('00000000-0000-4000-8000-0000000000d5', 'ESF-TI-012', 'Orbe Tinta', 'orbe-tinta', 'Vidro fumê quase preto.', 269.00, '00000000-0000-4000-8000-0000000000c1', TRUE, 14, 14, 14, 900),
  ('00000000-0000-4000-8000-0000000000d6', 'ANE-IR-014', 'Anel Íris', 'anel-iris', 'Anel de resina com brilho violeta.', 219.00, '00000000-0000-4000-8000-0000000000c2', TRUE, 16, 16, 6, 400),
  ('00000000-0000-4000-8000-0000000000d7', 'ANE-CR-014', 'Anel Cromo', 'anel-cromo', 'Anel de aço polido, com 14 cm de diâmetro.', 229.00, '00000000-0000-4000-8000-0000000000c2', TRUE, 16, 16, 6, 800),
  ('00000000-0000-4000-8000-0000000000d8', 'CAP-AM-018', 'Cápsula Âmbar', 'capsula-ambar', 'Cápsula de vidro âmbar, com 18 cm de altura.', 189.00, '00000000-0000-4000-8000-0000000000c3', TRUE, 20, 10, 10, 600),
  ('00000000-0000-4000-8000-0000000000d9', 'BLO-AR-009', 'Bloco Argila', 'bloco-argila', 'Cubo de cerâmica de cantos arredondados.', 159.00, '00000000-0000-4000-8000-0000000000c4', TRUE, 11, 11, 11, 1100);

INSERT IGNORE INTO estoque.item_estoque (produto_id, disponivel, reservado, atualizado_em)
SELECT id, CASE slug WHEN 'orbe-tinta' THEN 0 WHEN 'orbe-iris' THEN 3 ELSE 40 END, 0, UTC_TIMESTAMP(6)
FROM catalogo.produto WHERE id LIKE '00000000-0000-4000-8000-0000000000d_';

INSERT IGNORE INTO catalogo.disponibilidade_produto (produto_id, em_estoque, avisado_em)
SELECT produto_id, disponivel > 0, atualizado_em
FROM estoque.item_estoque WHERE produto_id LIKE '00000000-0000-4000-8000-0000000000d_';
