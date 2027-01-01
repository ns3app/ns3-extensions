# ns3-extensions

Official extension repository and registry for **ns3** (by Issan Naik).

Extensions live separately from the main `ns3` app so provider fixes and updates
ship instantly through the registry without releasing a new app build.

## Registry URL

```text
https://raw.githubusercontent.com/ns3app/ns3-extensions/main/registry.json
```

## Included Extensions

| ID | Display Name | Version | Capabilities |
| --- | --- | --- | --- |
| `ns3-stream` | ns3 Stream | `1.3.2` | Metadata, Downloads |
| `ns3-amazon-music` | ns3 Amazon Music | `1.0.0` | Metadata, Downloads |
| `ns3-apple-music` | ns3 Apple Music | `1.1.4` | Metadata, Downloads, Lyrics |

## Updating or Adding an Extension

1. Edit or add a folder under `extensions/<id>/` containing only:
   - `manifest.json` (`name` must match folder name, `version` must be valid semver)
   - `index.js`
2. Bump `version` in `manifest.json`.
3. Run locally (optional — GitHub Actions also runs automatically on push to `main`):

   ```bash
   python3 scripts/build_registry.py
   ```

4. Push to `main`. GitHub Actions deterministically rebuilds `packages/<id>.ns3ext`,
   recomputes SHA-256 checksums, and updates `registry.json`.
   Connected `ns3` apps pick up the new version automatically on next launch or refresh.

## Security

- Do **not** commit personal tokens, cookies, API keys, or session secrets.
- Every package entry in `registry.json` is verified by SHA-256 before installation.
