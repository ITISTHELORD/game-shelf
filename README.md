# Game Shelf – Price Watch

[Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/game-shelf-price-watch/) · [Permissions](PERMISSIONS.md) · [Test guide](TESTING.md) · [Release notes](RELEASE-NOTES.md)

Track prices and stock in Firefox for desktop. Save products from different shops, compare item or delivered prices and review price history in a single grid. Watchlists and preferences live in the Firefox profile.

## Get started

1. Install the signed extension from Firefox Add-ons, or use a disposable profile for source testing. The source version is **1.0.30**. The store can be on a different version.
2. Open a product page and use Game Shelf to add it. Check the selected variant, price, currency and delivery charge before saving.
3. Open the dashboard and run a check. Review the store link if an item appears under Check issues. Set a target or schedule checks once the listing is correct.

The extension contacts retailers you choose. Store changes, region settings and verification pages can interrupt checks. Grant access only for the sites you want to monitor. Back up your list before importing data. An import replaces the watchlist in that profile.

## What changed since the previous repository version

The Firefox ID and required permissions are the same as in 1.0.21. The new optional `webRequest` permission recognises restricted scan responses and lets the scheduler defer work. See the [permission table](PERMISSIONS.md) for what the extension observes.

## Smyths tracking

The price grid and product details show delivery and Click & Collect separately. A collection-only price is eligible for item comparisons. Delivery comparisons and delivered-price targets require an available delivery option. Store-level collection depends on the selected branch. A failed check preserves previous readings. Both options must be confirmed unavailable to report a new sold-out status.

When a saved link goes to a category, the scanner reports the original product and reference in Check issues and continues. It never picks a replacement product from the deals page. Open the intended product on Smyths and check the edition before changing a tracked listing.

## Run from source

Use Firefox 142 or newer. In a separate profile, visit `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `manifest.json`. No bundler or package installation is required. The temporary extension has the same ID as the store build.

For automated checks, install Node.js and Python 3, then run this in PowerShell from the repository root.

~~~powershell
$env:PYTHON = (Get-Command python).Source
$tests = Get-ChildItem -LiteralPath tests -Filter '*.test.cjs' | ForEach-Object { $_.FullName }
node --test $tests
~~~

The [test guide](TESTING.md) also explains how to run browser fixtures. [Validation](VALIDATION.md) records the release checks and their limits.

## Source and redistribution

The GitHub release includes tests and documentation. To reproduce the 22-file runtime, put only the root HTML, CSS and JavaScript files, `manifest.json` and `icon.png` at the top level of a ZIP. Keep the licence notices with redistributed source. GitHub source archives are not signed Firefox add-ons.

[MPL 2.0](LICENSE.txt) · [Licensing notes](LICENSING.md)
