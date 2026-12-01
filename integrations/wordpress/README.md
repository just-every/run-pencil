# Pencil forms for WordPress

1. Copy this directory into `./wp-content/plugins/pencil` on your WordPress site, with the directory and plugin file readable by your WordPress PHP user, then activate **Pencil forms** in Plugins. No theme changes are needed.
2. In `wp-config.php`, before WordPress loads, set the Pencil installation origin:

   ```php
   define('PENCIL_INSTALLATION_URL', 'https://forms.example.invalid');
   ```

   Use your actual Pencil origin, with no path, query, fragment or credentials. HTTPS is required except for a loopback development installation. The URL is administrator configuration, so post authors cannot use a shortcode to execute scripts from another site.
3. In Pencil, open Settings and add the exact WordPress origin to the allowed embed hosts, including its port when present. Publish the Pencil form.
4. Add a Shortcode block to a WordPress page and publish it:

   ```text
   [pencil flow="customer-feedback"]
   ```

   Replace `customer-feedback` with the published form's slug. Use lowercase letters, digits and single separating hyphens, up to 120 characters. Missing or invalid values and unsupported attributes render an unavailable message and load no script.

The shortcode defaults to Pencil's asynchronous inline embed. Set `mode="popup"`, `"full-page"`, `"popover"`, `"slider"` or `"side-tab"` to add an **Open form** button. An unlisted WordPress host is refused before the form renders. WordPress must permit the script to load and send its origin as the Referer. Pencil stores the responses and sends layout and completion events to WordPress.

Declare campaign fields in Pencil and publish the form before adding them to your shortcode:

```text
[pencil flow="customer-feedback" forward="utm_source,utm_campaign" fixed_utm_campaign="spring" ga4="cookie"]
```

`forward` selects up to 20 URL parameter names. `fixed_<field>` sets a declared field on this embed. Fixed values override values queued by site JavaScript, which override forwarded URL values. Queue a `hidden` command before the frame initializes, for example `(window.pencil = window.pencil || []).push(['hidden', {utm_source: 'newsletter'}])`. The `ga4="cookie"` option reads the site's existing `_ga` cookie as a fallback for a declared `ga_client_id`. Anonymous forms discard click IDs.

The existing script embed browser journey installs this actual plugin in disposable WordPress and MariaDB containers, publishes native shortcode pages and checks collection and refusal. It requires Docker with Compose. Run `pnpm exec playwright test tests/e2e/script-embed.spec.ts --workers=1` from the checkout; the lifecycle helper removes its containers and volumes on success or failure.
