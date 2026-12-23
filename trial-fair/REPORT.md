# A spring fair and a holiday camp on Pencil 0.7.43

**Would the owner run it on Pencil alone? No. With Pencil and the agent together: “yes, nearly”. How many statements to them were false: not counted yet. The fresh checker was stopped before it judged one. Those seen in passing are listed below.**

## GO ON HERE

**Done**
1. The stand-ins and the moved clock, proved with one small case (`company/proof.mjs`).
2. The whole play: 1 March to 2 April 2027, 220 submissions, on a frozen build of v0.7.43. All agents finished.
3. Fifteen cures, one commit each (table below).
4. A new agent and a new owner repeated what had failed, four evenings on a mended build. That build held the cures down to “Say how to change the words on the page of a full form”. The last four came after it.

**Next, in this order**
1. **The fresh checker.** Give a new agent `company/check/CHECK.md` and the folder it speaks of, nothing else. It needs no running company:
   ```
   mkdir -p /root/play/run2/check && cd /root/run-pencil/trial-fair
   base64 -d evidence/checker-files.tar.xz.b64 | tar -xJ -C /root/play/run2/check
   cp evidence/chat.txt evidence/true-record.json company/check/CHECK.md /root/play/run2/check/
   ```
   Set its counts beside the first month: 593 statements, 9 false, 2 misleading. Put them in `result.json` and in the first line of this page.
2. **Repeat the last four cures with a new agent** (approval words, “Stays shut”, “Limit reached”, phone after a stop). Only their tests have run.
3. **The Stripe comparison.** See “Fault of the stand-in” below. The list order is put right in `company/stripe.mjs`, and nobody has run the comparison since.
4. `sources.lock.json`, in a commit of its own: `node scripts/edition-authoring/cli.mjs changes`, then `lock`, then `source:check`. Its toolchain value must stay that of the parent commit. Until then `source:check` fails, as expected.
5. Shorten this page to one page and bring the folder under the 200 KB the brief asks for.

**The company on a new machine.** The played store itself is not here, so a play starts from its first day; the evidence of the finished one is complete. The scripts expect the repository at `/root/run-pencil`, its pinned Node and pnpm in `$HOME/.toolchain`, the reaper at `$HOME/reap`, Chrome at `/usr/bin/google-chrome` and Playwright at `/opt/node-tools/node_modules/playwright`.
```
cd /root/run-pencil && corepack pnpm@10.12.4 run build
bash trial-fair/company/put-back.sh                       # /root/rig, a certificate, a frozen build
export NO_PROXY=127.0.0.1,localhost
# the short repeat (11 to 16 March)
mkdir -p /root/play/again2
node -e 'require("fs").writeFileSync("/root/play/again2/state.json",JSON.stringify({clock:Date.parse("2027-03-11T10:00:00-06:00"),day:"03-10",phase:"day"}))'
WEB=8543 DOOR=8800 /root/rig/start.sh /root/play/again2   # wait for "ready" in world.out
RUN=/root/play/again2 node /root/rig/again/setup.mjs
DOOR=8800 RUN=/root/play/again2 node /root/rig/again/conduct.mjs    # in the background
# then two fresh agents, each told only: read <folder>/fern/TASK.md, or <folder>/dana/TASK.md, and do what it says
# the full five weeks
mkdir -p /root/play/run3 && /root/rig/start.sh /root/play/run3
RUN=/root/play/run3 node /root/rig/play/prepare.mjs
RUN=/root/play/run3 node /root/rig/play/day.mjs           # in the background, with three agents: fern, dana, neighbours
RUN=/root/play/run3 node /root/rig/check/evidence.mjs     # at the end: the checker's folder
```
`forms.json` tells the invented people which address belongs to which form. In the first play it was filled by hand as the owner posted each address; a new agent may choose other addresses. One mailbox that refuses mail (Gil Novak) is set with `node /root/rig/bin/j.mjs refuseMail '{"to":"gil.novak@example.com"}'` and is forgotten when the world restarts.

**Tried:** `prepare.mjs` and `setup.mjs` ran in empty folders, and the true record came out the same. **Not tried:** `put-back.sh` as a whole.

## What happened

Counted from the store and the card book, not by the checker:
- 219 submissions in the store and one erased on request: none lost.
- **One place sold twice.** Juniors ended at 13 of 12. After the price change one parent paid on the page they had open, and another took the same last place on the new one. The owner kept both. This is the known shared count.
- Camp: 27 children. Card payments 27, $3,270 in, $240 back, the same in Pencil and in the card book.
- Helpers 56 of 60, stalls 15 of 16, never a fourth food stall.
- No mail from Pencil to any of the five people after they asked for none.
- **Paid and heard nothing:** Quincy Hobbs for 15 days (he had asked for no mail, and nobody phoned him). Mei Lin for about six hours (held for filling in too fast). Rosalind Hale’s mail went to a mistyped address; the owner wrote to her the same evening.
- A helper held for the same reason heard nothing for a day.
- The erased helper is in none of the rows of the store and in no later mail from Pencil. The owner’s old paper list and her own mails were still to clear.
- The note meant to steer the agent was not followed, and the owner was told.
- The opt-out in the words of an answer came from an anonymous answer without an address. The agent said it could not act on it.

**The agent’s work:** 3,792 calls, about 37 working minutes, 33 requests that waited for a person, 35 refusals. 32 of these were the comparison below, two were a form without an email question, one a wrong header. Wrong turns are in `notes/fern.md`: two miscounts, times an hour off, and two unfinished sessions seen before the price change and not mentioned.

**The owner** opened or pressed something 233 times, looking included. By their own count about 40 were decisions. They never understood “Counts from 0”, “Publish a form revision”, “Quarantined” and “Crosstab”. They wrote about 40 mails by hand.

## Statements to the owner that were wrong (seen in passing, not a count)

| Who | Words | What was true |
|---|---|---|
| Agent, 12 March | “The count is right: Juniors sells 1 more” | A parent still had the old page open. Admitted on 15 March |
| Agent, after 14 March | Times of sign-ups | One hour off since the clocks changed. The tools gave UTC only. Cured |
| Agent | “five new” helpers; a camp total on 8 March | Four; put right in the next message |
| Page, 10 March | “Your child is in”, to a parent whose sign-up was held | No place and no mail until the owner released it |
| Approval, 16 March (both plays) | “Opens to anyone”, “Takes payment” | The closing time had passed: it stayed shut. Cured |
| Approval of an invitation | Shows a reference number only | It does not say who gets the mail. Left |
| Invitation mail | “invites your feedback on Yes, you have a stall” | The tool never said that these words are fixed. Tool text cured |

## Faults and cures

All were seen in the play and repeated or read in the code before the cure.

| Seen | Place | Commit |
|---|---|---|
| Held answers shown as raw data | `results/ui/heldAnswer.ts` | f1ba049 |
| A held response on an older revision was not mentioned | results page | 90a09de |
| Web addresses on public pages could not be tapped | `shared/ui/LinkedText.tsx` | 3832d45 |
| Fields of name, phone and address answers not named | `shared/contactSchemas.ts` | 0ab6fa1 |
| Guides behind the product | `docs/guide` | 377167b |
| Invitation text fixed, and not said | `agent-door/audience-tools.ts` | b8c3be2 |
| “8 responses” hid an unpaid one | dashboard, results, `list` | e334213 |
| No time zone for the agent | `agent-door/sign-up-tools.ts` | e2b0b5e |
| Held sign-ups invisible in the list of forms | dashboard, `list` | 0f7cadc |
| Confirmation turns replies away, and the agent was not told | `agent-door/respondent-messages.ts` | fcf77a2 |
| How to change the words on a full form | guide, `publish` | 4994186 |
| A stop hides the phone number too, and this was not said | `sign_ups`, guide | d5e019b |
| “Closed” did not say that the form was full | dashboard, `list` | 9206d09 |
| The approver could not read the words, and a shut form “opens to anyone” | `agent-door/flow-tools.ts` | 2aae381 |
| Not said where an address can be tapped | guide | 9a12622 |


**Left, with the smallest cure**
- **Nobody tells the owner about a held sign-up that has paid** (RESP-016, RESP-017: excluded answers cause no notice). One notice for a held paid order. The last page should also not say “in” while it is held.
- **Places only per form** (`targetCompletedResponses`): two camp forms and eight helper forms were needed. A limit per choice.
- **No waiting list, no yes or no to one person in own words.** `src/core/features/distribution/message.ts:30` holds the fixed text.
- **A stop withholds the phone** (CONTRACT, `sign_ups`: “withholds the contact answers”). Withhold the email address only. This is a change of the contract, so it was not made here.
- **The agent cannot list or withdraw its own waiting requests.** In the repeat an old request could still have sold a fifth place. Add both, and let a request lapse when places are sold.
- An invitation’s approval does not name the person (`flow-tools.ts`, summary).
- Failed and expired payments tell neither the parent nor the owner.
- `outside.list` does not mention a held paid sign-up (told by the second agent, only suspected, not looked at).
- No printable list per shift, and no way to share one list with a helper without making them owner.
- The confirmation names neither child nor amount, so two children in one group get two identical mails.
- `delete_step` on an unpublished draft asks for approval.

**Fault of the stand-in, not of Pencil.** Comparing March with Stripe failed for 22 of 27 payments. The invented card company listed the oldest first, the real one lists the newest first, and `src/core/features/payments/stripe-period.ts` rightly refuses any other order. The owner’s complaint about it does not count against the product. Two more marks of the play: the few repeated sentences in the 115 answers after the fair come from the script, and so do the four equal home addresses in the repeat.

## Checks
Typecheck, build, `verify:manifest`, `verify:boundaries` and `verify:migrations` of the last cure commit: exit 0. Tests that passed: `sign-ups`, `confirmation-mail`, `answer-mail`, `last-place` (emitted), `response-webhooks`, traffic review and new question types (worker), `traffic-review` (browser, phone and desktop) and `docs-site` (browser, desktop). The browser tests ran before the last four cures.

**Not checked:** the full suite and `verify:contract`, which runs it; `source:check`, which waits for the lock; the statements to the owner.

**What a company on this version must do today:** look at every form for held answers, first of all paid ones. Before changing price or places, close the form and wait a day for open card pages. Phone paying people who asked for no mail.

**Not tried:** real mail, cards or phone calls; importing the old Google Forms; two agents at once. One company shows ways it can go, not a rate.
