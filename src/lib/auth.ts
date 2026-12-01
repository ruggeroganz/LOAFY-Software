export const SESSION_COOKIE = "loafy_session";

/** The cookie value that proves someone entered the current password. Changing the password signs everyone out. */
export async function sessionToken(password: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`loafy-session|${password}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
