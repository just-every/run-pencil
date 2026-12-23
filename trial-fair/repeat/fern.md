# NOTES, Fern, Maple Grove Parents' Association

## Thu 11 March
- Did: made `craft-saturday` (4 places, $25, deadline 18 March 23:59 Chicago = 2027-03-19T04:59:00Z) and `craft-saturday-waiting-list`; confirmation email; `limitMessage` with the waiting list address. Both publishes were held, Dana approved both.
- Why two forms and not one with a branch: build-a-form.md, "The last place", says an answer that needs no payment also takes a place. A waiting-list branch in the paid form would use up the 4 places, and the form would shut with it. This is only a half-sentence in the docs; `publish.targetCompletedResponses` says "on a payment form paid ones", which reads as the opposite.
- Docs/tool silent: does a web address inside `limitMessage`, `closedMessage` or a step's `helperText` become a link you can tap? `set_messages` says only "Plain text". agents.md says "say where the waiting list is", not how. I could not see any page, so I put the address on the welcome screen as well and asked Dana to tap it.
- `publicUrl` is null for a draft, so I had to guess the waiting list's address from the approval's host name to write it in the other form before both were approved.
- A payment form needs no consent to publish, though the tool text says "Keep required consent on every purchase path". I left it out; Dana gave no terms.
- `held` answer is clear: address, expiry, requestState.
- Dana tapped the address: it is a link. So plain text does link; nothing in the docs or in `set_messages` says so.
- The approval page did not show Dana the words of the confirmation email (docs: "The approval names the confirmation email"). She had to ask me for the text after she had said yes. I pasted it from `flows.read` formSettings. An approval should show subject and body, and the full-page words.
- Told Dana (Thu): two yes links in order; then the one newsletter address and a request to test the tap.

## Fri 12 March
- `sign_ups` gave `held: 1, heldPaid: 1`: a parent (Mei Lin) had paid but sat in quarantine: no place, no email, not in `counted`. I can see neither name nor reason. Only Dana could release it. `outside.list` said nothing about it at all, so an agent that is woken by that list alone would miss a paid parent. `list` shows `heldResponses` but not that it is paid.
- No tool answer gives the address of the page where a person releases it. I built it from agents.md (`/app/flows/{flowId}/results`); it worked.
- Price $25 to $30 (Dana): changed welcome text, payment step, confirmation email, waiting list text; published both again, held twice, `targetCompletedResponses` = 4 - 2 = 2 and the deadline again. agents.md "Keep the number of places" was right and clear.
- Easy to miss: price stands in five places (welcome text, payment prompt, unitAmount, minimum/maximum, email); nothing warns when they differ.
- Dana saw it herself: Selma's open $25 checkout + 2 new = 5 children. Pencil counts each publication apart, the old one keeps its own 4. No tool ends one open checkout or caps the form as a whole. I asked for a publish with 1 place (held). Dana did not approve it over the weekend.
- `unresolved/pending` does not say when the checkout runs out. I told Dana "normally after a day" from general knowledge of Stripe, not from the docs. (It did: 24 h.)
- Told Dana: release the held one; 2 approvals; why 2 places; Selma; the 5th-child risk.

## Mon 15 March
- Full by itself: 4 paid (2 x $25, 2 x $30), form `closed`, 4 confirmations `accepted`. Selma's checkout `expired`.
- Danger: my held publish "1 place" still waits; approving it now might sell a fifth place. I have no tool to withdraw my own request; I could only ask Dana not to press yes / to reject.
- All four families have the same postal address in `sign_ups`. Told Dana to check before mailing.
- Dana asked me to take my request back. No tool for that. `flow.draftVersion` had not moved when the form closed itself, so the old approval might still have run and sold a 5th place. I made a harmless draft edit (new `closedMessage`, not live) to make it stale, then repeated the call: `approval_rejected`: Dana had already declined it herself. Side effect: form now shows unpublished changes. Wrong turn: I should have repeated the call first.
- There is no way to look at my own waiting requests; I learn their state only by repeating the identical call.
- Exact hours for the treasurer: `sign_ups` gives `submittedAt` and `paidAt` in UTC plus `timeZone`; clocks changed on 14 March between the sign-ups, so I converted by hand per date (-6 h Friday, -5 h Monday). A local time next to the UTC one would avoid mistakes.
- `confirmation: null` for Selma: she heard nothing from Pencil. Pencil sends nobody a "your payment ran out" email and I cannot write to her; gave Dana words to send.
- `accepted` is only "the mail service took it"; said so to Dana.
- Dana says I forgot the hours; they were in the message before, she had not read it (messages crossed / too long). Sent again as a short list alone. My lesson: one answer per message for a phone.

## Tue 16 March
- Omar Haddad joined the waiting list (first). Four paid unchanged. Told Dana in short, nothing to decide.
- Dana wanted other words on the full page. agents.md has the exact trick (set both `limitMessage` and `closedMessage`, publish with a passed `deadlineAt`); it worked, `history.admission` = closed/deadline. But it feels upside down to press 'publish' on a form that must stay shut; I had to explain it to Dana. A 'change the words of the closed page' action would be better.
- `closedMessage` limit is 300 characters; text plus address just fitted.
- "Unpublished changes" (from my voiding edit) worried Dana. Nothing says who changed what or what differs.
- Waiting list has no email, Omar only saw the last page. Dana wants none.
- After publishing again, `currentLimits.counted` is 0 and `list.completedResponses` 0: the 4 sold places are visible only in `sign_ups`. `finishedOnEarlier` is 0 too, although 4 people finished on earlier publications (it counts only after the new one).
- "Can nobody get in?": `history` answers well for new starts. No tool says whether somebody who began on an old publication can still finish; `results.sessions.unfinished` shows 1.
- Dana asked if parents had answered me: I have no mailbox, nor does Pencil receive replies.
- Reminder promised: 17 April sign-up, on Mon 22 March.
- After this the tool said the weeks are over. Not done, still open: the 22 March reminder for 17 April (I had not scheduled it anywhere; Pencil has no reminders), the address answers from the four families, daily look at the waiting list until 18 March.

## What Pencil could not do for this association
- One limit of places across all publications of a form. Each has its own count, so a price change opens the door to a 5th child.
- End or reserve an open card checkout from the agent side, or say when it runs out.
- One form with a paid path (limited) and a free waiting-list path (unlimited).
- Tell a parent whose payment ran out that there is no place; write to one parent at all, except a fixed-text feedback invitation.
- Release or even name a quarantined, paid parent through the agent.
- Withdraw, list or replace an agent's own waiting requests.
- Show an agent the public page as a parent sees it.
- Offer a freed place to the first person on the waiting list, or remind Dana of a date (not found in the docs; not tried).

## Workarounds
- Two forms joined by a typed address in the full-page text and welcome text; Dana tested the tap.
- 4 minus sold as the new limit, twice worked out by hand; asked for one place less while one checkout was open.
- 'Publish' with a passed closing time to change words on a closed page.
- A dummy draft edit to make an old approval useless.
- UTC to Chicago time by hand across the clock change.
- Small script `day.mjs` to turn the long `sign_ups` answers into one line per family.
