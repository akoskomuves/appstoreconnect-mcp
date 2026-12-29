---
'@akoskomuves/appstoreconnect-mcp': patch
---

Security: limit where tools can send data and which files they can write.

Tool arguments can be influenced by text an agent reads, so URLs and paths are now treated as untrusted:

- `asc_upload_asset_chunk` only uploads to URLs that App Store Connect returned to this server, and only with `PUT`. Before this, it would send any local file to any URL. After a server restart, fetch the asset again before uploading its remaining chunks.
- `asc_download_analytics_report_segment` only downloads from the storage hosts Apple uses for report segments.
- `saveTo` on `asc_download_analytics_report_segment`, `asc_get_sales_report` and `asc_get_finance_report` must be a new `.csv`, `.tsv` or `.txt` file at an absolute local path. **Existing files are no longer overwritten.**
- The App Store Connect token is only ever sent to `api.appstoreconnect.apple.com`.

If Apple moves report segments to a new host, the person running the server can add it with the `ASC_ALLOWED_STORAGE_HOSTS` environment variable. The composite `asc_upload_*` tools are unaffected.
