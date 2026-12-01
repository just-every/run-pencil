# Atlas Robotics warehouse robot support

Atlas Robotics is a fictional 120-person Berlin company shipping mobile robots to warehouses. Its field support team needs each report tied to a unit. Customers whose shift has stopped need to know to use their existing phone support channel after submitting.

## Install the example

1. From the checkout root, run `rer dev` and open its private owner link. Finish setup as **Atlas Robotics** with time zone `Europe/Berlin`. For startup help, see the [installation guide](../../docs/guide/install.md).
2. In **Settings → Business branding**, set **Business name** to `Atlas Robotics`, **Supporting line** to `Support for your warehouse robot fleet` and **Accent colour** to `#155E75`. Choose **Save business branding**.
3. From **Flows**, choose **Import a form** and **Typeform**. Upload [warehouse-robot-support.typeform.json](warehouse-robot-support.typeform.json) under **Form definition JSON**. Leave the response CSV blank. This is an offline import.
4. Choose **Review import**. Check that **Robot asset ID** and the conditional jump to the shift-stoppage receipt are mapped. Acknowledge the review, choose **Import reviewed form**, then **Continue import** and **Open the imported draft**.
5. Preview both paths. On the question **Has this stopped work on your shift?**, the default goes to the standard receipt. The **Yes** rule goes to the receipt that asks the customer to call support. Save as a team template if the team will create more flows from this design. Publish, then open the public link shown under **Share** in a signed-out window.

## Check the change

1. Check the welcome screen for **Atlas Robotics**, its supporting line and teal accent. Start the form and confirm **Robot asset ID** is required.
2. Submit a report for `AR-BER-1042` with a short problem description and answer **Yes** to the shift-stoppage question. The receipt asks the customer to call Atlas Robotics support and have the asset ID ready. The receipt provides instructions without triggering a phone call or paging anyone.
3. Submit a second report with `AR-BER-1043`, a different description and **No**. The standard receipt confirms the report was received.
4. In the owner app, open **Results → Response ledger**. Open **View answers** to check the asset ID on each response, then search for `AR-BER-1042` in **Search responses** and press Enter. Only that report should match.
5. Leave the search in place and choose **Export JSON** or **Export CSV**. Check that the single exported response includes the **Robot asset ID** answer with `AR-BER-1042`.

The brand lives in workspace settings and the question, copy and route live in the imported draft. The example can be reproduced from this directory in any fresh Pencil workspace. See the [adaptation guide](../../docs/guide/adapt-pencil.md) to apply the same steps to another business.

The browser test runs this example against a separate local test workspace:

```sh
pnpm exec playwright test tests/e2e/atlas-robotics.spec.ts --workers=1
```
