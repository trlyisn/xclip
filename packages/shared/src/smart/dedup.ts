/**
 * Produces a canonical string strictly for computing the blind deduplication HMAC.
 * Normalizes line endings (CRLF / CR -> LF) and trims outer whitespace while
 * leaving the encrypted clip's original plaintext completely untouched.
 */
export function canonicalizeForDedup(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim();
}
