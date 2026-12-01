# Brightpath Physio

Brightpath Physio is a fictional group of 30 practitioners across four Leeds clinics. Its reception team uses one anonymous post-visit form to compare the experience at each clinic. Patients review their clinic selection and comments before sending them. Use synthetic answers when trying this example.

## Set up the form

1. Finish local setup with business name **Brightpath Physio** and time zone **Europe/London**. In **Settings**, set **Accent colour** to `#17635B` and **Supporting line** to **Help us improve your next visit.** Choose **Save business branding**.
2. Create a **Blank flow** named **Tell us about your physio visit** with the public link `brightpath-visit`. If you run the example again in the same installation, choose a new link and use it in the checks below.
3. Under **Add step**, add a completion screen with the prompt **Thanks for helping us improve.** Save. Add a **Long text** question with the prompt **How could we improve your visit?** Leave it optional, set its **Default next screen** to the completion screen and save.
4. Add a second question. Choose **Single choice**, turn on **Required response** and set the prompt to **Which Brightpath clinic did you visit?** Add the four choices below. Set its **Default next screen** to the comment question. Save, then **Move up** so the clinic question comes first.

| Choice label | Answer value under Advanced |
| --- | --- |
| City Centre | `city-centre` |
| Headingley | `headingley` |
| Horsforth | `horsforth` |
| Roundhay | `roundhay` |

5. Select the completion screen and open **Respondent text**. Set **Submit button label** to **Send feedback** and choose **Save respondent text**. On the comment step, under **Extra wording**, set **Why ask this?** to **Please leave out names and medical details.** Save the step.
6. Enable the [review step](../../docs/guide/build-a-form.md#add-a-review-step-before-submission), publish, and save the published revision as the **Brightpath post-visit feedback** team template. Copy the template whenever a new feedback form needs the same starting workflow.

## Check the form and export

1. Open `/f/brightpath-visit` in a separate browser context. Check the name and teal accent. Select **City Centre**, continue, and enter **The signs in reception were clear.**
2. Choose **Review answers**, then **Edit Which Brightpath clinic did you visit?** Change the clinic to **Headingley**. Continue back to the review, then choose **Send feedback**. Submit a separate **Roundhay** response so the filter can be checked against a different clinic.
3. Under **Results → Response ledger**, search for **Headingley**. Open **View answers** and check that only the corrected response matches. Clear the search, then use the [exact choice filter](../../docs/guide/results.md#filter-a-category-across-revisions) and download JSON and CSV. Both downloads should contain the same Headingley response. Its clinic answer has a stable `stepId`, `value` of `headingley` and `displayValue` of `Headingley`.
4. Edit the existing **Headingley** label to **Headingley Clinic**, keeping its answer value, then republish. A new response uses the new label and the same answer value. Select **Revision 1** to find and export the original label.

## Back up and rehearse an upgrade

Follow [Backup and restore](../../docs/guide/backup.md#back-up-a-local-installation) and [Upgrading an adapted checkout](../../docs/guide/install.md#upgrading-an-adapted-checkout). In the isolated restored copy, check the teal brand and the **Brightpath post-visit feedback** template. Open revision 1 and filter for Headingley. The same response ID, question ID and exported answer value should still match. Open the current public form and confirm it still leads to review.

The example uses Pencil's workspace branding, builder settings and team templates. You can make all three changes from the owner interface without editing Pencil's source or applying a business-specific migration.

After installing the project and Playwright’s Chromium shell, exercise the example on desktop and mobile with `pnpm exec playwright test tests/e2e/brightpath-physio.spec.ts`. The test uses `form.json` in an isolated workspace.
