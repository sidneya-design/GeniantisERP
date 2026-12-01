-- Cadastro de funcionários: vínculo "Terceiro" (prestadores e parceiros de fora da organização).
--  * is_third_party: a pessoa é terceira (não é funcionária da organização).
--  * third_party_company: empresa ou organização do terceiro (opcional).
--  * Quem pode ver e alterar segue as regras que já existem na tabela employees (módulo Funcionários).
-- Rode DEPOIS da 20261201000060. Pode ser rodada mais de uma vez.
-- Para desfazer: supabase/rollback/20261201000061_desfazer_employees_third_party.sql

ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS is_third_party BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS third_party_company VARCHAR(150);
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_employees_third_party_company') THEN
        ALTER TABLE public.employees ADD CONSTRAINT chk_employees_third_party_company
            CHECK (third_party_company IS NULL OR length(trim(third_party_company)) BETWEEN 1 AND 150);
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_employees_third_party ON public.employees (is_third_party) WHERE is_third_party;
