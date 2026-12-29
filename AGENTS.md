<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Atlantis Portal

A messaging-first workspace for Atlantis Utility, a VoIP/ISP reseller in
Ventura County, CA. Split out of their ERP on 2026-11-22, because the
shared SMS inbox turned out to be the interesting part.

Nine tabs: dashboard, messages, contacts, employees, calendar, tasks,
notes, logs, settings. Everything else the ERP had — customers, leads,
tickets, projects, inventory, vault, UniFi, GDMS — was deliberately left
behind. Don't reintroduce it by accident when porting code across.

## What it talks to

**RingLogix** (`lib/ringlogix.ts`) is the phone system, and the one piece
of real infrastructure here. Credentials are the API user `api@277215`
with **Reseller** scope, plus a separate API application. Hard-won facts:

- `messagesession` and `message` are the SMS objects, keyed by **domain +
  user**. `user=*` returns the whole mailbox in one call — undocumented,
  but it works and is 54× cheaper than walking the subscriber list.
- Sending a text needs `type=sms` **and** `from_num`. Without them the
  PBX accepts the message as an internal *chat*, answers 202, and it
  never leaves the building.
- An accepted write answers **202 with an empty body**. `res.json()` on
  that throws; `pbxApiRaw` handles it.
- A group's far side is a **JSON array** of numbers, and a group is
  addressed by listing them comma-separated.
- `from_uid` names the extension that sent a message. `direction` is
  empty on internal chats, so direction is derived from `from_uid`.
- Timestamps are stored **UTC without a marker**.
- `messagesession/read` answers **429** to bursts ("try again in 1 seconds"), so anything that touches many conversations goes through one server route that retries (`/api/ringlogix/messages/read-all`), never one browser request each. `messagesession/update` with `last_status` does stick (verified 2026-12-17 on 15 sessions).
- Message reads are cached 5s, contacts 20s (and cleared on every contact
  write), everything else 3 minutes.
- **Contacts are per extension**, read with `user=<ext>`; `user=*` is the
  shared (company-wide) book, and a shared contact also appears in every
  extension's read with `"shared": true`. Contacts saved from Messages go
  into the conversation's extension (often 100), so the Contacts tab reads
  every book at once.
- **`contact/create` matches BY NAME within a book**: a second "John Smith"
  overwrites the first one's details instead of adding an entry (verified
  2026-11-23). The contacts route refuses a same-name save with a 409 until
  the caller confirms a replace (`lib/contact-save.ts`).
- **Shared (company-wide) contacts are created through v2**: v1 `contact/create`
  with `shared=yes` is accepted (200) but ignored and updates a same-name
  contact instead; v2 `POST /domains/{d}/contacts` with `name-first-name`,
  `name-last-name`, `phonenumber-cell`… answers 200 with the new `unique-id`
  and the contact is in the shared book (verified 2026-12-17, test contact
  deleted again with a 202). "Who can see this" on Add contact
  (`lib/contact-share.ts`): Just me = the saver's extension book, Selected
  people = a copy in each chosen person's book, Everyone = the shared book.
  Non-administrators see only the shared book and their own on Contacts.
- **Editing a contact goes through v2 by id**, which sidesteps the by-name
  match: `PUT /domains/{d}/users/{u}/contacts/{unique-id}` (or
  `/domains/{d}/contacts/{id}` for the shared book) is a partial update and
  answers 202; `DELETE` likewise. Fields are `name-first-name`,
  `name-last-name`, `email`, `company`, `phonenumber-cell/work/home`.
  RingLogix has **no notes field**, so contact notes live in the portal's
  `contact_notes` table, keyed `<book>:<unique-id>` (`updateContact`).
- Group senders: an inbound message in a group carries the individual
  sender in `from_num`.
- **MMS goes through v2, not the gateway.** The v1 gateway can't attach a
  file (`upload/create` returns nothing). The core server
  `core2-mia.ringlogix.com/ns-api/v2` (`RINGLOGIX_CORE_URL`) accepts our
  gateway token unchanged and takes the file inline: `POST
  /domains/{d}/users/{u}/messagesessions/{sid}/messages` with JSON `type:
  "mms"`, `from-number`, `destination`, base64 `data`, `mime-type`, `size`
  (`sendMedia`). Session ids are the same in v1 and v2. It answers 202 with
  no id, `message` must be non-empty, 409 = everyone opted out, 415 = the
  carrier refuses the file type. Verified 2026-11-23.
- **UC Inbox** (`conversation/read`, `lib/inbox.ts`) returns one
  extension's chats and voicemails; it refuses `user=*`, so the Inbox walks
  every extension **three at a time** (more answers 429). It never returns
  calls here: calls come from `cdr2/read` (`type` 0 out, 1 in, 3 internal;
  epoch-second times). Voicemail `filedate` is **UTC** despite the row's
  `TimeZone: US/Pacific` (checked against the call record). A recording's
  `remotepath` opens **without any login**, so it only ever goes through
  `/api/inbox/voicemail`, never to the browser.
- **Google Contacts sync** (`lib/google-contacts.ts`) writes into a
  person's own extension book with `contact/create`, so the by-name rule
  above is the whole design: the sync records on each `google_contacts` row
  which RingLogix name it wrote (`rl_*`) and touches nothing else; a
  same-name contact already there is a *clash*, left alone. Never "fix" a
  clash by overwriting. Batch upserts there send whole rows: supabase-js
  sets any column a row leaves out to null.
- **The portal phone** (`lib/phone.ts`, `components/phone/`) is WebRTC
  straight to RingLogix: SIP over WebSocket at
  `wss://core2-mia.ringlogix.com:9002` (dfw and sjc answer too; 443 does
  not). The browser registers as its own device `<ext>pt` on the person's
  extension, auth user = the device name, password =
  `device-sip-registration-password` from v2
  `GET /domains/{d}/users/{u}/devices/{device}`; `POST …/devices` creates
  one and RingLogix picks the password. **Those v2 device paths answer 404
  unless the URL has a query string** (same URL plus `?x=1` → 200; verified
  2026-11-24), so `coreApi` always adds one.
- **Ring groups list devices, not extensions.** The main numbers go to the
  auto attendant and on to call queues (500, 502, 503, 556…) whose agents
  are exact devices (`sip:102m@277215`), so a new device isn't rung by them.
  `joinRingGroups` (run at phone login) adds `<ext>pt` to every queue the
  person's other phones are in; v2 `POST /domains/{d}/callqueues/{q}/agents`
  with `callqueue-agent-id: "sip:<device>@<domain>"` answers 202 (verified
  2026-11-24; that the queue then *rings* the device is not yet verified).
- **Incoming calls don't reach the portal phone yet (2026-12-01).** With
  `<ext>pt` registered (and even as the only registration, and even listed
  by name as `sip:102pt@277215` in the extension's simultaneous ring), a
  call to ext 102 rang the desk phone and SNAP but RingLogix never sent the
  WSS device an INVITE: a JsSIP listener saw nothing but its own REGISTERs.
  Same core (core2-mia) for the call and the registration. Outbound works.
  Open question for RingLogix: what lets the core deliver INVITEs to a
  WSS-registered device (their SNAP.GO webphone device has push on).
- **Pickup workaround, parked** (`PICKUP_ENABLED = false` in
  `components/phone/PhoneProvider.tsx`, `/api/phone/ringing`): the portal
  can see its extension ringing (live calls, term-user = ext,
  `call-term-info: "alerting"`; via the auto attendant the call already
  carries an answer time) and directed pickup `*35<ext>` connects. But the
  core then re-INVITEs the browser with the media on a new port (same IP and
  fingerprint, `a=setup:active`) and no RTP decodes either way afterwards;
  answering re-offers with an ICE restart just gets another new port, in a
  loop. Verified 2026-12-01 with the user's cell.
- **JsSIP can't parse our numeric domain** (`sip:102pt@277215`): its grammar
  wants a host that starts with a letter, refuses the URI in config, and
  silently drops every reply carrying it. `lib/phone/sip-client.ts` patches
  `Grammar.parse` to retry with a placeholder host and restore the number.
  Don't "upgrade" around it without re-testing a REGISTER.
- **Call recordings and transcripts** (`lib/call-intel.ts`): every call on
  the domain is recorded (`*@277215`) and most are transcribed by RingLogix
  itself; v1 `cdr2` names the job (`transcription_job_id`) but not the SIP
  call-id both are filed under. Re-read the call from v2 with
  `/domains/{d}/cdrs?id=<cdr_id>` (the `/cdrs/{id}` path form ignores the id
  and returns the newest call). Recording: `/domains/{d}/recordings/<orig
  call-id>` → `file-access-url`, a signed link that opens without a login,
  so it only goes through `/api/calls/[id]/recording`. Transcript:
  `/domains/{d}/transcriptions?id=<job>&date=YYYYMM&callid=<orig>` →
  `call-intelligence-segments`. RingLogix's own summary isn't enabled here
  ("transcription,sentiment"), so Claude writes one (`ANTHROPIC_API_KEY`),
  cached in `call_summaries`. Verified 2026-11-24.
- **Call -> task** (`lib/call-tasks.ts`, run by the every-minute cron): for
  accounts with `accounts.ai_call_tasks` on (migration-call-tasks.sql turns
  it on for Atlantis only), answered outside calls of 20s+ that started
  after `ai_call_tasks_since` are read once their transcript is done;
  Claude (structured JSON output) decides whether a follow-up is owed and
  files a Follow-up task for whoever took the call (extension ->
  `phone_extensions` -> employee name; a RingLogix name matching a person
  also counts). `call_tasks` records every call looked at, so each is read
  once and a deleted task stays deleted.
- **Transfers** are SIP REFER from the browser (blind: `refer(target)`;
  warm: REFER with Replaces after a consult call). Both verified with a
  person on the line 2026-11-24: RingLogix answers 202 and hangs our legs
  up itself, often before its NOTIFY, so legs are marked transferred on the
  202. Transferring a call *with the auto attendant* to our own extension
  was refused 400 (`"Failed to find Target Session."`). Conferences are mixed in the browser (each leg is sent the mic
  plus the other leg's audio) and verified with two auto attendants.
- **Park** is a REFER to a park spot: queues 710-712 ("Park 1-3") behind the
  `sip:71?@*` "Directed-Parktrieve" rule (transferring parks, dialing picks
  up, then rings back the parker). Who's parked comes from v2
  `/domains/{d}/calls` (the call whose term user is the spot);
  `queuedcall/list` answers null even with a call parked. Verified with a
  person 2026-11-24.
- **Testing calls: 801 is not an auto attendant you can safely ring.** It
  forwards always to extension 100's *voicemail*, so test calls to it leave
  messages in Balijinder's mailbox, and can't be transferred or parked
  ("Failed to find Target Session" - nobody's there). A test browser closed
  without hanging up leaves the call up for minutes; end it with v2
  `DELETE /domains/{d}/users/{u}/calls/{orig-callid}` (202), and list what's
  live with `GET /domains/{d}/calls`.
- **Transferred calls** (`lib/inbox.ts` `transferOf`): the new leg dials the
  target with an `X` in front: cdr2 `orig_to_user: "X100"`, live
  `call-dialed-number: "X100"`. cdr2 `by_sub` is who transferred it (it
  is also the ring group or auto attendant on ordinary calls, so only an X
  leg counts as a transfer). An X target that's a park spot (7xx) is a
  park. v2 `/cdrs` says `call-disconnect-reason-text: "Transferred"` on the
  leg that was handed off. Seen 2026-12-01.
- **cdr2 `type: "2"`** is an outside call handed on to someone's voicemail
  (`term_to_uri: "VMail"`): `by_sub` is who handed it on (an auto attendant,
  queue or person), `term_sub` whose mailbox; `by_sub` = `term_sub` means it
  went straight there. It's the caller's call, not an internal one
  (`lib/inbox.ts`, seen 2026-12-17). Transcript segment fields can arrive as
  numbers, so `lib/call-intel.ts` reads them through `textOf`.
- **Live calls** are v2 `GET /domains/{d}/calls` (`loadLiveCalls`, cached
  4s, `/api/calls/live` for Inbox holders): `caller-id-number`,
  `call-orig-name`, `call-orig-user` (set when an extension placed it),
  `call-term-user`, `call-start-datetime`, `call-answer-datetime` (absent
  while ringing), `call-orig-info`/`call-term-info` ("active").
- **Phone setup** (`lib/provisioning.ts`, `/phones`, staff-only, Atlantis
  only for now): one form creates the extension (v2 `POST
  /domains/{d}/users`, `synchronous: yes`; required `user`,
  `name-first-name`, `name-last-name`, `email`, `user-scope`), a device on
  it, and the desk phone (v2 `POST /domains/{d}/phones`: MAC as 12 lower-case
  hex, `device-models-brand-and-model: "Yealink SIP-T54W"`,
  `device-provisioning-sip-uri-1: sip:<device>@<domain>`). Buttons go through
  RingLogix's button builder, like our existing phones: v2 `POST
  /domains/{d}/phoneconfiguration` with the MAC, brand, model, domain and
  `phoneconfiguration-buttons` (`-order`, `-type: linekey`, `-feature`
  line/park/blf, `-target` the extension or park spot, `-label`); our
  layout is key 1 the line, 2-4 Park 1-3 (710-712), then colleagues. A new
  user gets a default answer rule (sim-ring own devices) and voicemail
  answers no-answer by itself. Any failed step undoes the earlier ones.
  Queues and auto attendants are users too (with emails); people are
  filtered out against `/callqueues` and `/autoattendants`. `/phones/models`
  reports 0 buttons for most models. `GET /phones/{mac}` answers 200 even
  for an unknown MAC (`{device-provisioning-ndp-hostname:
  endpoints2-mia.ringlogix.com}`, the config server), so check the MAC in
  the body. Verified end to end with a test extension 198 and a
  locally-administered MAC 2026-12-02; whether a factory-fresh phone finds
  RingLogix on its own (Yealink RPS) is not yet verified.
- **Phone system area** (`/phone-system`, `lib/pbx/`, `/api/pbx/*`, staff
  only, any customer picked at the top): every change goes through
  `pbxWrite` (read, write, read back, check, log to `pbx_changes`), because
  RingLogix answers 202 "Accepted" even to writes it ignores. Verified on a
  test extension 2026-12-02: `PUT /users/{u}` is a partial update (name,
  caller ID, time zone, voicemail, `voicemail-login-pin`); answer rules are
  `PUT /users/{u}/answerrules/{timeframe}` (`*` = default) and **must carry
  `enabled: "yes"` and `is-active`** or nothing changes. Forward targets are
  `user_102`, `vmail_198`, `queue_500`, `aa_<name>` or a bare number;
  simultaneous-ring entries are `<OwnDevices>`, `102` or `102;delay=10`.
  Queues and attendants are users too; `lib/pbx/users.ts` says which.
  **There are webhooks after all**: v2 `/domains/{d}/subscriptions` lists a
  live one (the Teams SMS bot, model `message`), so Messages could stop
  polling; not yet tried.
  Part 2, verified 2026-12-02 on test objects: numbers are `PUT
  /phonenumbers/{n}` (send the whole dial rule; `to-user-residential` +
  destination user is how RingLogix routes to an extension, queue or menu);
  schedules are `POST /timeframes` (`synchronous: yes`), `PUT
  /timeframes/{id}`, `DELETE`, but **a time frame can't be renamed** (400).
  **Auto-attendant menus are written through v2 after all** (verified
  2026-12-03): a menu is an extension whose `dial-plan` is its own plan
  `<domain>_<ext>`, its keys are dial rules there (`Prompt_801002.Case_3`).
  `PUT /users/{aa}/autoattendants/{prompt}` merges keys (`remove: "yes"`
  deletes one); `POST /autoattendants` creates a menu once the extension is
  on its own plan first. The 2026-12-02 tests "failed" only because the
  test extension was on the company plan, so writes landed but couldn't be
  read back. The menu greeting is the extension's greeting at index = the
  prompt number. Deleting a dial plan does NOT delete its rules; delete
  them one by one first.
  **Undo** (`lib/pbx/undo.ts`): every change-log entry can be put back
  unless it's marked otherwise; an undo first checks the thing still looks
  the way that change left it, and refuses otherwise. Compare logged
  snapshots with sorted keys: jsonb reorders them. RingLogix shows some
  writes a moment late (agents, freed timeframe names), so `pbxWrite`
  re-reads a few times before calling a change unapplied.
  Part 3 (queues, verified on test queues): `POST /callqueues` on an
  existing user; `PUT /callqueues/{q}` once applied only some fields of a
  mixed body, so `updateQueue` re-sends what didn't stick one by one;
  agents are `user@domain` or `sip:device@domain`, logged in/out with
  `PATCH /agents/{id}/login|logout`, ordered with
  `callqueue-agent-dispatch-order-ordinal` (reads back as `ordinal-order`).
  Park spots are queues with dispatch type "Call Park" (710-719 only, the
  `sip:71?@*` rule). There is no paging-group API.
  Part 4 (verified 2026-12-03 on a test extension and phone): `PUT
  /phoneconfiguration/{mac}` replaces the whole button list (POST for a
  phone with none). Greetings and hold music are `POST /users/{u}/greetings`
  and `/moh` (domain or user) with `{synchronous, script, voice_id}` (TTS)
  or `{script, convert, encoding, base64_file}`; **a POST without `index`
  overwrites slot 1**, so the next free index is always sent; `PUT|DELETE
  .../{index}`. The greeting that plays is the user's
  `voicemail-greeting-index` (0 = standard). Voices: `GET
  /users/{u}/voices/en-US` (26). Uploads are capped at 3 MB because Vercel
  refuses bodies over 4.5 MB.
  Part 5 (verified 2026-12-03 on Atlantis, each change reverted): texting
  numbers are `PUT /smsnumbers/{n}` `{application: user|callqueue, dest}`;
  domain settings are `PUT /domains/{d}` (partial, 202). **E911 addresses
  can't be managed through the API here**: `POST /addresses/validate`
  answers `valid: false, reason: "Vendor not configured"`, so 911
  addresses are listed only.
- **Phone-system change requests (holiday closures, routing, menus) follow
  this process** (agreed 2026-12-23, first run: Hammerhead holiday closure,
  `pbx_jobs` / migration-pbx-jobs.sql):
  1. **Study, read-only.** Snapshot everything that touches a call: numbers
     and their treatment, every user's answer rules (raw, with
     `time_range_data`), timeframes, menus (keys, no-key / wrong-key,
     greetings), queues and agents, the domain dial plan, and the last ~40
     calls (`/cdrs`) to see the real path. Write the current flow in plain
     words. Missing nothing matters more than speed.
  2. **Plan and get approval.** Tell the user the current flow, the exact
     changes, what can't be done, and how it's put back. No live write
     before they say go.
  3. **Try it on AT Demo (284184) first** when it uses anything not yet
     proven, set up like the customer's (a number with treatment *User*
     skips time rules, unlike Time of Day numbers), and have the user call.
     Restore AT Demo afterwards and check it.
  4. **Make the change through `lib/pbx`** (pbxWrite: read, write, read
     back, logged in `pbx_changes`, undoable). Prefer changing existing,
     working pieces over adding new ones.
  5. **Verify 3 times**, ~20 s apart, against the snapshot: the intended
     differences are there and nothing else changed.
  6. **Record it** in `pbx_jobs`: request, flow before/after, snapshot, plan,
     trial, `change_ids`, the verification rounds, `revert_by` and the
     revert plan. A temporary change also gets a dated task on the Atlantis
     Tasks board. **The every-minute timer puts it back by itself**
     (`lib/pbx/jobs.ts` `runDueReverts`): once `revert_by` passes on a `done`
     job it undoes `change_ids` newest first through the change-log Undo,
     reads back 3 times against each change's `before`, marks the job
     `reverted` (or `failed`, never retried) and posts a `phone.reverted` /
     `phone.revert_failed` notification. Tried on AT Demo 2026-12-23 (number
     + greeting, and a v1 "Open" schedule cleared and restored).
  Learned on that first run (verified 2026-12-23): a rule for a new
  timeframe is added *after* existing ones and can't be reordered (v1/v2
  writes accepted, ignored); answer-rule paths can't address a timeframe
  name with a space (use v1 `answerrule` delete/update with `time_frame`,
  or name it without spaces); `user_<ext>` / `aa_<name>` forward targets are
  domain dial rules and may not exist (a bare extension works); a menu's
  `no-key-press` only takes `repeat`/`hangup` through the API; menus made
  with `POST /autoattendants` got prompt `Prompt_100` and didn't take
  forwarded calls; TTS voices without a language prefix ("Matthew") need
  `voice_language: en-US`.
- Which extension a person calls as lives in `phone_extensions`, admin-set
  in Edit Profile. Never on `employees.data`: any signed-in user can write
  that row, and the value decides whose SIP password the browser gets.
- **Phone keys, every kind** (`lib/pbx/buttons.ts`, verified 2026-12-04 on
  a throwaway phone; names from a survey of 403 customer phones):
  `line`, `shared_line`, `blf`, `park` (target = extension/spot),
  `speed_dial` (number), `dtmf` (digits), `queue_status` (target "", ALL
  queues; a queue given is dropped), `timeframe_status` (target = timeframe
  name, extra `{timeframe, targetUser}`, "" = the company's routing), and
  `""` = an unassigned key that holds its place. `button-locked: 1` is the
  padlock. BLF target "All" + `{dynamic: true}` fills the rest with every
  colleague. Sidecar keys are `type: expansion_module` and are left alone.
- **Fax** is Pangea behind RingLogix: v1 `fax/read` (domain) lists fax
  accounts (number, user, email flags, a `pangea` block with fax-to-email
  and email-to-fax settings; `E2FNOPASS`, `FAXTOEMAILEMAIL`). There is no
  v2 fax route, and no API here to list or send faxes: inbound arrives by
  email, outbound is email-to-fax. **We don't build on Pangea: our fax
  numbers are forwarded to HumbleFax**, which has a real API.
- **HumbleFax** (`api.humblefax.com`, docs on that page; Basic auth with
  `HUMBLEFAX_ACCESS_KEY:HUMBLEFAX_SECRET_KEY`; over 5 requests/s blocks the
  IP for 60s). It's one **reseller account for many customers**: `/numbers`
  lists 11 numbers, each with a `departmentName` (WDG, Sunset Dental,
  "Atlantis Fax Relay" 18057653002…) and the HumbleFax users who can see
  it; `/users/` has 27. `/incomingFaxes|sentFaxes?timeFrom&timeTo` (epoch
  seconds) search history; `/incomingFax/{id}` and `/sentFax/{id}` give
  details, `/download` the PDF. Sending is `/quickSendFax`, or `/tmpFax` +
  `/attachment/{tmpId}` + `/tmpFax/{tmpId}/send`. Webhooks (`/webhook`,
  max 10) are not set up yet. Customers already send by email (`source:
  "email"`). Read-only checks 2026-12-04.
  The Fax page (`/fax`, `lib/fax.ts`) shows an account only the numbers
  `fax_numbers` gives it (migration-fax.sql; Atlantis = 18057653002, the
  relay, which had no traffic in 120 days). Checked 2026-12-14: no number on
  any RingLogix domain (all 164) routes to HumbleFax; customers' fax lines
  reach it outside RingLogix. Atlantis's old fax number 805-941-0999 is still
  a RingLogix `to-connection` rule to Pangea (`central.ipfax.net`, fax to
  email for BS@) and rejects calls from HumbleFax ("Receiver fax number not
  valid - call rejected"); by the user's choice the relay 805-765-3002 is
  Atlantis's fax number, and 941-0999 is left alone. Lists filter by `toNumber` /
  `fromNumber`; a PDF is served only after checking its number is the
  account's. Portal sends carry a `uuid` that `fax_sends` maps to the
  sender's name. Webhooks carry no signature, so a receiver must put a
  secret in its URL.
- **IP fax (Pangea) can be set up and sent from** (2026-12-21, AT Demo 284184):
  v1 `fax/create` with `domain`, `user`, `phonenumber` (10 digits; `number`
  is 400 "Missing phonenumber") answers 202 and the account reads back with
  `fax/read`; `fax/update` answered 202 but changed nothing (fax-to-email and
  report emails are set by hand in the PBX portal, Fax → Settings). The number
  routes `to-connection` → `central.ipfax.net` (parameter = domain). Sending
  is email-to-fax only: mail `<10 or 11 digits>@ipfax.net` from the fax
  user's own email (body = cover sheet, subject dropped); there is no API for
  history or delivery results. `fax_numbers.provider = 'ipfax'` +
  `sender_email` (migration-fax-ipfax.sql) make `sendFax` go that way through
  Resend, and the Fax page lists only the portal's own sends (`fax_sends`).
- **Moving a phone between extensions** is Replace with "Move it here"
  (`takeOver`): the phone's entry and layout come off the extension it was
  on (snapshotted, undoable), then it's set up as the old phone's copy.
  `GET /phoneconfiguration/{mac}` is 404 for a phone with no layout and 429
  on bursts, so layouts are read through `readLayout` (retries, throws):
  a refused read must never pass for "no buttons". Verified 2026-12-03.
- **Forwarding is refused for "No Portal" users** (2026-12-03): answer
  rules (v2 `/users/{u}/answerrules`, v1 `answerrule/read`) and user
  timeframes answer 401 "Issue with timeframe access" (reason only in the
  Warning header) for every user whose `user-scope` is "No Portal" (41/41),
  on five customers sampled, and 200 for every other role (69/69). About 100
  customers hit it; a few with "No Portal" people read fine (Bread Basket,
  Golden State Flowers, Lemonwood), so it isn't the role alone. Not ours to fix: ask RingLogix. The user
  drawer opens without forwarding meanwhile. "No Portal" is just a role (no
  portal login), so those users are still people; inbound routes are the
  `system-` service code.
- **Terminated customers** have no marker on the domain (every v2 `/domains`
  field checked on all 164, 2026-12-17: all "Standard", none locked), but
  their numbers are released. v2 `GET /phonenumbers` with no domain lists
  every customer's numbers in one call (770 across 136 domains); the
  Accounts list hides a customer with none (`domainsWithNumbers`) unless it
  is suspended in the portal or someone has portal access.
- Transcript lines carry the extension that spoke (`ext`); `/api/calls/[id]`
  adds the portal person's email from `phone_extensions`, because the phone
  system's spelling of a name can differ from the portal's ("Balijinder" vs
  "Baljinder").
- Still refused: `domain/read`, `reseller/read` (v1). Messages polls, though
  v2 webhooks (`/subscriptions`) exist; see Phone system above.

**WhatsApp** (`lib/whatsapp.ts`, Meta's Cloud API, Graph v23.0) is an
`integrations` row with provider `whatsapp` per account: config
`phoneNumberId`, `wabaId`; secret `accessToken` (a System User token; the
24-hour one dies), `appSecret`. Meta posts to that row's private URL
`/api/whatsapp/hook/<token>`; the token doubles as Meta's verify token,
and every POST is checked against `X-Hub-Signature-256` (HMAC of the raw
body with the app secret). `getByHookHash` takes the provider, so a
WhatsApp URL can't post contacts and vice versa. Messages live in
`whatsapp_messages` (migration-whatsapp.sql) and join the Messages inbox
as conversations with `channel: "whatsapp"` and session id `wa:<wa_id>`,
so access rules, notes, tags and tasks work unchanged; the thread, send,
read and media calls switch to `/api/whatsapp/*`. Free-form replies are
only allowed 24 hours after the customer's last message; otherwise (and to
start a conversation) only an approved template (`/api/whatsapp/templates`).
Webhook security checked on the dev server 2026-12-07; not yet run against a
real WhatsApp number.

**Microsoft Teams chats** (`lib/teams.ts`, `/api/teams/*`) join Messages
per person: each reads and answers their OWN one-to-one, group and meeting
chats through Graph with delegated `Chat.ReadWrite`, redeemed from the
`outlook_refresh` cookie (`lib/microsoft/graph.ts`, one access token per
scope). Nothing is stored; session ids are `teams:<chat id>`. A route refuses
when the Microsoft account in the cookie isn't the signed-in person (shared
computer): connecting, or signing in with Microsoft, records the account's
object id on the login (`app_metadata.ms_oid`, `lib/microsoft/link.ts`), so
a portal email that differs from the Microsoft sign-in name still works.
`/api/teams/admin-consent` lets an Atlantis admin approve Chat.ReadWrite for
the whole tenant (MS_CALENDAR_TENANT_ID is Atlantis's own tenant).
The other way round (calls and texts reaching Teams) is ConnectToTeams, not
RingLogix: a domain-wide v2 subscription posts every text to
`smsbot.connecttoteams.com` (checked 2026-12-15: 345 posts, 5 errors), and
devices `101t`/`102t` exist but are unregistered. Per-person on/off goes
through ConnectToTeams' own API (api.connecttoteams.com: `/sms/enableSMSServiceForUser`,
`/enterprise/configureUser`, `/provisioning/disableCallingForUser/<upn>`,
`/enterprise/v3/getUserRegistrationsForTenant`), which needs a ClientId/Secret
from ConnectToTeams support plus an API admin login. Not built yet. No consent yet = 409 `code: "connect"`, and Messages offers
"Connect Teams" (`/api/outlook-calendar/connect?next=messages`). Team
channels are deliberately out: they'd need tenant-wide
`ChannelMessage.Read.All`. Not yet run against a real Teams account.

**Zoho CRM** (`lib/integrations/providers.ts`): a Self Client's id and
secret plus a grant code made with `ZOHO_SCOPES`; `prepareSecret` swaps the
code for a refresh token on save (the code dies in minutes and is never
kept). The data centre picks the accounts server; the token answer names
the API server. Reads Contacts and Leads (v7, 200 a page). Not yet run
against a real Zoho account.

**Microsoft** signs people in (Supabase `azure` provider) and provides the
calendar. The refresh token lands in the `outlook_refresh` cookie. Every
grant that writes that cookie must request the same scopes
(`lib/microsoft/scopes.ts`), or one flow silently narrows another's token.

**Supabase** is this app's own project — *not* the ERP's. See the README
for which migrations to run.

- **The assistant** (`lib/ai/assistant.ts`, `lib/ai/act.ts`, `/api/ai/chat|act`,
  `components/assistant/Assistant.tsx`, the "Ask" button in the top bar, Ctrl+J):
  one chat, typed or spoken (the browser's own speech recognition). The model
  only reads, and every lookup goes through the portal's own API routes with
  the asker's own sign-in, so it sees exactly what they can. Anything that
  changes something comes back as a card with "Do it" (tasks, meetings on the
  portal calendar, texts, contacts); phone-system changes go to the
  phone-system assistant's plan, then a separate Approve. Atlantis staff only
  for customers' phone systems. The ERP shows the same panel and passes
  requests through (`ERP/lib/portal-assistant.ts`) with `PORTAL_URL` +
  `PBX_SERVICE_TOKEN` and `x-acting-as`; `currentCaller` (lib/tenancy.ts)
  accepts that as the named Atlantis administrator, and only them.
  Conversations are saved per person by email (`ai_chats`, migration-ai-chats.sql,
  `/api/ai/chats`), so History is the same in both apps. Each reply carries a
  hidden `context` (what it looked up) that the panel sends back with the next
  few turns, which is how follow-ups ("call him back") keep the thread. A
  phone-system plan can be answered or changed (`revisePlan`, "Update plan"):
  the old plan is discarded and a new one made from a fresh study. Changing a
  specific-dates schedule's dates (`set_dates`) and undoing it was verified on
  a throwaway AT Demo schedule 2026-12-24.
  Speed (measured 2026-12-24): the model takes 1-8 s a turn; the waits were
  phone-system reads. Every mailbox takes ~9 s (calls ~1 s), a customer's
  study ~16 s read one extension at a time (now 3 at a time, ~5 s). Slow reads
  are saved in `snapshots` (migration-snapshots.sql, `lib/snapshots.ts`):
  served from the copy and refreshed after the response; the overview copy is
  dropped by every `pbxWrite`, voicemails are refreshed by the every-minute
  timer for accounts with the assistant on.
  **AI features are switched per account** in Settings → AI features
  (`lib/ai/features.ts`, `/api/settings/ai` with `{ feature, on }`): the
  assistant (`ai_assistant`), call summaries (`ai_call_summaries`,
  migration-ai-features.sql; off = no new summaries and our saved ones
  hidden) and follow-up tasks from calls (`ai_call_tasks`; turning it on
  resets `ai_call_tasks_since`). All start off. Atlantis has only the
  assistant on (2026-12-24).
  Off per account until an administrator turns it on in Settings → Workspace
  (`accounts.ai_assistant`, migration-ai-assistant.sql); while off the Ask
  button doesn't show and `/api/ai/*` refuse. Needs `ANTHROPIC_API_KEY` in the
  portal's own settings (the ERP's copy isn't used).

**The phone app** (`mobile/`, Capacitor 9, `com.atlantisutility.portal`) is
the live portal in a native shell (`server.url`), so portal releases reach it
without a store update. The portal detects it by `window.Capacitor`
(`lib/native-app.ts`); `app/layout.tsx` then adds `html.native-app` and
`viewport-fit=cover`, and `globals.css` pads `.app-shell`, `.safe-y`, full-screen
overlays and `.safe-bottom`/`.safe-top` floaters by the safe-area insets
(env() is 0 everywhere else). Plugins are reached as `Capacitor.Plugins.*`
(no npm package in the portal). Push: phones register through
`/api/push/devices` (`push_devices`, migration-push.sql); `lib/push.ts` sends
via FCM v1 (`FIREBASE_SERVICE_ACCOUNT`) and APNs (`APNS_KEY`, `APNS_KEY_ID`,
`APNS_TEAM_ID`); the every-minute timer's `runDuePushTexts` notifies new
inbound texts under the Messages access rules. Android builds without
google-services.json crash on `register()`, so the app's user agent says
`push-on`/`push-off` and the portal only registers on `push-on`. Windows
can't create the iOS SPM symlinks; `cap sync ios` on the Mac build recreates
them. `mobile/` is excluded from tsconfig, lint and `.vercelignore`.
Sign-in in the app: Google refuses OAuth inside an embedded web page, so
`oauthSignIn` (lib/auth-context.tsx) opens Google/Microsoft in the phone's
browser (`@capacitor/browser`) with `redirectTo …/auth/callback?app=1`; the
callback, seeing `app=1` without the app's user agent, serves a page that
opens `com.atlantisutility.portal://auth/callback?code=…`, and
`NativeAuthReturn` loads `/auth/callback?code=…` inside the app, where the
PKCE verifier lives (verified on the Android emulator 2026-12-27). Google
sign-in is NOT enabled in the portal's Supabase project at all (authorize
answers 400 "provider is not enabled", web included). `PORTAL_APP_URL`
points a test build at a local portal (`http://10.0.2.2:3005` from the
emulator, which also needs `allowedDevOrigins` while testing). Local Android
builds: JDK 21 + SDK in `%LOCALAPPDATA%\AtlantisAndroid`, AVD `AtlantisTest`.

**The desktop app** (`desktop/`, Electron, `com.atlantisutility.portal.desktop`)
is the live portal in a window for Windows and Mac, like the phone app. The
portal sees it as `window.atlantisDesktop` (`desktop/preload.js`,
`lib/desktop-app.ts`) and the `AtlantisPortalDesktop/<version>` user agent.
`components/native/DesktopBridge.tsx` polls `/api/desktop/alerts` every 30 s
(new texts, voicemails, missed calls under the Messages/Activity rules, plus
the unread count) for notifications and the dock/taskbar badge, and carries
out the app's commands (notification clicks, `tel:`/`sms:` links). Closing
hides to the tray. Sign-in with Microsoft/Google opens the computer's browser
and returns through `atlantisportal://` (`/auth/callback?app=desktop`). Only
an installed copy claims `atlantisportal://`, and `tel:`/`sms:` only when
switched on in the tray menu: a test run once took over this PC's tel: links.
Builds: `.github/workflows/desktop.yml`; signing and the public releases repo
for downloads and updates are in `desktop/README.md`. `desktop/` is excluded
from tsconfig, lint and `.vercelignore`.

## House rules worth knowing

- **Every request acts on one account** (docs/PORTAL-PLAN.md). The account
  - and its RingLogix domain - comes from `currentCaller()` in
  `lib/tenancy.ts`, through the actor `require*` returns (`actor.accountId`,
  `actor.domain`) or `tenantDomain()`; never from the request, never from
  `ourDomain()` (`npm run lint` fails if that appears outside
  `lib/ringlogix.ts` / `lib/tenancy.ts`). Every service-role read or write
  of a per-customer table names `account_id`; background jobs take it from
  the row. The database applies the same rule (`erp_current_account()`,
  a restrictive "same account" policy per table). A customer's
  Administrator runs their own team; only an Administrator on the home
  account is staff (`requireStaffAdmin`). Extension numbers, session ids
  and contact ids repeat across customers: key anything by account first.

- **One design system** (`app/globals.css`), matching the website
  (`altantis` repo, `src/styles/tokens.css`): Manrope for text, LINE Seed
  (`font-display`) for page titles and the wordmark, a warm off-white page
  and the Atlantis orange `#df3700` (`text-brand-strong` for orange text on
  a tint or small type), colour tokens
  (`bg-surface`, `text-fg-muted`, `border-line`, `bg-brand`, `bg-tint-*`/
  `text-ink-*`…) that switch with dark mode by themselves, and the building
  blocks `.btn` (+ `btn-primary|secondary|ghost|brand|danger`, `btn-sm`,
  `btn-icon`), `.input`, `.field-label`, `.card`, `.badge` (+ `badge-*`).
  Use them instead of restating padding, radius and colour; never a hex
  class or `bg-white` (those only darken if they're in the old override
  list at the bottom of the file).
- **Tags are per account** (`lib/message-tags.ts`, `message_tag_sets`,
  migration-message-tags.sql, `/api/message-tags`, "Manage tags"): one row
  holds the whole ordered list; no row = the built-in six. Conversations
  and tasks store the tag's key, which survives a rename; read tags in the
  browser through `useMessageTags()`, never a fixed list. Keys `urgent` and
  `resolved` still drive task priority and Done.
- **Calendar tags** (`calendar_tags`, migration-calendar-tags.sql, `/api/calendar/tags`) use the account's conversation tags: a day (`day:YYYY-MM-DD`) is the team's, an Outlook meeting is stored under the tagger's email; portal meetings keep tags on the task card. An event takes its first tag's colour. Calendar connections are managed in Settings → Calendars.
- **Contact avatars and sources** (`lib/contact-meta.ts`, migration-contact-meta.sql adds columns to `contact_notes`): Google-synced contacts are recognised from `google_contacts` (`rl_*` names), portal-added ones are recorded after `contact/create` by reading the book back for the id, anything else shows as "Phone system".
- **Avatars** (`lib/avatars.ts`, `public/avatars`, `PersonAvatar`): 48
  Microsoft Fluent Emoji 3D people (MIT, 256px PNGs). A person's pick is
  `employees.data.avatar`; without one, the default comes from the set for
  `data.gender` (optional, set by them or an admin) or the neutral set,
  chosen by email. Never infer gender from a name.
- **React Compiler lint is on.** `react-hooks/set-state-in-effect` is an
  error: derive state, or use lazy initial state — never `setState` in an
  effect.
- **Page access** is a list of hrefs on the employee record
  (`lib/nav-pages.ts`). A page missing from `NAV_PAGES` is reachable by
  everyone; a newly added page is in nobody's saved list until it is
  ticked in Edit Profile — administrators included.
- **Identity is by email**, never `employee_id`: administrators have a
  null one.
- **Passwords for people outside Microsoft** (`lib/passwords.ts`): an
  administrator sets one (`/api/auth/admin-password`), temporary by default
  via `app_metadata.must_change_password`, which `requireEmployee` /
  `requireAdmin` and AuthGuard all refuse until `/api/auth/my-password`
  clears it. A person changes their *own* password through their own
  session (`updateUser`): the admin API's password change ends every
  session the login has, signing them straight out.
- **Portal notifications** (`lib/portal-events.ts`, `portal_events`,
  migration-portal-events.sql, `/api/notifications`, the bell,
  `/notifications`): only portal changes (users, access, passwords,
  extensions, accounts, tags, integrations), recorded by the API route that
  made the change with `recordEvent` (best-effort, never fails the change);
  adding a user is written by the browser, so a database trigger records that
  one. No browser policy on the table. Administrators see their own account;
  Atlantis staff see every account with an account filter. "Seen" is per
  browser (`notifs.seen:<email>`). Don't name partners (RingLogix, Claude,
  HumbleFax…) in anything people see: say "the phone system", "AI features",
  "the fax service".
- **What a person sees is set in Edit Profile** (administrators only; the
  employee guard in migration-private-and-scopes.sql stops self-edits):
  Messages access (`data.messagesScope`, `lib/messages/scope.ts`: all,
  selected numbers plus their own colleague chats, or colleagues only;
  enforced in `allows()` / `requireConversation`, a conversation shared by
  name always shows), AI assistant abilities (`data.aiAccess`,
  `lib/ai/abilities.ts`, filtering tools and "Do it" cards; Billing is a
  read-only invoice lookup), dashboard tiles (`data.dashboard`; newer
  tiles are opt-out entries like `-reply`), and a texting number
  (`/api/messages/numbers`, routes the number to their extension through
  `assignSms`). Notes are their author's and recipients' only.
- `lib/db` reads go through `selectAll`, because PostgREST silently
  truncates a plain select at 1000 rows.
- Commit message scope names the changed area — `feat (messages): …` —
  never a generic `(app)`.
- Verify against the running app, not by reading the code. Nearly every
  bug in the messaging work was invisible in the source and obvious the
  moment it rendered.
