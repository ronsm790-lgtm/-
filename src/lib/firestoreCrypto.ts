// Client-side cryptographic & ID utilities for direct Cloud Firestore authentication & persistence.
// Pure module — safe to run in both browser and Node.js test environments without DOM globals.

export const INITIAL_OWNER_USERNAME = 'admin2023';
export const INITIAL_OWNER_SALT = 'al-muntadhar-2023-salt';
// Precomputed SHA-256 hex digest of `${INITIAL_OWNER_SALT}:${initialPassword}` (never store plaintext credentials in source)
export const INITIAL_OWNER_HASH =
  '33f14e8912b7c797dfa938daa461758c266beb5a29a1531502b4dc0dbaf41556';
export const INITIAL_OWNER_EMAIL = 'ronsm799@gmail.com';

// Pure JS SHA-256 fallback in case subtle crypto is unavailable in a non-HTTPS preview context
function rightRotate(value: number, amount: number): number {
  return (value >>> amount) | (value << (32 - amount));
}

function sha256PureJs(message: string): string {
  const bytes = new TextEncoder().encode(message);
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = '';

  const words: number[] = [];
  const asciiBitLength = bytes.length * 8;

  const hash: number[] = [];
  const k: number[] = [];
  let primeCounter = 0;

  const isComposite: Record<number, number> = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) {
        isComposite[i] = candidate;
      }
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }

  const padded = new Uint8Array(bytes.length + 1 + ((64 - ((bytes.length + 9) % 64)) % 64) + 8);
  padded.set(bytes, 0);
  padded[bytes.length] = 0x80;

  const highBits = Math.floor(asciiBitLength / 0x100000000);
  const lowBits = asciiBitLength >>> 0;
  const lenOffset = padded.length - 8;
  padded[lenOffset] = (highBits >>> 24) & 0xff;
  padded[lenOffset + 1] = (highBits >>> 16) & 0xff;
  padded[lenOffset + 2] = (highBits >>> 8) & 0xff;
  padded[lenOffset + 3] = highBits & 0xff;
  padded[lenOffset + 4] = (lowBits >>> 24) & 0xff;
  padded[lenOffset + 5] = (lowBits >>> 16) & 0xff;
  padded[lenOffset + 6] = (lowBits >>> 8) & 0xff;
  padded[lenOffset + 7] = lowBits & 0xff;

  for (let i = 0; i < padded.length; i += 4) {
    words.push(
      ((padded[i] << 24) | (padded[i + 1] << 16) | (padded[i + 2] << 8) | padded[i + 3]) | 0
    );
  }

  for (let j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0, 8);

    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15];
      const w2 = w[i - 2];

      const a = hash[0];
      const e = hash[4];
      const temp1 =
        (hash[7] +
          (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
          ((e & hash[5]) ^ (~e & hash[6])) +
          k[i] +
          (w[i] =
            i < 16
              ? w[i]
              : (w[i - 16] +
                  (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                  w[i - 7] +
                  (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
                0)) |
        0;
      const temp2 =
        ((rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
          ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]))) |
        0;

      hash.unshift((temp1 + temp2) | 0);
      hash.pop();
      hash[4] = (hash[4] + temp1) | 0;
    }

    for (let i = 0; i < 8; i++) {
      hash[i] = (hash[i] + oldHash[i]) | 0;
    }
  }

  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }
  return result;
}

export async function sha256Hex(input: string): Promise<string> {
  if (typeof globalThis.crypto?.subtle !== 'undefined') {
    const data = new TextEncoder().encode(input);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return sha256PureJs(input);
}

export function generateRandomHex(bytesLength = 16): string {
  const bytes = new Uint8Array(bytesLength);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function hashPasswordWithSalt(
  password: string,
  salt?: string
): Promise<{ salt: string; hash: string }> {
  const useSalt = salt || generateRandomHex(12);
  const hash = await sha256Hex(`${useSalt}:${password}`);
  return { salt: useSalt, hash };
}

export async function verifyPasswordHash(
  password: string,
  salt: string,
  expectedHash: string
): Promise<boolean> {
  const computed = await sha256Hex(`${salt}:${password}`);
  return computed === expectedHash;
}

export function deriveDeterministicStudentId(inquiryCode: string): number {
  const clean = String(inquiryCode || '').trim();
  const digitsOnly = clean.replace(/\s+/g, '');
  if (/^\d{1,12}$/.test(digitsOnly)) {
    const n = Number(digitsOnly);
    if (Number.isSafeInteger(n) && n > 0) {
      return n;
    }
  }
  // 52-bit positive FNV-1a-style deterministic integer hash
  let h1 = 0x811c9dc5;
  let h2 = 0x1000193;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  const combined = ((h1 & 0xfffff) * 0x100000000) + h2;
  return combined > 0 ? combined : 1;
}

export function decodeJwtPayloadUnsafe(jwt: string): Record<string, unknown> | null {
  try {
    const parts = jwt.split('.');
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 ? '='.repeat(4 - (b64.length % 4)) : '';
    const binary = atob(b64 + pad);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const json = new TextDecoder().decode(bytes);
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToUtf8(b64: string): string {
  const binary = atob(b64);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
