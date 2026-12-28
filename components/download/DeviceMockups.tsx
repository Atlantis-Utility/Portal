/* eslint-disable @next/next/no-img-element */
/**
 * The hero picture on Get the app: a laptop and a phone showing the portal,
 * drawn with the portal's own colour tokens so it follows light and dark mode.
 * Illustration only; every name and number in it is made up.
 */

const CONVERSATIONS = [
  { name: "Jordan Lee", text: "Can we move it to 3pm?", time: "9:41", avatar: "w03", unread: true },
  { name: "Sunset Dental", text: "Thanks, see you Monday", time: "9:12", avatar: "n05" },
  { name: "Marco Ruiz", text: "Invoice received 👍", time: "8:55", avatar: "m04" },
  { name: "Priya Shah", text: "Is the new line live?", time: "Yday", avatar: "w09" },
  { name: "Ocean Cafe", text: "Order for Friday", time: "Yday", avatar: "n11" },
];

function Avatar({ id, size }: { id: string; size: string }) {
  return <img src={`/avatars/${id}.png`} alt="" className={`${size} rounded-full bg-surface-3 shrink-0`} />;
}

function Line({ w, tone = "bg-fill-strong" }: { w: string; tone?: string }) {
  return <span className={`block h-[5px] rounded-full ${tone} ${w}`} />;
}

function LaptopScreen() {
  return (
    <div className="flex h-full bg-canvas text-left">
      {/* sidebar */}
      <div className="w-[15%] border-r border-line bg-surface p-[3%] flex flex-col gap-[7%]">
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-brand" />
          <Line w="w-8" tone="bg-fg/70" />
        </span>
        {[true, false, false, false, false, false].map((active, i) => (
          <span key={i} className={`flex items-center gap-1 rounded-[4px] px-1 py-[3px] ${active ? "bg-brand-tint" : ""}`}>
            <span className={`w-1.5 h-1.5 rounded-[2px] ${active ? "bg-brand" : "bg-fill-strong"}`} />
            <Line w={["w-7", "w-9", "w-6", "w-8", "w-7", "w-5"][i]} tone={active ? "bg-brand/60" : "bg-fill-strong"} />
          </span>
        ))}
      </div>
      {/* conversation list */}
      <div className="w-[34%] border-r border-line bg-surface flex flex-col">
        <div className="px-[6%] py-[5%] border-b border-line">
          <p className="text-[7px] font-bold text-fg leading-none">Messages</p>
          <span className="mt-1.5 block h-[9px] rounded-[3px] bg-surface-2 border border-line" />
        </div>
        {CONVERSATIONS.map((c, i) => (
          <div key={c.name} className={`flex items-center gap-1.5 px-[6%] py-[4%] ${i === 0 ? "bg-brand-tint/60" : ""}`}>
            <Avatar id={c.avatar} size="w-4 h-4" />
            <div className="min-w-0 flex-1">
              <p className="text-[6px] font-semibold text-fg leading-tight truncate">{c.name}</p>
              <p className="text-[5.5px] text-fg-muted leading-tight truncate">{c.text}</p>
            </div>
            <div className="flex flex-col items-end gap-0.5">
              <span className="text-[5px] text-fg-subtle">{c.time}</span>
              {c.unread && <span className="w-1.5 h-1.5 rounded-full bg-brand" />}
            </div>
          </div>
        ))}
      </div>
      {/* thread */}
      <div className="flex-1 flex flex-col">
        <div className="flex items-center gap-1.5 px-[4%] py-[3.5%] border-b border-line bg-surface">
          <Avatar id="w03" size="w-4 h-4" />
          <p className="text-[6.5px] font-semibold text-fg">Jordan Lee</p>
          <span className="ml-auto rounded-full bg-tint-green text-ink-green text-[5px] font-semibold px-1.5 py-[1px]">Open</span>
        </div>
        <div className="flex-1 p-[4%] pr-[24%] flex flex-col gap-1.5 justify-end">
          <span className="self-start max-w-[70%] rounded-[6px] rounded-bl-[2px] bg-surface border border-line px-1.5 py-1 text-[5.5px] text-fg">
            Hi! Is the appointment still on for today?
          </span>
          <span className="self-end max-w-[70%] rounded-[6px] rounded-br-[2px] bg-brand text-white px-1.5 py-1 text-[5.5px]">
            Yes, we&apos;ll see you at 2pm.
          </span>
          <span className="self-start max-w-[70%] rounded-[6px] rounded-bl-[2px] bg-surface border border-line px-1.5 py-1 text-[5.5px] text-fg">
            Can we move it to 3pm?
          </span>
        </div>
        <div className="m-[4%] mt-0 flex items-center gap-1 rounded-[5px] border border-line bg-surface px-1.5 py-1">
          <Line w="w-1/2" tone="bg-fill" />
          <span className="ml-auto w-3 h-3 rounded-full bg-brand" />
        </div>
      </div>
    </div>
  );
}

function PhoneScreen() {
  return (
    <div className="h-full bg-canvas flex flex-col text-left">
      <div className="pt-6 px-3 pb-2 bg-surface border-b border-line">
        <p className="text-[11px] font-bold text-fg font-display">Messages</p>
        <span className="mt-1.5 block h-[14px] rounded-[5px] bg-surface-2 border border-line" />
      </div>
      <div className="flex-1 bg-surface">
        {CONVERSATIONS.slice(0, 5).map((c, i) => (
          <div key={c.name} className={`flex items-center gap-2 px-3 py-[7px] border-b border-line-soft ${i === 0 ? "bg-brand-tint/60" : ""}`}>
            <Avatar id={c.avatar} size="w-6 h-6" />
            <div className="min-w-0 flex-1">
              <p className="text-[8px] font-semibold text-fg leading-tight truncate">{c.name}</p>
              <p className="text-[7px] text-fg-muted leading-tight truncate">{c.text}</p>
            </div>
            {c.unread && <span className="w-2 h-2 rounded-full bg-brand" />}
          </div>
        ))}
      </div>
      <div className="flex justify-around items-center py-2 border-t border-line bg-surface">
        {[true, false, false, false].map((a, i) => (
          <span key={i} className={`w-3 h-3 rounded-[4px] ${a ? "bg-brand" : "bg-fill-strong"}`} />
        ))}
      </div>
    </div>
  );
}

export default function DeviceMockups() {
  return (
    <div className="relative w-full max-w-[640px] mx-auto pb-[6%] select-none" aria-hidden="true">
      {/* laptop */}
      <div className="relative w-[82%]">
        <div className="rounded-t-[16px] bg-zinc-900 dark:bg-zinc-800 p-[2.2%] pb-[2.6%] shadow-[0_30px_60px_-25px_rgba(0,0,0,0.45)] ring-1 ring-black/10 dark:ring-white/15">
          <div className="relative aspect-[16/10] overflow-hidden rounded-[6px] bg-canvas">
            <LaptopScreen />
          </div>
        </div>
        <div className="relative mx-[-5%] h-[14px] rounded-b-[14px] bg-gradient-to-b from-zinc-300 to-zinc-400 dark:from-zinc-600 dark:to-zinc-700 shadow-md">
          <span className="absolute left-1/2 top-0 -translate-x-1/2 w-[16%] h-[5px] rounded-b-[6px] bg-zinc-400/80 dark:bg-zinc-800/80" />
        </div>
        {/* notification */}
        <div className="absolute -top-4 right-[-10%] w-[46%] min-w-[170px] rounded-[12px] bg-surface border border-line shadow-lg p-2.5 flex gap-2 items-start">
          <span className="w-7 h-7 rounded-[8px] bg-brand flex items-center justify-center shrink-0">
            <svg viewBox="0 0 24 24" className="w-4 h-4 text-white" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-fg leading-tight">New text · Jordan Lee</p>
            <p className="text-[10.5px] text-fg-muted leading-snug truncate">Can we move it to 3pm?</p>
          </div>
        </div>
      </div>
      {/* phone */}
      <div className="absolute right-0 bottom-0 w-[24%] rounded-[24px] bg-zinc-900 dark:bg-zinc-800 p-[1.4%] shadow-[0_25px_50px_-20px_rgba(0,0,0,0.55)] ring-1 ring-black/10 dark:ring-white/15">
        <div className="relative aspect-[9/19] overflow-hidden rounded-[19px] bg-canvas">
          <span className="absolute top-1.5 left-1/2 -translate-x-1/2 w-[34%] h-[10px] rounded-full bg-zinc-900 dark:bg-zinc-800 z-10" />
          <PhoneScreen />
        </div>
      </div>
    </div>
  );
}
