/** Web Crypto getRandomValues is available on HTTP LAN origins, unlike randomUUID. */
export function makeToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
