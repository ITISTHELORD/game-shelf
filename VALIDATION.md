# Game Shelf 1.0.30 validation

- All 22 runtime files match the versioned extension package, byte for byte. The original source snapshot contained the same runtime plus developer material. This repository includes the editable runtime, fixtures, licence and contributor documentation.
- All 61 Node tests passed with Node.js 26.13.0. They cover redirects, queue continuation, missing products, matching, import validation, retries, history and alert eligibility.
- All 29 reader fixtures passed in a fresh headless Firefox 162.0.2 profile. The test server used loopback, with the tested page limited to local resources. Coverage includes delivery and collection states, inconsistent or missing selectors and ambiguous prices.
- The extension ID and required permissions match the earlier repository version. See [Permissions](PERMISSIONS.md) for the optional access and data handling.

These checks use synthetic markup and local responses. Retailer stock, account state, branch selection, live price changes and Mozilla review are outside this run. For repeatable steps see [Testing](TESTING.md).
