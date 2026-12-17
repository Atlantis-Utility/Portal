"use client";

import { useRouter } from "next/navigation";
import { UserRoundPlus } from "lucide-react";
import { formatPhone } from "@/lib/utils";

/**
 * "Share a contact" in a conversation: choose someone on the Contacts page
 * and their details go into the message box as text, to check before
 * sending. Plain text reads on every phone; a contact-card file doesn't
 * survive every carrier.
 */

export interface BookContact {
  user?: string;
  first_name?: string;
  last_name?: string;
  company?: string;
  work_phone?: string;
  cell_phone?: string;
  home_phone?: string;
  email?: string;
  contact_id?: string;
  shared?: boolean | string;
}

const nameOf = (c: BookContact) => `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim() || c.company || "Unnamed";
const digits = (s?: string) => (s ?? "").replace(/\D/g, "");

/** The text that goes into the message. */
export function contactText(c: BookContact): string {
  const lines = [nameOf(c)];
  if (c.company && c.company !== nameOf(c)) lines.push(c.company);
  if (digits(c.cell_phone)) lines.push(`Mobile: ${formatPhone(c.cell_phone)}`);
  if (digits(c.work_phone)) lines.push(`Work: ${formatPhone(c.work_phone)}`);
  if (digits(c.home_phone)) lines.push(`Home: ${formatPhone(c.home_phone)}`);
  if (c.email?.trim()) lines.push(`Email: ${c.email.trim()}`);
  return lines.join("\n");
}

/** Where a picked contact waits for the conversation it's going into. */
export const sharePendingKey = (sessionId: string) => `share:pending:${sessionId}`;

/** Stores a contact's details for that conversation's message box. */
export function setPendingShare(sessionId: string, text: string) {
  try { sessionStorage.setItem(sharePendingKey(sessionId), JSON.stringify({ t: Date.now(), text })); } catch { /* private mode */ }
}

/** What was chosen to share in this conversation in the last few minutes, if anything. */
export function readPendingShare(sessionId: string): string {
  try {
    const raw = sessionStorage.getItem(sharePendingKey(sessionId));
    if (!raw) return "";
    const { t, text } = JSON.parse(raw) as { t: number; text: string };
    if (Date.now() - t > 5 * 60_000) { sessionStorage.removeItem(sharePendingKey(sessionId)); return ""; }
    return text ?? "";
  } catch { return ""; }
}

/**
 * The button in the reply bar: opens Contacts to choose someone, and
 * Contacts sends you back here with their details in the message box.
 */
export default function ShareContact({ sessionId, label, disabled }: { sessionId: string; label: string; disabled?: boolean }) {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => router.push(`/contacts?${new URLSearchParams({ share: sessionId, to: label })}`)}
      disabled={disabled}
      data-tip="Share a contact's details in this conversation"
      aria-label="Share a contact"
      className="btn btn-secondary btn-icon shrink-0"
    >
      <UserRoundPlus />
    </button>
  );
}
