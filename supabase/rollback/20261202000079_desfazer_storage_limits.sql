-- Desfaz a 20261202000079_storage_limits.sql (tira os limites de tipo e tamanho).
UPDATE storage.buckets SET file_size_limit = NULL, allowed_mime_types = NULL
 WHERE id IN ('asset-terms', 'maintenance-invoices', 'employee-documents', 'supplier-contracts', 'communication-files');
