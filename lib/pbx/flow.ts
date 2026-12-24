/**
 * A call flow as a diagram: each path is one situation ("Open hours",
 * "Christmas Day") and the steps a call takes from the caller to where it
 * ends. The phone-system assistant writes these alongside its plain-words
 * flows (pbx_jobs.ai.diagram_before / diagram_during); the panel, the
 * Assistant page and the job emails draw them. Shared by server and browser.
 */

export const FLOW_KINDS = ["caller", "number", "schedule", "menu", "key", "queue", "ring", "extension", "voicemail", "message", "outside", "hangup"] as const;
export type FlowKind = (typeof FLOW_KINDS)[number];
export interface FlowNode { kind: FlowKind; label: string; detail: string }
export interface FlowPath { when: string; nodes: FlowNode[] }

/** Whatever the model or an old job stored, as clean paths (unknown kinds become "extension"). */
export function flowPaths(v: unknown): FlowPath[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 6).map((p) => {
    const o = (p ?? {}) as { when?: unknown; nodes?: unknown };
    const nodes = (Array.isArray(o.nodes) ? o.nodes : []).slice(0, 8).map((n) => {
      const x = (n ?? {}) as { kind?: unknown; label?: unknown; detail?: unknown };
      const kind = (FLOW_KINDS as readonly string[]).includes(String(x.kind)) ? (String(x.kind) as FlowKind) : "extension";
      return { kind, label: String(x.label ?? "").slice(0, 60), detail: String(x.detail ?? "").slice(0, 120) };
    }).filter((n) => n.label);
    return { when: String(o.when ?? "").slice(0, 80), nodes };
  }).filter((p) => p.nodes.length);
}

/** Labels that appear in `during` but nowhere in `before`: what the change introduces. */
export function changedLabels(before: FlowPath[], during: FlowPath[]): Set<string> {
  const had = new Set(before.flatMap((p) => p.nodes.map((n) => n.label.toLowerCase())));
  return new Set(during.flatMap((p) => p.nodes.map((n) => n.label.toLowerCase())).filter((l) => !had.has(l)));
}

/** Ready-made JSON schema for one list of paths (structured output). */
export const FLOW_SCHEMA = {
  type: "array",
  items: {
    type: "object",
    additionalProperties: false,
    required: ["when", "nodes"],
    properties: {
      when: { type: "string" },
      nodes: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["kind", "label", "detail"],
          properties: { kind: { type: "string", enum: FLOW_KINDS }, label: { type: "string" }, detail: { type: "string" } },
        },
      },
    },
  },
} as const;
