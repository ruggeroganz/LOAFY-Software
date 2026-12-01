/** Microsoft 365 mail (send and read one mailbox) through Microsoft Graph with an app registration. */
import type { Services } from "../fulfil";
import type { InboxEmail } from "./google";

export function microsoftConfigured(): boolean {
  const env = process.env;
  return Boolean(env.MS_TENANT_ID && env.MS_CLIENT_ID && env.MS_CLIENT_SECRET && env.MS_MAILBOX);
}

async function graph<T>(path: string, init: RequestInit = {}): Promise<T> {
  const tokenRes = await fetch(`https://login.microsoftonline.com/${process.env.MS_TENANT_ID}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: process.env.MS_CLIENT_ID!,
      client_secret: process.env.MS_CLIENT_SECRET!,
      scope: "https://graph.microsoft.com/.default",
    }),
  });
  if (!tokenRes.ok) throw new Error(`Microsoft sign-in failed (HTTP ${tokenRes.status})`);
  const { access_token } = (await tokenRes.json()) as { access_token: string };
  const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(process.env.MS_MAILBOX!)}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json", Prefer: 'outlook.body-content-type="text"', ...init.headers },
  });
  if (!res.ok) throw new Error(`Microsoft mail request failed (HTTP ${res.status}): ${(await res.text()).slice(0, 200)}`);
  return (res.status === 202 || res.status === 204 ? {} : await res.json()) as T;
}

export function sendMailBody(message: Parameters<NonNullable<Services["mailer"]>["send"]>[0]) {
  return {
    message: {
      subject: message.subject,
      body: { contentType: "Text", content: message.text },
      toRecipients: [{ emailAddress: { address: message.to } }],
      attachments: (message.attachments ?? []).map((file) => ({
        "@odata.type": "#microsoft.graph.fileAttachment",
        name: file.filename,
        contentType: file.contentType,
        contentBytes: Buffer.from(file.content).toString("base64"),
      })),
    },
    saveToSentItems: true,
  };
}

export const microsoftMailer: NonNullable<Services["mailer"]> = {
  async send(message) {
    await graph("/sendMail", { method: "POST", body: JSON.stringify(sendMailBody(message)) });
  },
};

type GraphMessage = {
  id: string;
  subject?: string;
  from?: { emailAddress?: { address?: string; name?: string } };
  toRecipients?: { emailAddress?: { address?: string } }[];
  body?: { content?: string };
};

/** Everything that arrived in the inbox over the last few days. */
export async function recentMicrosoftEmails(days = 7): Promise<InboxEmail[]> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const query = new URLSearchParams({
    $filter: `receivedDateTime ge ${since}`,
    $orderby: "receivedDateTime desc",
    $top: "50",
    $select: "id,subject,from,toRecipients,body",
  });
  const { value } = await graph<{ value: GraphMessage[] }>(`/mailFolders/inbox/messages?${query}`);
  return value.map((m) => ({
    id: m.id,
    from: m.from?.emailAddress?.address ?? "",
    fromName: m.from?.emailAddress?.name ?? "",
    to: (m.toRecipients ?? []).map((r) => r.emailAddress?.address ?? "").filter(Boolean),
    subject: m.subject ?? "",
    text: m.body?.content ?? "",
  }));
}
