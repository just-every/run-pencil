# Adapt Pencil to your business

Start from a [local installation](install.md) and finish first-run setup with your business name and time zone. Use a fresh workspace to try changes before collecting customer responses.

## Brand customer-facing forms

Open **Settings → Business branding**. Set **Business name**, **Supporting line** and **Accent colour** (a six-digit hex value such as `#155E75`), then choose **Save business branding**. Logo upload is optional. The saved brand applies across the workspace's public forms, previews and embeds. To show a published form at the workspace root, select it under **Public landing flow**. See [Publish and share](publish-and-share.md#a-form-on-your-home-page).

Use the builder's **Prompt** and **Extra wording** for instructions specific to a form. Edit the completion screen's prompt for the receipt respondents see after submitting. Workspace branding and respondent wording live in different places, so check both on the published link in a signed-out window.

## Add a field you can find and export

Create or edit a draft under **Flows**. Add a question for information that belongs to each submission, such as a robot asset ID. Use **Short text** for identifiers people type. Use **Single choice** or **Dropdown** for a category with a fixed vocabulary. Set **Required response** when the company needs an answer from everyone who reaches the question. Connect it from the preceding screen under **Default next screen** and preview before publishing. See [Build a form](build-a-form.md).

Submit two test responses with different values on the published link. Open **Results → Response ledger → View answers** to see the value alongside its question. Use **Search responses** for a free-text value such as an asset ID, or **Structured question** and **Answer contains / equals** for a specific question and value. Leave the filter applied and choose **Export JSON** or **Export CSV** in the ledger. Verify that the download contains the expected rows and question. The CSV field `answers_json` contains an array of answers with their stable question IDs and labels. See [Results, review and exports](results.md#the-response-ledger).

## Change a workflow

For a rule that belongs to one form, use **Answer paths** in its builder. Give the question a **Default next screen**, then add a rule for the answer that needs a different path. A rule can go to a follow-up question or a separate completion screen. Preview the default and exceptional paths, publish a new revision, and submit each path through the public link. Existing answers stay with the revision that collected them. See [Answer paths](branching.md).

For a workspace-wide invitation default, **Settings → Reminder delay (hours)** controls the delay for new launches. A launch keeps the schedule it had when created. See [Invitations, reminders and consent](invitations.md).

## Reuse or version the adaptation

- Within a workspace, choose **Save as team template** in the builder. Give it a name. Start later drafts under **New flow → Team templates**. The template copies the structure and form settings. Responses stay on the original flow.
- To bring a versioned form structure into a fresh workspace, import a supported definition JSON through **Import a form**. Choose a local file and leave the optional CSV blank to create a draft with no historical responses. Check the import review for any conversions or omissions. Apply workspace branding separately, and preview before publishing. See [Moving in](moving-in.md).
- For a source-owned installation, `src/ext/config.ts` exposes the public product identity (`publicSeedConfig`) and defaults for new publications (`flowPolicies`) and invitation launches (`distributionPolicies`). Use workspace branding for the customer-facing business name, accent and supporting line. The source identity controls the installation's product name and credit. The flow policy selects first- or last-matching answer rules for newly published revisions. The distribution policy supplies a reminder delay when the workspace has no saved override. Existing revisions and launches keep their recorded policy.

The source checkout's `examples/atlas-robotics` directory includes a versioned form definition and a walk-through for checking its two answer paths.
