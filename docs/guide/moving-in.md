# Moving in

Bring Google Forms response history into an editable Pencil draft from a CSV, with an optional Google Forms definition JSON. You can also bring in a Typeform definition JSON with an optional response CSV, a [SurveyMonkey file pair](#leaving-pencil) and, through your agent, [Jotform forms and submissions](#get-jotform-files). The same review, import, resume and undo process handles every source.

## Hand the move to your agent

A [company agent](agents.md#move-a-company-in) can do the whole import: check the files, bring in the answers, compare the totals and repair the draft. It needs you for five things:

1. **The files.** Download each form's response CSV, and let the agent have the form definition. Only someone signed in to the old product can do this.
2. **Uploaded files.** A response export holds a link to each upload, not the file. Download them from the old product before you close it.
3. **Sign-ins.** Connect Stripe, Google Sheets, webhooks and other services in Pencil's settings.
4. **Who gets email.** Each person chooses their own notifications on each form.
5. **The links.** Put the new address or embed on your website, in email templates and behind printed codes. Pencil cannot change a link on another site.

The old form keeps collecting until you change its links, so move in this order:

1. Import and publish each form here. Keep the old forms open.
2. Change every link and embed.
3. Wait until nobody is part way through an old form. Then close it there, download a fresh export and import it with the same definition. From Typeform and Jotform, Pencil adds only the answers that are not here yet. From Google Forms and SurveyMonkey, first [remove the rows you already brought in](#what-you-get).
4. Import one last export. When its review says **0 new**, or for Google Forms and SurveyMonkey no row is later than the last one here, nobody you still expect is part way through, and you have your uploaded files, you can switch the old product off. An unfinished answer stays in the old product and is lost with it.

**People who asked for no more mail.** A form import does not bring over who unsubscribed. Export that list from the old product and [import it into Audience](invitations.md#bring-a-stop-list) before your first invitation.

**The address people see.** An imported form starts with a long address, `/f/imported-…`. Before you share it, open the form, choose a thank-you screen, then **Form address**, and give it a short one. Links to the earlier address keep working.

**Values in your links.** Typeform links can carry values after `#`, such as `#utm_source=website`. Pencil reads them only after `?`. Write `?utm_source=website` in the new link, or the source is lost.

**Links you cannot change.** Emails already sent and printed codes keep opening the old form. Do not just close it. Leave it open as a signpost: put the new address on its first screen, or in the message it shows once closed. Before you downgrade or cancel, ask the old product what that address will show on the cheaper or ended plan. If it stops working, those links stop with it.

**A form that takes payment.** Earlier payments stay in Stripe, and you refund them there. Connect Stripe under **Settings → Payments**, then add a [payment step](build-a-form.md#take-a-payment) with your prices to the imported draft. Someone who submits and does not pay is saved, but no email tells you. Look under **Payments**.

**People who asked for no more email.** Their wish does not come along with a form or its answers. Before you send anything from Pencil, get the list of unsubscribed people from the old product, and look for others who asked in the words of an answer. Your agent records each address with `pencil.flows.stop_email`, also for somebody Pencil has never written to. Or add the person in **Audience** and choose [**Record opt-out**](invitations.md#opt-outs-and-consent). For many people at once, [import the list](invitations.md#bring-a-stop-list). Later lists and invitations then leave them alone.

Leave the old product's emails and webhooks on until step 3. Imported answers send nothing from Pencil, so each answer is announced once, by the product that collected it.

## Before you start

- **Google Forms is CSV-first.** A response CSV can be imported by itself or with an optional definition JSON. With the CSV alone, Pencil makes a flat draft from the columns and cannot rebuild the form's branching. A definition JSON by itself creates a structure-only draft with no response history.
- **Typeform starts with its questions and paths.** Fetch the definition on the import page using your form link and a temporary personal token, or upload a saved definition JSON. Add a response CSV if you want to bring the historical answers too.
- **Typeform access lasts for one request.** Pencil uses your token only to read the chosen form from Typeform. It never saves the token in settings or import history. Google Forms uses downloaded files; do not supply a Google token.
- **Pencil keeps the safe import record, not the files.** It retains file names, sizes and digests, the reviewed plan and imported answers; it does not retain the original file bytes.
- **The importer has not been checked against a real account export.** The Google Forms importer was written from published Google documentation and checked only with example files; no real Google account export was supplied. The Typeform importer was also checked only with example files from published documentation; no real Typeform account export has been checked.
- **File admission limits.** One import can be at most 8 MiB of files in total and 100,000 response rows. Larger imports are refused before anything is stored. The usual form limits, such as the number of questions and the length of answers, also apply. Admission does not guarantee that a hosted import will finish; see the execution limit below.

### Hosted execution limit

Large imports within those file limits can exceed the hosted request CPU budget. Review, preparation and the first continuation still process the complete plan in a single request at each stage. Native response creation and undo use batches, but that does not bound those earlier requests. Local HTTP measurements already exceed the Workers Paid default of 30 seconds for an admitted 100,000-row import; local measurements do not establish live hosted capacity. The [hosting guide](hosting.md#costs-limits-and-what-is-not-proven) explains the required plan and budget.

If a request fails, use **Refresh history** to inspect durable progress. A failed review creates nothing. An interrupted private preparation creates no form or responses and can be cancelled; retrying it requires the source files. A complete private preparation and an import that has begun creating native records can be continued from stored custody without the files. Retrying does not remove the CPU limit, so completion at the maximum admitted sizes is not currently guaranteed.

## Get a Google Forms response CSV

Open the form in Google Forms, choose **Responses → More → Download responses (.csv)**. If the form has a linked response Sheet, you can instead open that Sheet and choose **File → Download → Comma-separated values (.csv)**. Google's [response help](https://support.google.com/docs/answer/139706?hl=en) describes the CSV download and linked Sheet.

### Set the source Sheet time zone

The CSV you download in Google Forms carries its own offset after every time, such as `2:02:00 PM GMT-5`. Pencil reads it, so those files need no time zone. A CSV downloaded from the response Sheet has local times only, and needs the time zone of that Sheet. Open the Sheet, choose **File → Settings**, and note the time zone. In Pencil, choose its corresponding IANA time zone. Before importing, compare the first and last timestamp preview in Pencil with the response Sheet.

Pencil infers date order from timestamps when their values make it clear, such as a day greater than 12 or a year-first value. If timestamps do not establish one order, choose it explicitly: day/month/year (DMY), month/day/year (MDY) or year/month/day (YMD). Conflicting or invalid dates are listed as errors. A time in the hour that comes twice when clocks go back is listed too: write its offset after it in the file, such as `11/1/2026 1:20:33 GMT-8`. Pencil never guesses which one it was.

With a Google definition, a checkbox CSV cell can hold several selections as whole labels, joined by a semicolon in the Forms download and by comma and space in the Sheet. Pencil splits a cell only when whole labels of the definition fill it in exactly one way, so a label may itself hold a comma. A cell that can be read in two ways is reported for correction. An **Other** text after a semicolon is kept beside the selections. After a comma nobody can tell where the text begins: in that row, put a semicolon without a space between the selections and before the text, as in `First choice;Second choice;their own words`. With CSV-only import there is no complete option list; choose only observed whole values. Combined checkbox cells stay opaque whole values because their separate selections cannot be reliably recovered without the definition. Repeated column headings also need an explicit mapping for each column; Pencil does not guess which same-named question you intended.

### Optional Google Forms definition JSON

The read-only Google Forms API method [`forms.get`](https://developers.google.com/workspace/forms/api/reference/rest/v1/forms/get) returns the form definition as JSON. Use the method page's **Try it** section while signed in to the Google account that can read the form. Enter the form ID (the part of the edit link after `/d/` and before `/edit`) and save the returned JSON privately. This definition does not include response rows; provide the separate CSV when you want response history.

You can also call the Forms REST API from an Apps Script project in your own account using Google's [UrlFetchApp setup guide](https://developers.google.com/workspace/forms/api/guides/apps-script-setup). The Forms REST API is not available as an Apps Script advanced service; Google's [comparison guide](https://developers.google.com/workspace/forms/api/guides/compare-rest-apps-script) documents the `UrlFetchApp` route. The Try it method is the shorter path. Keep all authorization in your account and give Pencil only the saved JSON file.

## Get Typeform files

**The responses (optional).** In your Typeform account, open the form's results, select the responses you need and export them as CSV. Typeform explains this in [Export your responses](https://help.typeform.com/hc/en-us/articles/360029253572-Export-your-responses) and [Working with your responses](https://help.typeform.com/hc/en-us/articles/360029253732-Working-with-your-responses). Keep the **Start Date** and **Submit Date** columns, because every imported response needs its submission time.

**The form definition.** Typeform's results export does not include the questions and paths. Pencil can get these for you from the import page, without a terminal or API client:

1. In Pencil, choose **Your flows → Import a form → Typeform**.
2. Open your form in [Typeform](https://admin.typeform.com/) and copy its browser address or Share link. Paste it into **Typeform form link or ID**. For a custom domain, use the ID from its Typeform edit address: the part after `/form/` or `/to/`.
3. Open [Typeform → Account → Personal tokens](https://admin.typeform.com/user/tokens). Choose **Generate a new token**, name it **Pencil import**, and select only the permission to read forms, `forms:read`. The import page has copy buttons for the name and permission. Choose **Generate token** and copy the result. See [Typeform's token instructions](https://www.typeform.com/developers/get-started/personal-access-token/) if needed.
4. Paste the token into **Typeform personal token**, then choose **Test connection and get form**. Pencil clears the token field immediately and retrieves the definition through your installation from `api.typeform.com`. If it has a share image, Pencil also retrieves that image from its original `https://images.typeform.com/images/…` address, without the token or cookies. Other image hosts and redirects are refused. PNG, JPEG and WebP images must pass the same content checks and 256 KiB limit as uploaded logos. The source share title, or form title when no share title is set, becomes the editable image alt text. The token is never saved or logged.
5. **Definition ready: [your form title]** confirms success. If it fails, the page explains whether to check your token, permission, form link or connection. Paste the token again to retry. Delete the token on Typeform's Personal tokens page after the definition loads; Pencil does not need it for review or import.
6. Choose the optional response CSV, then **Review import**. Check the loaded form title and every reported change before continuing below.

If you already have a JSON definition from Typeform's [Retrieve form API](https://www.typeform.com/developers/create/reference/retrieve-form/), you can choose that file instead. File review never retrieves an external image; the report names an image reference that needs the connection action or a separate upload in the share panel. Fetching a definition and image creates no import history, form or responses; normal review and acknowledgement still come first.

## Get Jotform files

Jotform moves in through [your agent](agents.md#move-a-company-in). The import page has no Jotform choice yet. The table you can download as CSV is not enough: it does not say what kind of question each column is, and it shows a day without a time. The agent needs three answers from [Jotform's API](https://api.jotform.com/docs/) for each form:

1. The form: `GET /form/{id}`
2. Its questions: `GET /form/{id}/questions`
3. Its submissions: `GET /form/{id}/submissions?limit=1000`

Create an API key in your Jotform account under **Settings → API** with read access only. Whoever fetches the files uses it. Never give the key to Pencil, and delete it after the last export. An account in Europe uses `eu-api.jotform.com`.

What to expect:

- **Comes along:** names, email, phone, address, dates, numbers, scales, single and multiple choice with **Other** write-ins, dropdowns and text, with each submission's original time.
- **Stays at Jotform:** uploaded files, signatures, payments, tables, widgets, conditions, calculations, emails and your own notes on submissions. The review names each one and counts its answers. Download the files before you close the account.
- **Payments can come along as text.** Change the payment question's `type` to `long_text` in the questions file. That tells you later who had paid. It is only text: it is never a Pencil payment record, and money already taken stays where it was taken. Delete the question from the draft before publishing.
- **Times** are read as US Eastern, the clock Jotform's API uses. Compare one answer with the time Jotform shows you.
- **Trash** is left out and counted. A submission someone never finished paying looks like any other, so check for a missing payment.

Pencil recognizes each submission by its Jotform ID. Import a later export with the same form and questions, and only new ones are added. This importer was written from published descriptions of Jotform's API and checked with example files, never with a real account.

## Import and review

1. On **Your flows**, choose **Import a form**.
2. For Google Forms, choose the response CSV and, if you have it, the `forms.get` definition JSON. If you want only an empty structure, choose the definition by itself. For Typeform, use **Test connection and get form** or choose a saved definition JSON and, if you want the historical answers, its response CSV.
3. Choose **Review import**. Pencil reads the files and shows a report. Nothing is stored yet; **Cancel** at this point leaves no import job, flow or response.

### If you supplied only a Google CSV

Pencil creates a flat draft from the column headings and starts every question as short text. Observed values help you choose a type, but no type or choice list is applied automatically. Choose and confirm each question type yourself. If you choose Yes/No, confirm exactly two observed labels and which one means Yes and which means No; other values are row errors. Only choices present in the response rows can be seen. Unchosen choices and branching cannot be recovered from the CSV, and missing required settings and descriptions are named in the report. A combined checkbox cell stays an opaque whole value without the definition's complete option list; Pencil cannot reliably recover the separate selections from CSV alone.

### If you supplied a Google definition

Pencil maps text, radio/checkbox/dropdown, scales/ratings and full-year date questions without a time component, plus a bounded set of forward section paths. It carries the supported prompt, description, required state and fixed options. Email conversion and a two-option Yes/No conversion need your explicit choice. Grid items are skipped unless you explicitly map an individual grid-row CSV column as an ordinary question; grid layout, validation and paths are not recreated. Section navigation is supported only for single-choice, dropdown or confirmed Yes/No questions at the end of their section. A routed question with following items, a backward or same-section route, a restart, or a destination that is empty or begins with an omitted item stays incomplete. The report lists each item and path, whether it came across, what changed or was omitted, and why. File upload and time questions, partial dates without a year or dates that include time, quiz answer keys/scoring/feedback, validation rules, option shuffling, images/videos and unsupported restart or looping actions do not move across. Repair each affected path in the draft before publication, then check every path in **Preview**.

A Sheet keeps the column of a question you deleted in Google, and the definition no longer has it. The report names that column as left out. To keep its answers, choose a question type for it, then delete the question from the draft before you publish.

If you supplied the definition without a response CSV, the draft has no historical answers. The same supported-type and path omissions still appear in the review report.

### If you supplied a Typeform definition

Every field and logic jump is listed with its Typeform type, whether it was imported, changed or left out, what changed and why. Supported mappings include short/long text, email, single/multiple choice, picture choice (as single or multiple choice, without its pictures), checkbox (as multiple choice), dropdown, yes/no, rating/opinion scale, NPS, number, date, legal consent and complete ranking. Phone and website become short text of up to 200 characters; Typeform's checks on the format are lost. Contact info and question groups become a group of questions. Later statements, file upload, payment, matrix, media, integrations, redirects, recall, calculations, hidden-variable conditions and unsupported validations are omitted or listed. A path the importer cannot reproduce is left unfinished. A calculation (add, subtract, multiply, divide or set) is listed as omitted and leaves the question's paths as they are. Repair it before publishing and inspect every path in **Preview**.

### Check CSV columns and row errors

Choose a question, timestamp or **Skip** for every CSV column. Repeated headings require an explicit mapping for each column. Google checkbox cells with a supplied definition use the whole-label rule above. Typeform's export splits a multiple-selection question into one column per option, headed by the option's label. Pencil suggests the question and option when a label belongs to one question, or when the columns follow one question's whole option list. Otherwise you choose. Typeform's **Start Date (UTC)** and **Submit Date (UTC)** columns are suggested as the start and submission times; the `#` response ID, scores and hidden fields start as **Skip**. **Tags** stay on their answers in Submissions. Google columns named **Email Address**, **Respondent email**, **Verified**, **Workspace identity** or **username** are **Skip** by default. You may explicitly map an ordinary email question to keep that answer as response data; doing so creates no contact, invitation or mail.

Every value Pencil cannot read is listed by row and column. No row is skipped silently. Three problems are common in older Typeform exports:

- **An option that was renamed.** Write the label the definition has in those rows. When the question has an **Other** choice this is no error: such answers are kept as Other text, and the report counts them.
- **An option the form no longer offers.** Add it to the question's `choices` in the definition, import, then remove it from the draft.
- **A short text answer over 200 characters.** Change that field's `type` to `long_text` in the definition.

To keep file links or payment notes as text, change a `file_upload` or `payment` field to `long_text` in the same way, then delete the question from the draft and join the path around it. A payment note is only text: it is never a Pencil payment record.

Rows that Typeform marks as partial or started, with no submission time, are people who had not finished. The report counts them and leaves them out. Correct the source file or mapping and refresh the report. You cannot import until all row errors are resolved. Typeform Network ID and network/IP columns are always removed before durable planning. Hidden values are removed too, unless an agent names the declared fields to keep, such as `utm_source`. The import page has no choice for this yet. A question with the same name as a hidden field, such as **Email** beside a hidden `email`, is left out with it, and the report names the question and says how to keep it.

The CSV reader preserves quoted commas, doubled quotes, Unicode and multiline cells; blank cells stay unanswered. Google dates accept `YYYY-MM-DD` or the selected source order; Typeform dates use `YYYY-MM-DD`. Numbers are plain finite decimals. Typeform yes/no and consent answers use `1` or `0`, or `true` or `false`. Google Yes/No answers must match the two exact labels you explicitly confirmed. A choice must exactly match one option label or source reference. With a Google definition, checkbox cells containing several selections must be whole option labels that can be read in one way only, as described above. Typeform multiple-choice or ranking cells that hold several values use a JSON list of exact labels, such as `["Coffee","Tea"]`; a comma inside a Typeform label is not a separator. Separate Typeform option columns can be mapped individually. A ranking must include every option once. Submission timestamps are required and never invented; optional start timestamps are retained. A blank historical answer stays unanswered, even if the question is required for future respondents.

Google Sheets scripts and spreadsheet settings are not imported. A Google email answer is data only; an imported response creates no contact, identity grant, respondent session, mail, notification, outbox event or invitation.

## Commit and continue the import

1. Tick the box that begins **I have reviewed every changed or unsupported field**. It confirms that you accept what the report says will be lost and that Pencil will not keep the original files.
2. Choose **Import reviewed form**. Pencil stores a private copy of the reviewed plan; no form or response exists until you continue it.
3. Under **Import history**, choose **Continue import**. Each heading shows progress, such as **applying · 3 / 10**. Choose **Pause after this batch** or close the page to stop. Work already done is kept; **Continue import** later resumes from the saved plan and does not need your source files again.
4. When the heading says **completed**, choose **Open the imported draft**.

If the page loses its connection, choose **Refresh history** to see where the import stands. Only the operator who started it can continue or undo it.

To abandon a preparation before it creates anything, choose **Cancel preparation**.

## What you get

- **An editable draft.** It has new stable Pencil IDs. For Google CSV-only imports, its structure is flat; with a definition, it contains the supported source structure and paths. For Typeform, it uses the reviewed definition. Edit and preview it before publishing.
- **A closed imported revision.** If you supplied a CSV, historical responses stay pinned to the reviewed source structure and retain their timestamps. Editing or publishing the draft does not change their meaning.
- **Results without false starts.** Imported responses appear in answers, the **Responses** card, the ledger and exports. They do not count as starts or change completion rate or average time.
- **No reconstructed identity.** Imported responses are anonymous, and importing sends no email. An ordinary email question you explicitly map is kept only as answer data.

Importing the same exact files again creates nothing new. A later Typeform export of the same form adds only the answers that are not here, to the form you already imported. Pencil recognizes them by the `#` response ID. Use the same definition and the same kept hidden fields; if a question, choice or title differs, the new answers go to a separate form and answers already here are still left out. An erased answer stays erased.

If a question or option was renamed in Typeform since, its column has a new heading that the first definition does not know. The review then says **No column holds its answers** and names the heading it could not place. Choose that question for the column before you import: an answer brought in without it is not filled in later.

A Jotform export works the same way, by submission ID. For Typeform this needs the `#` column, and an earlier import made by a version that recorded it. The review says when it cannot match. A different Google Forms or SurveyMonkey export is always a separate form with every row of its file. If it is a later export of a form you imported before, the review says how many answers **may come in twice** and the time of the last one here. Remove the rows up to and including that time from a copy of the file, and import only the rest. Those answers then stand in a second form.

## Undo an import

Under **Import history**, choose **Undo import** and confirm. Pencil removes imported responses and the imported draft in batches. Choose **Continue undo** if it stops before finishing. If you edited the draft or its content since the import, Pencil preserves your edits, stops, and shows the conflict. Anything already removed stays removed. An import that stopped halfway can be undone the same way. If a later export added answers to the form, undo that import first. After an undo you can import the same files again, unless one of their answers was erased: remove that person's row first. A later Typeform export leaves an erased person out by itself.

Undo does not delete the import's stored safe record, which includes the mapped answers. To erase one person's imported answers, erase that response from the ledger. That also removes it from the import record, in the same step, while everyone else in the same file can still be continued or undone. An erasure journal records how many records and which stores it changed, never the values. A response still waiting in an unfinished import is erased the same way once it has been imported. See [Erase a response](results.md#erase-a-response), and [Backup and restore](backup.md#refuse-an-archive-made-before-an-erasure) to keep an older archive from bringing it back.

## Leaving Pencil

Your data stays yours, and there are two ways to take it out:

- **To another Pencil installation**, back up product data and restore into an empty database. Credentials, sessions and private settings are excluded. The rer commands are local; hosted D1 recovery uses a separate script, all writers must be stopped, and you must separately provision an empty migration-only target. See [Backup and restore](backup.md).
- **For use anywhere else**, open each flow's results page, choose **All published revisions** under **Published revision**, then press **Export CSV**, **Export XLSX** or **Export JSON**. Imported answers sit in a revision of their own, so the current revision alone leaves them out. The files hold one column per question, the consent wording people accepted and what they paid and got back. See [Export responses](results.md#export-responses).

Pencil cannot export a form in Google Forms, Typeform or another builder's format. Your forms are in the backup archive as Pencil's own records. A linked agent can also save each form's questions, choices and rules with `pencil.flows.read`, to rebuild it from.

Know these before you leave:

- **The Backup page has a size limit** of 8 MiB. It estimates high and counts records too, so a few hundred answers can already pass it. The response exports have no such limit.
- **Files stay where they are.** An export holds the links to uploaded files. After an import, those can still be links to the service you came from.
- **Money stays in Stripe.** Payments, refunds and payouts are in your own Stripe account and do not move.
- **Change your links last.** Close the forms in Pencil once the new ones work, export after that, and then point your website at the new forms.

For a SurveyMonkey file pair, choose **SurveyMonkey files** and upload the API v3 survey-details JSON plus responses-bulk JSON; use an empty `data` array for structure alone. The review maps supported text, choice, single-row rating and single-selection matrix questions, text validation, Other write-ins, completed response times and declared custom variables as hidden fields. Original source bytes are not retained. Read every outcome before acknowledging the import; undo removes an unedited import through the same import history. Matrix rows and shared choices keep their source identities, partial answers omit unanswered rows, and a wholly unanswered optional matrix stays unanswered. Unknown or repeated row references and unknown choices are refused before import. OAuth, other matrix modes and ranking, descriptive text after the leading item, source routing and collector attribution are not imported. Unknown routing leaves an incomplete path that must be repaired before publication; source response collectors remain reported as left out, with historical answers in Pencil’s existing Imported responses collector.
