# Fernleaf Field Services

Fernleaf is a fictional 40-person landscaping company in Portland, Oregon. Three crews handle routine grounds care, irrigation and seasonal cleanup for apartment complexes and commercial properties. The office dispatcher triages customer feedback. The irrigation crew lead needs the category totals for planning weekly work and has no operator account.

## Apply the example

Use a fresh Pencil workspace. The [configuration](form.json) records the values to enter through Pencil's native setup, branding and form builder. Its choice values are stable identifiers for the three service categories.

1. Finish first-run setup with the example's business name and `America/Los_Angeles`. In **Settings → Business branding**, set the supporting line and green accent from the file. Leave the public landing flow unselected.
2. Create the form with the listed title and link. Add the required **Single choice** service category, the required **Yes / No** irrigation question and the completion message in that order. Enter each choice's stored value under **Advanced → Answer value**.
3. On the service category, set the default next screen to the irrigation question. Under **Answer paths**, add one rule each for Routine grounds care and Seasonal cleanup that sends them directly to completion. Set the irrigation question's next screen to completion. Save and publish.
4. Open `/f/fernleaf-service-feedback` signed out. Verify the business name and wording. Choose Irrigation and confirm it asks whether water is still running or pooling. On a separate visit, choose Seasonal cleanup and confirm it skips that question. Collect both answers with synthetic data.
5. As the dispatcher, open **Results → Response ledger**. Open an answer to read its category. Search for **Irrigation**, verify the result set, and download CSV and JSON from the filtered ledger. The dispatcher can use the irrigation answer to decide whether to contact the property manager promptly.
6. Before saving the report, collect six released synthetic responses per category. In the ledger, choose **Remove Search filter**, select the published revision and check that it shows all 18 responses. Follow [Share a read-only report](../../docs/guide/results.md#share-a-read-only-report) to save the category chart as **Service categories for crew leads** and create a password-protected link with an expiry. The crew lead is allowed to see aggregate answer summaries for this form. In a separate signed-out browser profile, try a wrong password, then enter the correct one and check for six responses in each of the three categories. Check that the same profile is refused access to the builder, ledger, export and Backup.

The business name, wording, field, routing and report use product settings and published revisions. Apply them in the example workspace and keep collected data in private archives. The JSON file contains only example configuration.

## Rehearse recovery and an upgrade

Use the [adapted upgrade procedure](../../docs/guide/install.md#upgrading-an-adapted-copy) and [local backup steps](../../docs/guide/backup.md#back-up-a-local-installation). In the release rehearsal, create the brand and form on Pencil 0.7.0 using steps 1–4. Use 0.7.2 for the ledger search and shared report.

- Record the exact adapted source commit with the 0.7.0 archive. Restore into an empty checkout of that commit and compare the re-export before starting dev.
- Prepare and commit the `v0.7.2` merge on the upgrade candidate branch, then switch the restored checkout to that candidate. The release adds 28 migrations, including answer search and saved reports, and changes the dependency pins. Preserve the applied migration bytes and regenerate `sources.lock.json` from the merged tree.
- Run `rer install`, `rer setup` with the archived owner's email and `rer dev`. Check the original responses through step 5 and create the crew lead view from those responses through step 6.
- Export the upgraded installation with the saved view and a live share. Restore into a fresh copy of the upgraded source, then compare the complete re-export. The saved view should still open for the dispatcher. Try the old report path on the restored installation and verify it is unavailable. Issue a fresh link for the crew lead and test it signed out, then revoke it and check that it stops working.
