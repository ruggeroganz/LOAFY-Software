/** Gmail (send and read) through a Google OAuth refresh token. */
import type { Attachment, Services } from "../fulfil";

export function gmailConfigured(): boolean {
  const env = process.env;
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REFRESH_TOKEN);
}

async function accessToken(): Promise<string> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      refresh_token: process.env.GOOGLE_REFRESH_TOKEN!,
    }),
  });
  if (!res.ok) throw new Error(`Google sign-in failed (HTTP ${res.status})`);
  return ((await res.json()) as { access_token: string }).access_token;
}

async function gmail<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
  });
  if (!res.ok) throw new Error(`Gmail request failed (HTTP ${res.status}): ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
}

const header = (value: string) => (/^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value).toString("base64")}?=`);

/** Builds a plain-text email with optional attachments as a MIME message. */
export function mimeMessage(message: { to: string; subject: string; text: string; attachments?: Attachment[] }): string {
  const boundary = "loafy-ops-boundary";
  const body = [
    `To: ${message.to}`,
    `Subject: ${header(message.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(message.text).toString("base64"),
  ];
  for (const file of message.attachments ?? []) {
    body.push(
      `--${boundary}`,
      `Content-Type: ${file.contentType}; name="${file.filename}"`,
      `Content-Disposition: attachment; filename="${file.filename}"`,
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from(file.content).toString("base64"),
    );
  }
  body.push(`--${boundary}--`, "");
  return body.join("\r\n");
}

export const gmailMailer: NonNullable<Services["mailer"]> = {
  async send(message) {
    await gmail("messages/send", { method: "POST", body: JSON.stringify({ raw: Buffer.from(mimeMessage(message)).toString("base64url") }) });
  },
};

type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[] };
type Message = { id: string; payload?: Part & { headers?: { name: string; value: string }[] } };

function plainText(part: Part | undefined): string {
  if (!part) return "";
  if (part.mimeType === "text/plain" && part.body?.data) return Buffer.from(part.body.data, "base64url").toString("utf8");
  return (part.parts ?? []).map(plainText).filter(Boolean).join("\n");
}

export type InboxEmail = { id: string; from: string; fromName: string; to: string[]; subject: string; text: string };

const address = (headerValue: string) => (headerValue.match(/<([^>]+)>/)?.[1] ?? headerValue).trim().toLowerCase();

/** Everything that arrived in the inbox over the last few days. */
export async function recentGmailEmails(days = 7): Promise<InboxEmail[]> {
  const list = await gmail<{ messages?: { id: string }[] }>(`messages?maxResults=50&q=${encodeURIComponent(`in:inbox newer_than:${days}d`)}`);
  const emails: InboxEmail[] = [];
  for (const { id } of list.messages ?? []) {
    const message = await gmail<Message>(`messages/${id}?format=full`);
    const find = (name: string) => message.payload?.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? "";
    emails.push({
      id,
      from: address(find("from")),
      fromName: find("from").replace(/<[^>]+>/, "").replace(/"/g, "").trim(),
      to: find("to").split(",").map(address).filter(Boolean),
      subject: find("subject"),
      text: plainText(message.payload),
    });
  }
  return emails;
}
