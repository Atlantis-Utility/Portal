/**
 * Every system the Integrations page knows about.
 *
 * Shared by the browser and the server. A provider is "available" once it
 * has a connector in lib/integrations/providers; the rest are listed so
 * people can see what's planned and reach them meanwhile through a webhook
 * (most CRMs can call one) or Zapier / Make / n8n.
 */

export type ProviderId =
  | "hubspot"
  | "google_sheets"
  | "webhook_in"
  | "webhook_out"
  | "whatsapp"
  | "teams"
  // Planned:
  | "salesforce" | "zoho" | "pipedrive" | "freshsales" | "activecampaign" | "copper"
  | "gohighlevel" | "monday" | "airtable" | "calendly" | "quickbooks" | "stripe"
  | "dynamics" | "zapier" | "make" | "n8n";

export type ProviderCategory = "Messaging" | "CRM" | "Spreadsheets" | "Webhooks & automation" | "Scheduling" | "Billing";

/** A field the person fills in to connect. */
export interface ConnectField {
  key: string;
  label: string;
  /** Secret fields are encrypted and never shown again. */
  secret?: boolean;
  multiline?: boolean;
  placeholder?: string;
  help?: string;
  optional?: boolean;
}

export interface Provider {
  id: ProviderId;
  label: string;
  category: ProviderCategory;
  blurb: string;
  available: boolean;
  /** What to fill in to connect. Empty for providers that need none. */
  fields: ConnectField[];
  /** Whether it brings contacts in on a schedule. */
  syncs: boolean;
  /** How to get the credential, for the connect form. */
  howTo?: string[];
  /**
   * Connected by each person for themselves (Teams, through their own
   * Microsoft sign-in), not once for the account with a key.
   */
  personal?: boolean;
}

const syncMinutesField: ConnectField = {
  key: "syncMinutes",
  label: "Sync every (minutes)",
  placeholder: "60",
  help: "0 turns automatic syncing off; you can still sync by hand.",
  optional: true,
};

export const PROVIDERS: Provider[] = [
  {
    id: "teams",
    label: "Microsoft Teams",
    category: "Messaging",
    blurb: "Read and reply to your Microsoft Teams chats from Messages, alongside your texts. Each person connects their own account and sees only their own chats.",
    available: true,
    personal: true,
    syncs: false,
    fields: [],
  },
  {
    id: "whatsapp",
    label: "WhatsApp",
    category: "Messaging",
    blurb: "Send and receive WhatsApp messages in Messages, alongside your texts, using your own WhatsApp Business number.",
    available: true,
    syncs: false,
    fields: [
      { key: "phoneNumberId", label: "Phone number ID", placeholder: "123456789012345", help: "In Meta's developer dashboard: WhatsApp → API Setup, under the number. Not the phone number itself." },
      { key: "wabaId", label: "WhatsApp Business Account ID", placeholder: "102345678901234", help: "On the same page. Needed for templates (to start a conversation)." },
      { key: "accessToken", label: "Permanent access token", secret: true, multiline: true, help: "A System User token from Meta Business Settings with whatsapp_business_messaging and whatsapp_business_management. The temporary 24-hour token stops working tomorrow." },
      { key: "appSecret", label: "App secret", secret: true, help: "The Meta app's App Secret (App settings → Basic). Every message Meta sends here is checked against it." },
    ],
    howTo: [
      "In developers.facebook.com, open (or create) a Business app with the WhatsApp product, and add your business number under WhatsApp → API Setup.",
      "Copy the Phone number ID and WhatsApp Business Account ID from that page.",
      "In Meta Business Settings → System users, create a user, give it the app and the WhatsApp account, and generate a permanent token with whatsapp_business_messaging and whatsapp_business_management.",
      "Copy the App secret from App settings → Basic, then save. You'll get a callback URL and verify token to paste into WhatsApp → Configuration → Webhook, subscribed to \"messages\".",
    ],
  },
  {
    id: "hubspot",
    label: "HubSpot",
    category: "CRM",
    blurb: "Import HubSpot contacts so incoming texts and calls are matched to the right person.",
    available: true,
    syncs: true,
    fields: [
      {
        key: "token",
        label: "Private app access token",
        secret: true,
        placeholder: "pat-na1-…",
        help: "Needs the crm.objects.contacts.read scope.",
      },
      syncMinutesField,
    ],
    howTo: [
      "In HubSpot: Settings → Integrations → Private Apps → Create a private app.",
      "Scopes: tick crm.objects.contacts.read (and crm.objects.companies.read if you like).",
      "Create it, then copy the access token and paste it here.",
    ],
  },
  {
    id: "google_sheets",
    label: "Google Sheets",
    category: "Spreadsheets",
    blurb: "Import people from a Google Sheet, such as a contact list, billing list or appointment schedule.",
    available: true,
    syncs: true,
    fields: [
      {
        key: "serviceAccount",
        label: "Service account key (JSON)",
        secret: true,
        multiline: true,
        placeholder: "{ \"type\": \"service_account\", … }",
        help: "Set up once by an administrator. Each sheet is then shared with the account's email.",
      },
      {
        key: "sheetUrl",
        label: "Sheet link",
        placeholder: "https://docs.google.com/spreadsheets/d/…",
      },
      {
        key: "range",
        label: "Tab name",
        placeholder: "Sheet1",
        optional: true,
        help: "The first row must be headings. Columns named like Name, Phone, Email and Company are found automatically.",
      },
      syncMinutesField,
    ],
    howTo: [
      "In Google Cloud Console: create a project, enable the Google Sheets API.",
      "IAM & Admin → Service Accounts → create one → Keys → Add key → JSON. Paste the file's contents here.",
      "Share your sheet with the service account's email (it ends in .iam.gserviceaccount.com), as Viewer.",
    ],
  },
  {
    id: "webhook_in",
    label: "Incoming webhook",
    category: "Webhooks & automation",
    blurb: "A private URL that any system can send contacts or events to, including Zapier, Make, n8n and most CRM workflow tools.",
    available: true,
    syncs: false,
    fields: [],
  },
  {
    id: "webhook_out",
    label: "Outgoing webhook",
    category: "Webhooks & automation",
    blurb: "Notify another system when activity happens here, such as a scheduled text being sent.",
    available: true,
    syncs: false,
    fields: [
      { key: "url", label: "Send events to (URL)", placeholder: "https://hooks.zapier.com/…" },
      {
        key: "signingSecret",
        label: "Signing secret",
        secret: true,
        optional: true,
        help: "If set, each request carries an X-Portal-Signature header (HMAC-SHA256 of the body) to prove it came from here.",
      },
    ],
  },
  {
    id: "zoho",
    label: "Zoho CRM",
    category: "CRM",
    blurb: "Import Zoho CRM contacts and leads so texts and calls are matched to the right person. Read-only; nothing is written back to Zoho.",
    available: true,
    syncs: true,
    fields: [
      { key: "dataCenter", label: "Data centre", placeholder: "com", help: "Where the Zoho account lives: com (US), eu, in, com.au, jp, ca, sa or uk. It's the end of the address you sign in at: crm.zoho.com is com." },
      { key: "clientId", label: "Client ID", placeholder: "1000.XXXXXXXXXX" },
      { key: "clientSecret", label: "Client secret", secret: true },
      { key: "code", label: "Grant code", secret: true, optional: true, help: "Made in the Self Client and good for a few minutes, so paste it and save straight away. Only needed to connect, or to reconnect." },
      syncMinutesField,
    ],
    howTo: [
      "Sign in to api-console.zoho.com with the Zoho CRM account, then Add Client → Self Client → Create.",
      "Copy the Client ID and Client Secret into this form.",
      "On the Generate Code tab, enter the scope ZohoCRM.modules.contacts.READ,ZohoCRM.modules.leads.READ,ZohoCRM.users.READ, pick 10 minutes and press Create.",
      "Paste that code as the grant code and save straight away.",
    ],
  },
  // ── Planned ──
  ...([
    ["salesforce", "Salesforce", "CRM"],
    ["pipedrive", "Pipedrive", "CRM"],
    ["freshsales", "Freshsales", "CRM"],
    ["activecampaign", "ActiveCampaign", "CRM"],
    ["copper", "Copper", "CRM"],
    ["gohighlevel", "GoHighLevel", "CRM"],
    ["dynamics", "Microsoft Dynamics 365", "CRM"],
    ["monday", "Monday CRM", "CRM"],
    ["airtable", "Airtable", "Spreadsheets"],
    ["calendly", "Calendly", "Scheduling"],
    ["quickbooks", "QuickBooks", "Billing"],
    ["stripe", "Stripe", "Billing"],
    ["zapier", "Zapier", "Webhooks & automation"],
    ["make", "Make", "Webhooks & automation"],
    ["n8n", "n8n", "Webhooks & automation"],
  ] as const).map(([id, label, category]): Provider => ({
    id,
    label,
    category,
    blurb: ["zapier", "make", "n8n"].includes(id)
      ? "Available now through webhooks: send to an incoming webhook, or add an outgoing webhook with its URL."
      : "Direct integration is planned. In the meantime, it can send data through an incoming webhook.",
    available: false,
    syncs: false,
    fields: [],
  })),
];

export function providerById(id: string): Provider | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

/** Events an outgoing webhook can be told about. */
export const OUTGOING_EVENTS = [
  { key: "workflow.run", label: "A scheduled text ran" },
  { key: "contacts.synced", label: "A sync finished" },
  { key: "webhook.received", label: "An incoming webhook was received" },
] as const;
export type OutgoingEvent = (typeof OUTGOING_EVENTS)[number]["key"];

/** What the Integrations page gets for one connection. Never the secret. */
export interface IntegrationView {
  id: string;
  provider: ProviderId;
  name: string;
  enabled: boolean;
  config: Record<string, unknown>;
  hasSecret: boolean;
  lastSyncAt: string | null;
  lastStatus: "never" | "ok" | "error";
  lastError: string;
  contactCount: number;
  createdByName: string;
  createdAt: string;
}

export interface IntegrationEvent {
  id: string;
  at: string;
  kind: string;
  ok: boolean;
  summary: string;
}
