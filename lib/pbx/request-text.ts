/**
 * A phone-system plan's request as stored: what staff first asked, then (after
 * each "Update plan") the earlier plan and every reply, in tags the planner
 * reads. These pull the parts back out for people to read.
 */

/** What staff originally asked, without the earlier plan and replies a revision adds. */
export function baseRequest(request: string): string {
  return request.split("\n\n<previous_plan>")[0];
}

/** The request as people read it: what was asked, then each later answer. */
export function askedText(request: string): string {
  const replies = staffReplies(request);
  return [baseRequest(request), ...replies.map((r) => `Then: ${r}`)].join("\n");
}

/** The replies staff gave to earlier plans, oldest first. */
export function staffReplies(request: string): string[] {
  return [...request.matchAll(/<staff_reply>\n([\s\S]*?)\n<\/staff_reply>/g)].map((m) => m[1]);
}
