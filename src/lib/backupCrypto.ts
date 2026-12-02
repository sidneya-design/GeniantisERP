/**
 * Arquivo de cópia de segurança: JSON → gzip → AES-256-GCM com chave derivada da senha (PBKDF2).
 * Tudo acontece no navegador do Admin; o servidor nunca vê a senha nem o arquivo.
 * Formato: "GNTBK001" (8 bytes) + sal (16) + IV (12) + dados criptografados.
 */

const MAGIC = new TextEncoder().encode('GNTBK001');
const ITERATIONS = 310_000;

async function deriveKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([data]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export async function encryptBackup(payload: unknown, passphrase: string): Promise<Blob> {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  const gz = await pipe(json, new CompressionStream('gzip'));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, gz));
  return new Blob([MAGIC, salt, iv, cipher], { type: 'application/octet-stream' });
}

export class WrongPassphraseError extends Error {}

export async function decryptBackup<T>(file: Blob, passphrase: string): Promise<T> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const magic = new TextDecoder().decode(bytes.slice(0, 8));
  if (magic !== 'GNTBK001') throw new Error('Este arquivo não é uma cópia de segurança do GeniantisERP.');
  const salt = bytes.slice(8, 24);
  const iv = bytes.slice(24, 36);
  const key = await deriveKey(passphrase, salt);
  let gz: Uint8Array;
  try {
    gz = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, bytes.slice(36)));
  } catch {
    throw new WrongPassphraseError('Senha do backup incorreta (ou arquivo danificado).');
  }
  const json = await pipe(gz, new DecompressionStream('gzip'));
  return JSON.parse(new TextDecoder().decode(json)) as T;
}

export const toBase64 = async (blob: Blob): Promise<string> => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

export const fromBase64 = (b64: string, type: string): Blob => {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
};
