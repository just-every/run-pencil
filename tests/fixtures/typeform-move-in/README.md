# Northstar Bicycle Co.

These synthetic files follow the published Typeform formats. The [form inventory](https://www.typeform.com/developers/create/reference/retrieve-forms/), [form definitions](https://www.typeform.com/developers/create/reference/retrieve-form/) and [workspace roster](https://www.typeform.com/developers/create/reference/retrieve-workspace/) are separate Create API responses. Each UTF-8 CSV follows the [Results export](https://help.typeform.com/hc/en-us/articles/360029253572-Export-your-responses) with the response ID, UTC start and submit times, a column per multiple-selection option and the Ending column.

The workshop form has 240 responses. Two responses have identical answers and times with distinct source IDs. Other rows cover multiline quoted Unicode, a long answer, unanswered fields, hidden region metadata and instants on either side of the New York daylight saving transition.

The winter pilot is retired in the fictional company's inventory. Its current definition is private. Its 128-row CSV is a saved historical export from before deletion of the locker question. Twelve rows contain expired upload references. A source deletion performed before making any export would leave no record for Pencil to import.

The company confirmed that positions 1 through 4 in the workspace `members` array are active owners of this workspace. Position 8 lacks confirmed active access. The API shows the other three positions as `member`, which does not establish the permissions shown in the Typeform UI. These confirmations belong to the rehearsal, outside the Typeform file format.
