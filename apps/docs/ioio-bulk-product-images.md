# Find missing images

Staff can open **Find missing images** on Inventory. The dialog shows product counts, the persisted phase for active work, recent saved thumbnails and unresolved reasons. **Continue in background**, Escape and the close button dismiss the dialog. The toolbar indicator reopens the current run. Inventory refreshes its data after an image is saved while the page is idle. **View missing products** links to inventory records and verified product references. Archived and trashed inventory is excluded.

## Discovery and permissions

1. Reuse an existing workspace image from the same model or exact product identity.
2. Check registered document image URLs and known product pages, followed by registered manufacturer and supplier catalogue entries.
3. Check licensed manufacturer documentation and artwork. The adapters use official repository indexes, fetch the assets at their recorded commit, and match product metadata to the request.
4. Search Wikimedia Commons files and exact product categories separately. Use Openverse as a fallback and check every result at its original Commons record before downloading.

Discovery uses the import ledger where it can associate a completed row with the current item. Manufacturer with exact MPN is preferred. Supplier SKUs are scoped to a supplier, and model name matches must be exact. Existing AssetModels group their units. Legacy records without enough identity evidence can remain unresolved. The importer can run independently.

The official documentation adapters cover Arduino, Espressif and Raspberry Pi Pico. Adafruit and Seeed publish licensed hardware drawings in their parts libraries. The artwork adapter checks the archive entry, part title and available SKU evidence. It extracts only the bounded breadboard view, rebuilds its SVG from permitted drawing elements and stores a raster. Presoldered boards need their own variant evidence.

The Commons adapter requires exact product evidence in the title and description, verifies explicit part numbers when supplied, and rejects apparent clones and ambiguous variants. It supports attributed CC BY and CC BY-SA works, with verified license metadata and no listed restrictions, alongside approved public-domain and CC0 works. The job ledger records the image source, author, license, modifications and Storage paths. The original rendition carries a visible credit, and both files include the attribution in Storage metadata. A workspace image copied from an existing item keeps the donor reference in its job ledger.

For your own product photos, document images or catalogues with a documented grant covering automated access, optimization and permanent reuse in this workspace, configure the optional server-side `IOIO_BULK_IMAGE_PERMISSIONS` JSON array. Use each source's actual terms or written grant. The URL and each allowed redirect or CDN origin must be listed explicitly. The catalogue adapter uses the existing structured Product parser and requires an exact manufacturer and model. A document entry uses the exact image URL identified in the grant. These illustrative URLs are placeholders.

```json
[
  {
    "product": {
      "manufacturer": "Example Manufacturer",
      "title": "X100",
      "manufacturerPartNumber": "X100"
    },
    "kind": "catalogue",
    "url": "https://manufacturer.example/products/x100",
    "origins": [
      "https://manufacturer.example",
      "https://images.manufacturer.example"
    ],
    "license": "Workspace reuse grant",
    "termsUrl": "https://manufacturer.example/terms"
  }
]
```

The product must match the configured identity. Set `kind` to `document` for an explicitly permitted direct image URL. For a grant that covers an entire catalogue, use `"kind": "catalogue-origin"` and set `pageOrigin` to the approved product-page origin in place of `product` and `url`. This lets the adapter check known product URLs across that catalogue under the same grant. The feature uses the existing Supabase Storage buckets and anonymous discovery endpoints.

## Queue behavior

One active run per workspace shares the status across staff. One leased job globally performs source work at a time. Progress is durable between stages and between attachments. Verified bytes take priority for storage and an interrupted lease can be reclaimed. Each lease uploads to its own object paths so a stale worker's cleanup cannot touch an active or completed retry. A process killed between upload and database attachment can leave unreferenced objects in Storage. Closing the browser, refreshing, navigating away or signing out leaves the same server operation active. The server resumes the persisted run when it restarts. **Stop discovery** prevents further attachments once the cancellation commits and preserves the images already saved.

Each product has a three-minute deadline from its first claim and each stage has a 70-second limit. Those budgets cap retries and waits for provider quotas. Openverse still allows one anonymous query per eight minutes across instances. If the next slot would exceed a product’s deadline, Shelf records that product as unresolved and continues with the next one. Confirmed misses are cached for 14 days. Time limits, validation failures and quota skips use a shorter one-day cache. A new workspace donor takes priority over cached misses.

## Accuracy benchmark

The original 24 products and a frozen 107-product held-out sample ran through the production discovery and image-processing functions. The held-out sample used identifiers from 56 local import fixtures and 51 representative products. The local development database held 23 active asset rows. The benchmark excluded workspace donors and private reuse grants, so it measures the public-source pipeline.

| Iteration                                         | Sample | Accepted | Verified exact | Inexact or insufficient | Correct coverage |
| ------------------------------------------------- | -----: | -------: | -------------: | ----------------------: | ---------------: |
| Initial implementation                            |     24 |        1 |              1 |                       0 |             4.2% |
| Earlier manually verified research                |     24 |        — |              — |                       — |                — |
| Combined Commons file and category search         |     24 |        8 |              6 |                       2 |            25.0% |
| Separate Commons searches and manufacturer photos |     24 |        9 |              9 |                       0 |            37.5% |
| Final                                             |     24 |       11 |             11 |                       0 |            45.8% |
| Final held-out                                    |    107 |       16 |             16 |                       0 |            15.0% |

The manually verified research returned 10 candidate images. The final automated result produced 27 independently verified images across 131 models, or 20.6% correct coverage. Forty-five models surfaced image candidates. All 27 final selections passed the separate visual review, and 104 models remained unresolved. The observed precision was 100% on 27 selections. That sample cannot establish 98% precision at inventory scale, and coverage fell short of the 85% target.

The initial full pass took 410.7 seconds. A 36.5-second rerun covered all 13 products affected by the artwork fixes. The final row-level totals substitute the rerun for those two manufacturers. The final rows logged 384 requests, or 2.93 per model, and $0 in additional charges. These timings use a serial benchmark and exclude the production queue’s Openverse reservation, write leases and Storage round trips.

Manufacturer documentation supplied 12 verified images, Commons 11, and manufacturer artwork four. Openverse issued 104 fallback queries and produced no additional accepted image in this run. Eighty-six models had no candidate. The remaining 18 unresolved models surfaced candidates that failed identity checks. No final product reached a terminal license or download rejection. An earlier file-only pass rejected six for missing or incompatible licensing evidence, and an earlier artwork pass accepted an unsoldered drawing for a pre-soldered Seeed SKU. The final adapter rejects that variant.

Known product pages can confirm identity and still lack redistribution permission. Adafruit offers a product API with conditions on photo reuse. DigiKey, Mouser, Farnell and TME each have API or image terms that need separate review before using their media as a permanent, optimized inventory image library. Use existing workspace donors or an explicit catalogue-wide grant to improve coverage in categories where public media is scarce. [Adafruit product API](https://www.adafruit.com/products_api) · [DigiKey API agreement](https://developer.digikey.com/api-user-agreement) · [Mouser API terms](https://nl.mouser.com/en/apiterms/) · [Farnell terms](https://partner.element14.com/terms) · [TME API terms](https://developers.tme.eu/pdfs/en/terms_2026-07-01.pdf)

The source adapters use [Arduino’s documentation](https://github.com/arduino/docs-content/blob/main/CONTRIBUTING.md), [Espressif’s development kits](https://github.com/espressif/esp-dev-kits), [Raspberry Pi’s documentation](https://github.com/raspberrypi/documentation/blob/master/README.md), [Adafruit’s illustration license](https://github.com/adafruit/Fritzing-Library/blob/master/LICENSE), and [Seeed’s illustration library](https://github.com/Seeed-Studio/fritzing_parts).

Run the benchmark from the workspace with a product dataset JSON file and an existing destination directory. It emits per-product JSONL, request counts, accepted thumbnails and timings. It works without a database connection.

```sh
pnpm --filter @shelf/webapp exec tsx --tsconfig tsconfig.json scripts/benchmark-bulk-product-images.ts /path/to/benchmark.json /path/to/output
```

## Claude-assisted fallback

The optional adapter runs after Commons and before Openverse. It sends manufacturer, product model, manufacturer part number, supplier SKU and known variants. Its provider contract exposes WebSearch and WebFetch only, with at most two calls per tool, three candidate pages, three image leads per page and a 35-second deadline. The provider returns a bounded JSON envelope with identity, variant, URL, source and reuse claims. A separately authorized provider must enforce the limits before dispatching tools. A supplied usage count is an output check.

An app registration needs an explicitly approved provider profile, confirmation that unattended searches are authorized, confirmation that additional paid usage is disabled, and an allowlist of public source origins whose terms permit automated reads. Production automatic image discovery has no Claude provider. This feature reuses neither the PDF helper process nor its credentials. The app has no Claude shell, filesystem, agent or MCP integration. Rotating the provider profile invalidates cached misses from the previous profile. Across worker instances, the queue reserves at most one Claude attempt per minute and persists HTTP 429 cooldowns. [Claude Code Team guidance](https://support.claude.com/en/articles/11845131-use-claude-code-with-your-team-or-enterprise-plan) · [WebSearch behavior](https://code.claude.com/docs/en/tools-reference#websearch-tool-behavior)

Shelf follows candidate references through its own redirect and SSRF checks. It requires a single structured product with exact brand, model and applicable MPN or SKU. A proposed image must agree with the image in that product's metadata, and relative paths resolve against the final validated document URL. The app checks configured reuse grants before downloading. It writes accepted images, thumbnails and grant metadata through the existing Supabase path. Exact product page links can appear in the existing missing-products list even when the image is ineligible. A claimed licence in Claude output cannot grant reuse permission.

### Recorded Linux replay

The supplied Linux trial reported product pages for 18 of 20 products with WebSearch. Its six WebSearch and WebFetch records contain candidate pages and direct image URLs for all six products. The separate replay and connectivity checks made zero new Claude calls.

| Metric                                                     | Recorded six-product sample |
| ---------------------------------------------------------- | --------------------------: |
| Products with reported page URLs                           |                       6 / 6 |
| Products with reported direct image URLs                   |                       6 / 6 |
| Products whose pages Shelf read from approved test origins |                       3 / 6 |
| Independently confirmed exact product pages                |                       1 / 6 |
| Independently confirmed incorrect variants                 |                       1 / 6 |
| Successful downloads by the image validation pipeline      |                       0 / 6 |
| Visually verified exact images                             |                       0 / 6 |
| Confirmed image reuse permission                           |                       0 / 6 |
| Automatically accepted images                              |                       0 / 6 |

The Shelf replay retained the Bosch order-number reference. SparkFun's listing used a different identifier from the requested Arduino MPN, and the reported Arduino documentation image resolves to SVG. The Seeed listing exposed pre-soldered SKU `102010635` for standard SKU `113991115`. A Raspberry Pi image responded to HEAD with PNG metadata. Its product page denied the automated request. A Bosch image redirected to a same-origin bundle image. These connectivity checks fetched no image body. The Core Electronics robot file returned HTTP 403, and Fluke's terms prohibit automated access, so Shelf did not fetch those catalogue pages during the replay. [Seeed model variants](https://files.seeedstudio.com/wiki/SeeedStudio-XIAO-ESP32S3/res/PCN-XIAO_ESP32-S3_Sense_Series_Camera_Upgrade.pdf) · [Fluke terms](https://www.fluke.com/en-us/fluke/fluke-terms-of-use)

Regression tests replay the six records with controlled product-page responses. Separate synthetic fixtures test relative URLs after redirects, product-group and variant rejection, malformed and oversized downloads, untrusted licence claims, verified licence acceptance and provider or HTTP rate limits. The benchmark runner accepts the same 131 inputs through its programmatic interface when an authorized provider is available. The six records are reproducible without Claude credentials.

```sh
pnpm --filter @shelf/webapp exec tsx --tsconfig tsconfig.json scripts/benchmark-claude-product-images.ts https://www.seeedstudio.com https://www.bosch-professional.com https://www.sparkfun.com https://docs.arduino.cc
```

## Local verification and maintenance

In the local browser, a run continued through closing the dialog, Escape, navigation, refresh and logout. The app saved a thumbnail while the inventory page remained open, preserving its filter and selected row. A browser-close and app-restart test exercised a deliberately delayed local fixture. A separate run verified that **Stop discovery** preserved an image already saved during the run.

The loopback development workspace verified staff and student gates, a single active run on duplicate starts, background stage transitions with no browser open, cancellation and writes to local Supabase. A synthetic expired lease recovered without overwriting an existing image or writing to a different organization. The worker saved both WebP files and their attribution, and the ledger kept the source and license.

This feature uses existing database tables. Accepted images and thumbnails use the existing Supabase `assets` bucket for individual asset records and `files` for asset-model records. The documented nightly database backup covers their metadata and references. A separate Storage backup must include the objects in both buckets. Production has a combined-backup timer, but a successful archive or restore covering both buckets has yet to be verified for this release. See [IOIO database backups](./ioio-database-backups.md).

The web entry point, asset index header and SSRF/image helpers may need reconciliation on future upstream merges.
