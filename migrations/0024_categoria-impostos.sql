-- Categoria "Impostos" nos lares que já existem (TASK-0223): os lares novos a recebem pela semente
-- (src/worker/categories/semente.ts), com o mesmo id. Lar sem nenhuma categoria fica de fora, porque a primeira leitura
-- dele grava a semente inteira; lar que já tem uma categoria principal com esse nome também.
INSERT INTO categories (id, household_id, name, color, parent_id, default_spend_type, ai_hint, sort, archived_at)
SELECT 'seed:' || h.id || ':impostos', h.id, 'Impostos', '#C4995B', NULL, 'fixos', NULL, 0, NULL
FROM households AS h
WHERE EXISTS (SELECT 1 FROM categories AS c WHERE c.household_id = h.id)
  AND NOT EXISTS (SELECT 1 FROM categories AS c WHERE c.household_id = h.id AND c.parent_id IS NULL
    AND (LOWER(c.name) IN ('impostos', 'imposto') OR c.id = 'seed:' || h.id || ':impostos'));
