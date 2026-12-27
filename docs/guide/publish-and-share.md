# Publish and share

Publishing turns your draft into a live form. Sharing gives you the link or the code to put it in front of people. This page also covers closing a form, putting it on your website, and branding it as your own.

## Publish a flow

1. Open the flow in the builder and make sure every step is saved.
2. Choose **Publish**.
3. Pencil checks the whole flow (see [Answer paths](branching.md#what-publishing-checks)). If everything is fine you see **Published. New visitors see this version.** If not, you get a list of the steps to fix and nothing is published.

Publishing creates a numbered revision. A revision never changes once it exists, so you always know exactly what people saw. The flow's public link always opens the current revision.

### Close automatically

Before you publish, open **Publication options** to set limits:

- **Close at**, a date and time in your workspace time zone. The label shows which zone. The zone is recorded with the revision, so changing the workspace time zone later does not move this deadline.
- **Completed response target**, all places of the form. The form closes when it has that many completed responses.

**All revisions share one count of places.** With 12 places and 9 taken, there are 3 left, whichever revision somebody opened. When the last place goes, every revision closes.

**Publishing again keeps the number of places and their count.** The builder shows both, for example **9 of 12 places taken**. To change the number, type all places together, not the places left: 15 for three more. Empty the field for no limit. A number below the places already taken is refused. If every place is taken, the new revision is published but stays closed until you publish with more places.

**Publishing again ends the deadline.** Set it again if you need one. A deadline closes only the revision it was set on.

What takes a place, and what gives it back:

- One completed response takes one place, whatever was chosen in it. Renaming or removing an option changes nothing.
- On a payment form only a paid response takes a place. An open checkout holds one for up to 35 minutes, or until Stripe says how it ended, so [nobody else pays for the same place](build-a-form.md#take-a-payment). The builder shows held places next to the taken ones.
- A full refund gives the place back, and so does erasing the response. If you erase somebody who still comes, set the number one lower. A form that closed stays closed until you reopen it.
- Marked tests and imported responses take no place. A quarantined response takes one when you release it.

If more places are taken than there are, for example because a form was oversold before all revisions shared one count, the builder says how many too many. Nothing that was sold is changed, and nothing more is sold. Refund some orders or set more places.

Do you want a separate count, for a second course or another date? Make a separate form: [duplicate this one](build-a-form.md) and publish the copy with its own number. A named collection link can have a limit of its own as well, but it never adds places to the form.

### Edit after publishing

Changing a published flow edits a new draft only. The card shows **Unpublished changes** until you publish again, and visitors keep seeing the last published revision.

Publishing a new revision affects only people who start afterwards. Someone partway through the older revision finishes that one, and an invitation keeps the revision it was sent for.

After you publish a change, look at it the way a new visitor will. Open the public link in a private window, which knows nothing of your earlier visits, and answer until you reach the question you changed. Do not judge by a tab where you had already begun: like anyone who started before you published, it still shows the old question. Stop before you submit, or your trial counts among the results.

## The life of a flow

A flow is always in one of four states, shown with a capital letter: **Draft**, **Open**, **Closed** or **Archived**. The dashboard has filter buttons for each, plus **All flows**.

- A new flow is a **Draft**. Its public link returns a not-found page.
- **Publish** makes it **Open**.
- **Close responses** closes it by hand. Everyone who opens the link now sees a standard page saying **This form is closed.**
- A deadline closes a revision automatically. The last place closes all of them, and the dashboard adds **Limit reached**, for example when a course is full. While a form has limited places, the dashboard says how many of them are taken, over all versions together. It says **Closed by itself** with the time, so you can tell a deadline or a last place from a change somebody made later.
- **Reopen current revision** opens a closed flow again, unless that revision's deadline has passed or every place is taken. Earlier revisions stay closed. If the deadline has passed, publish again. If every place is taken, publish again with more places.
- **Archive flow** retires it. An archived flow's public link stops working, and it disappears from your default list. Its responses and results are kept, and an archived flow cannot be opened again.

Closing a flow never deletes anything, and a submission that arrives just as a flow closes sees the closed page and is not saved.

## Share it

After you publish, **Share** opens inside the builder. (**Share** and **Edit steps** switch between the two views.) The panel **Share this flow** has three copyable fields:

- **Public link**: the form's own page, at `/f/` followed by your public link name. Anyone with the link can answer. Use **Copy public link**.
- **Script embed**: one line of code that adds the form to your website.
- **Embed code**: a plain iframe.

The panel always opens the **current published** form. Draft changes are not included until you publish. Use **View public flow** at the top of the builder to look at it yourself.

### Put the form on your website

Embedding works only on websites you have approved:

1. Open **Settings**.
2. Under **Time and embeds**, add your website to **Allowed embed hosts**. Write one exact HTTPS origin per line, such as `https://www.your-business.example`.
3. Choose **Save workspace settings**.

An empty list blocks all embedding, and your direct links keep working. Pencil checks the host before it shows any of the form. A page on a different host, or on plain HTTP, is refused.

Then copy either code from **Share this flow** into your page. They look like these, with your own address and link name:

```html
<script async src="https://your-pencil-address/embed.js?flow=your-flow-link" referrerpolicy="origin"></script>
```

```html
<iframe src="https://your-pencil-address/embed/your-flow-link" title="Feedback form" width="100%" height="700" sandbox="allow-scripts allow-forms" referrerpolicy="origin" style="border:0"></iframe>
```

Copy the code from **Share this flow** rather than typing it, so the address is exact. Keep `sandbox` and `referrerpolicy="origin"` as they are. Pencil uses the referrer to confirm the host is allowed.

The **script embed** adds the form and resizes it to fit its content. The **iframe** keeps a fixed height that you can change. Both show the same form with the same checks. Responses from either are labelled **Embed** in your results.

### Campaign values in a plain iframe

To attach a non-identifying campaign value, open **Publication options** in the builder, then **Hidden fields and identity**. Declare `utm_campaign` as a text field with the campaign purpose, keep the form anonymous, save, and publish. Your website's page template can then put the value directly in the plain iframe's `src`:

```html
<iframe src="https://your-pencil-address/embed/your-flow-link?utm_campaign=spring" title="Feedback form" width="100%" height="700" sandbox="allow-scripts allow-forms" referrerpolicy="origin" style="border:0"></iframe>
```

The completed response retains `utm_campaign=spring` in its hidden fields and response CSV. Pencil checks values against the published revision's declarations; undeclared parameters are discarded and counted. Declare and publish each campaign field before using it, and URL-encode values when your page template builds the query.

Query values are visible in the iframe URL to the host page and browser, and can appear in server access logs. Discarding an undeclared value does not remove that URL exposure. Use only non-identifying campaign values here; never put credentials, secrets or personal identifiers in this query. This recipe supplies the plain iframe URL directly; it does not configure script forwarding.

The embedded form runs in an isolated frame. The page around it cannot read answers, response IDs, invitation links or contact details. With the script embed, the page gets only three signals. Each is an event fired on the iframe element that bubbles up the page:

- `pencil:loaded` when the form is ready.
- `pencil:height`, with the new height in `detail.height`, when it resizes.
- `pencil:completed` when someone finishes.

```html
<script>
  document.addEventListener('pencil:completed', () => {
    // Thank the visitor, close a dialog, or track a finished form.
  })
</script>
```

## A form on your home page

You can show one open flow at your Pencil address itself, at `/`. In **Settings**, under **Business branding**, choose it as the **Public landing flow**. Only open flows are listed. With **No public landing**, `/` shows the Pencil Lobby: **Finish setup** until the owner has completed first-run setup, then **Sign in**. The Lobby uses the installation’s Pencil name; your saved business branding appears on respondent forms. If the chosen flow later closes, visitors see the closed page, and if it is archived or missing, `/` is not found, exactly like its own link.

The landing page shows a small **Operator sign in** link for you and your team. It shows a "Powered by Pencil" credit only if you switch that on in the source (`showPoweredByCredit` in `src/ext/config.ts`). It is off by default.

## Make it look like yours

In **Settings**, **Business branding** holds:

- **Business name** and **Supporting line**. The supporting line is the short reason people see for why you are asking.
- **Accent colour**, as `#rrggbb`. Button text switches to black or white so it stays readable.
- **Business logo**: a PNG, JPEG or WebP up to 256 KB. SVG is not accepted.

Choose **Save business branding** to store the name, supporting line, accent colour and public landing flow. The logo does not wait for that button: it is saved as soon as you choose the file, and Pencil says **Business logo saved.** **Remove business logo** also acts at once and takes it away everywhere. Your branding appears in previews, direct and embedded forms, the completion and closed pages, the selected landing form, invitations, reminders and new-response emails. Pencil serves your logo from your own installation and loads nothing from other sites. Logos are public images by design, so anyone can fetch your logo.

## What respondents see

Respondents need no account and no cookie. They see one screen at a time:

- A progress line, for example **Question 2 of 3** and **1 remaining**, which only counts questions they can still reach.
- A **Required** note on required questions.
- **Begin**, **Continue** or **Submit response**, and **Back** to change an earlier answer.
- One privacy line on the first screen. It says whether the response is anonymous or identified, or, on a public link to a form that asks for details or takes payment, that your team can see the answers and those details. **How your answers are used** opens who can see answers and that anything personal they type, such as an email address, identifies them to your team.
- If the final confirmation is interrupted, keep the tab open and choose **Retry submission**. Pencil checks the same submission, so a lost reply cannot turn one request into two.
- On finishing, your completion screen.

To let people check their work, open **Publication options → Hidden fields and identity**, select **Review answers before submitting**, choose **Save hidden fields** and publish. **Review answers** shows the questions on the current path. **Edit** takes the respondent back to a specific question. If an edit changes the path, answers that no longer apply disappear. The respondent still needs to submit.

## Save and finish later

Before promising a return visit, check the published form for **Save and finish later**. A public visitor can use it without an invitation. There is no switch to turn on per form. Pencil hides it when respondent email is off or restricted to the owner, on kiosks and on invitations with prefilled questions. If the button is absent, plan to finish in one visit.

1. Choose **Save and finish later**. Finish required questions on earlier screens. You can leave a required question on the current screen unfinished. Correct any invalid values you entered.
2. Enter an address and choose **Email resume link**. That address is separate from the answers. Your team sees an email answer only if the form asks for one and the respondent supplies it. **Keep answering** dismisses the form without saving.
3. Wait for **Your answers are saved** and check that the email arrived before leaving. If saving fails, keep the tab open and retry with the same answers and address. **Continue now** returns to the form. Changing an answer or switching paths updates only the open tab. To keep those changes for later, save again and use the latest email.
4. Keep the email private. Use it on this or another device to reopen the saved path on the original revision. Return before the date shown (normally 30 days). Closure or [scheduled erasure](privacy.md#keeping-and-erasing-data) may end access sooner. Submitting finishes that response. Reopening a completed save shows its receipt.

Closing or reloading without saving loses unsaved answers. The ordinary public link starts fresh on the current revision. It cannot recover a lost private save. If the save is unavailable, starting again means re-entering the answers on an open form. A closed form cannot accept a new submission.

A save adds no completed response to [counts or exports](results.md#starts-completion-and-drop-off). Your team cannot read a respondent’s private draft.

Next: [Invitations, reminders and consent](invitations.md), or read what comes back in [Results, review and exports](results.md).

## QR codes and shared devices

In **Share this flow**, download the public link as an SVG or PNG QR code. **Manage named collectors** gives each campaign or counter its own labelled QR downloads; responses retain that collector in the ledger and exports. Default direct and embed collectors also have scannable public links; opening one outside an iframe keeps its declared source label, while actual embeds still require an allowed host.

Open **Kiosk** for a public link or named collector, choose how long idle answers may remain, then open its kiosk link on the shared device. Submission clears the form before the next person begins. An idle timeout or leaving the tab clears unsent answers. Kiosks do not offer Save and finish later. Keep this tab visible while collecting.

## Restricted forms

Open **Share → Form access** in the builder. Choose a password, verified email, or a signed link from your own app. Save, then publish: each revision keeps its own access rule. The server withholds the question graph and refuses new sessions until the check succeeds. Password access can remain anonymous; email and app access disclose the verified identity before answers and retain it in the ledger and CSV/JSON.

For email access, list exact allowed domains or individual addresses. A six-digit code expires after ten minutes and permits at most five attempts. Codes are single-use; the verified email may complete the form once across its revisions. An expired code or failed delivery can be requested again. Local development suppresses email, so email verification requires a configured production sender to receive the code. There is no development inbox.

For app access, save your app's raw 32-byte Ed25519 public key in base64url. Keep its private key in your app. Sign the exact base64url JSON payload below with Ed25519; append a dot and the signature in base64url. `expiresAt` is epoch milliseconds, at most 24 hours ahead. Use the published revision ID returned in the restricted form's access descriptor (`GET /api/public/flows/<slug>`). The app opens `/f/<slug>#access=<payload>.<signature>`; Pencil removes the token from the address bar, verifies it on the server, and opens the form only after the respondent confirms. A token for another revision or a past expiry is refused.

```json
{"revisionId":"PUBLISHED_REVISION_ID","expiresAt":1792440000000,"subject":"your-app-account-id"}
```

Access grants stay in browser memory for up to one hour and never enter anonymous view counters. Kiosks require each next respondent to verify again. Private saves retain the already verified identity on their original session. Backups exclude passwords and live access grants, codes and session authorizations. After restoration, publish a replacement password before password-protected forms can admit new respondents; email allowlists and app public keys remain configured. Duplicated forms require their own access configuration before collection.
