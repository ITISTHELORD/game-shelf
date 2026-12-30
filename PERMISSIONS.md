# Game Shelf 1.0.30 · permissions and data use

The only manifest change from 1.0.29 is the version number. Delivery and Click & Collect states are stored with the listing and can be included in exported backups. No native messaging host is needed.

| Access | Manifest entry | Purpose |
| --- | --- | --- |
| Required | `storage` | Stores product URLs, price and stock history, preferences, schedules, scan results, optional rules and local backup state. |
| Required | `alarms` | Wakes scheduled price, stock, priority, retry and backup tasks. |
| Required | `notifications` | Shows configured price, availability, summary and failure alerts. |
| Required | `tabs` | Inspects tab URLs and loading state to identify retailer pages, reuse the grid and manage scan tabs. |
| Required | `activeTab` | Supports user-initiated actions on the current product page. Ongoing checks rely on separately approved site access. |
| Required | `https://api.frankfurter.dev/*` | Downloads reference exchange rates for the chosen base currency. The request omits credentials and the referrer. |
| Optional | `https://*/*` | Allows users to add HTTPS stores with different domains. The interface requests specific origins for tracked pages, searches, store tools and optional ntfy.sh delivery. |
| Optional | `downloads` | Writes dated local backups. Optional retention can remove older backup files recorded by the extension. |
| Optional | `webRequest` | Detects restricted main-frame responses on tracked scan tabs. The handler checks HTTP 403, 429 and 503 and reads Retry-After to defer requests. |

## Data handling

The Firefox manifest declares `browsingActivity`, `websiteContent` under `data_collection_permissions.required`. Private browsing is disabled in this manifest.

Saved products, store preferences and history live in Firefox extension storage. A normal store tab sends the product URL and can use existing site cookies. Supported static checks can instead fetch an approved URL without credentials. Images, when enabled, can contact retailer image hosts. The selected retailer receives search text for discovery. A user-opened site search can fall back to Google with the store domain and query.

Automatic currency requests send the base currency to Frankfurter. Optional ntfy.sh delivery sends the alert title and text, potentially including product names and prices, to the configured topic. The topic is stored separately from exported watchlists. Desktop alerts can reveal products on screen. Keep exported JSON private.

The issue report reads the local snapshot. Opening it does not initiate a store check. The Ko-fi link opens an external page only when selected.

## Code to inspect

Review popup.js for the current page, advanced.js and deals.js for site requests and optional features, background.js for the scan queue, rates, alerts and backups, and core.js plus reader.js for matching and page inspection.

`issues.js` creates the warning report. `refresh.js` schedules dashboard updates and defers pending work while a tab is hidden. `dashboard.js` renders the user interface. The manifest lists the background scripts in load order.
