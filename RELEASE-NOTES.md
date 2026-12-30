# Game Shelf 1.0.30

- Smyths listings now show delivery and Click & Collect stock separately. If both are out of stock, Game Shelf keeps your last known price and marks the item unavailable.
- The scanner reads the current sale price when an item is available for collection. Collection-only deals count toward item-price targets. Delivered-price comparisons and alerts require delivery availability.
- If Smyths sends a listing to a deals page, Game Shelf identifies the original game and reference, retains earlier readings and moves to the next check. See **Check issues** for the affected listing.
- A change to the descriptive part of a Smyths link can still match the same product reference in the same region.

The Firefox add-on ID and required permissions are unchanged from 1.0.21, the preceding GitHub snapshot. The intervening updates added optional `webRequest` access to recognise HTTP 403, 429 and 503 responses during store scans and read retry timing. There is no permission change from 1.0.29.

This is a source release. The 22 runtime files match the 1.0.30 extension package. All 61 Node tests and 29 offline browser fixtures passed. [Permissions](PERMISSIONS.md) · [Test instructions](TESTING.md) · [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/game-shelf-price-watch/).
