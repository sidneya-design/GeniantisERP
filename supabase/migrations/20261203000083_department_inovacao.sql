-- Novo departamento: Inovação.
-- Pode ser rodada mais de uma vez.

INSERT INTO public.departments (name) VALUES ('Inovação')
ON CONFLICT (name) DO NOTHING;
