# Northline Workshop Google Forms exports

Northline Workshop and every respondent are synthetic. The source files use
the [Google Forms response download and linked Sheet CSV](https://support.google.com/docs/answer/139706?hl=en)
and the read-only [forms.get response](https://developers.google.com/workspace/forms/api/reference/rest/v1/forms/get).
There are no live account exports or credentials in this fixture.

- Delivery is an open form with 320 linked-sheet rows in America/New_York,
  crossing the autumn DST change. The sheet retains a column for a deleted
  question. It includes two current questions named Site, one pair of identical
  response rows, a long quoted answer, a multiline answer, a text URL, date
  answers, blank answers and repeated respondent addresses.
- Winter is a closed form with 48 rows from the Forms CSV download. Its source
  zone is Asia/Kathmandu. Twelve answers reference individual Drive uploads.
  The export contains the references while the actual bytes live in Drive.
- The two mapping files are Pencil instructions. They map the two Site
  columns by confirmed question ID and keep collected addresses and the
  deleted column as historical answer data. The exports contain no operator
  roster, invitation state, or subscription status.
