# Game Shelf 1.0.30 test guide

Use a fresh Firefox test profile. The add-on ID matches existing installations. **Importing a backup replaces the watchlist in that profile.**

## Local checks

Extract the source ZIP. Run the following in PowerShell from the extracted source directory with Node.js and Python 3 available. Set the PYTHON3 environment variable to the Python executable if the python3 command is unavailable.

```powershell
$files = Get-ChildItem -LiteralPath tests -Filter '*.test.cjs' | ForEach-Object { $_.FullName }
node --test $files
```

For browser fixtures, serve the source on the loopback interface in a test directory and open [the local reader tests](http://127.0.0.1:8765/tests/reader.html) in Firefox.

```powershell
python -m http.server 8765 --bind 127.0.0.1
```

Expect 29 passes. The synthetic product panel has separate delivery and collection radio labels, a sale price, an old RRP, a disabled basket button, a hidden alternative and unrelated page text. Tests include contradictory generic product data and both price and stock-only reads.

## Review the dashboard

1. Extract the outer submission kit. In the test profile open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `Upload/Game-Shelf-Price-Watch-v1.0.30.zip`.
2. Open the price grid. Set both schedules to manual and choose manual currency rates for an offline review. Opening **Check issues** reads saved results.
3. Optionally import the fictional **Review sample.json** included in the submission kit. Use **Import backup** in price changes. Keep the sample paused and leave the fictional links unopened. Look for Orchard Demo and its two Amazon IE listings.
4. For an optional live check, open a real Smyths Ireland product page with two stock options. Track it in the test profile, grant access to that store if prompted, and refresh. Compare each line with the store's own label. A collection-only item should not show a delivered total. A sold-out item should retain an earlier valid price if one exists.

The automated redirect fixture is in `tests/smyths-redirect.test.cjs`. It checks that a deals page cannot supply a product price and that the next listing runs.
