-- Limite de tipo e tamanho nos arquivos (o navegador já conferia; agora o Supabase também recusa).
--  * Termos, notas fiscais, contratos e licenças de imagem: só PDF, até 10 MB (contratos até 15 MB).
--  * Anexo de comunicado: PDF, imagens e documentos do Office, até 10 MB. Sem HTML, SVG,
--    executáveis ou compactados (evita espalhar arquivo perigoso pelo e-mail oficial).
--  * Fotos (avatars) já tinham limite (2 MB, webp/jpeg/png).
--  * Não afeta arquivos já guardados. Seguro rodar a qualquer momento.
-- Rode depois da 20261202000078_audit_mask_personal.sql. Pode ser rodada mais de uma vez.

UPDATE storage.buckets SET file_size_limit = 10485760, allowed_mime_types = ARRAY['application/pdf']
 WHERE id IN ('asset-terms', 'maintenance-invoices', 'employee-documents');

UPDATE storage.buckets SET file_size_limit = 15728640, allowed_mime_types = ARRAY['application/pdf']
 WHERE id = 'supplier-contracts';

UPDATE storage.buckets SET file_size_limit = 10485760, allowed_mime_types = ARRAY[
    'application/pdf',
    'image/jpeg', 'image/png', 'image/webp', 'image/gif',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain', 'text/csv'
] WHERE id = 'communication-files';

-- Conferência
SELECT id, public, file_size_limit, allowed_mime_types FROM storage.buckets ORDER BY id;
