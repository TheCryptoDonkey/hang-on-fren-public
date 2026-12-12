# Checked Hang On, Fren deployment

Pushes to `main` or `master` and manual runs of [Deploy](../.github/workflows/pages.yml)
first run the [reliability checks](../.github/workflows/checks.yml). These
cover unit tests, type checks, client and server builds, deployment command
boundaries, SDK QR decoding and isolated claim recovery across delays and
restarts. Run `npm run test:championship` for the browser gameplay check.

The custom hostname uses the archived `checked-client` and compares
`checked-api` with the installed server. **The client workflow cannot install
or restart the API.** GitHub Pages builds separately with the repository base
path and provides no same-origin claim API. Manual `client_only` skips Pages.

## Roll out scoreboard v2 before activating the client

1. Obtain separate approval for the API change. Preserve the existing claim
   journal, signer, relay settings and previous binary. Check the journal
   against the new server in isolation before switching over.
2. Using operator access, install the manifest-verified `index.js` from the
   same revision's `checked-api` and restart the service. Verify internal
   `/healthz` and public `/api/claim/health` return `ok: true`,
   `signer_configured: true` and `board_version: 2`. Check the expected game
   public key and publication settings.
3. Activate the matching checked client. If the original workflow stopped on
   an API mismatch, rerun the client deployment for that revision. Confirm
   `/version.json`, the client manifest hashes and `/api/claim/health`.

The client checks for board version 2 or newer before submitting World or
Daily runs. Earlier APIs shared World and Grand addresses and rejected Daily.
The score event's `d` tag is `hangonfren:<player-pubkey>:<level-key>`.

| Tour | Level key | Compatibility |
| --- | --- | --- |
| Grand | `N` | Numeric levels 1–10, including legacy runs without a tour |
| World | `world-N` | Levels 1–4 now have independent addresses |
| 600B Years BC | `stone-N` | Existing levels 1–5 unchanged |
| Daily | `daily-YYYY-MM-DD-1` | One Classic stage with `tour=daily` and a `day` tag based on UTC `started_at` |

Restart preserves confirmed legacy World records without rewriting old
numeric relay events. The service blocks republication of an unconfirmed
legacy World event with `409 recovery_legacy_address` to protect Grand scores.
Historic migration with `server/migrate-gamestr.ts` requires separate
authorisation.

## Deployment access and rollback

Install the root-owned [forced command](../tools/deploy-remote.py) at
`/usr/local/libexec/hof-deploy`. Restrict the dedicated deployment public key
with `restrict,command="/usr/local/libexec/hof-deploy"`. This confines Actions
to release uploads, API comparison and activation. Use a dedicated SSH key
and pin the host key. Keep private deployment details outside the repository.

Configure `HOF_DEPLOY_HOST`, `HOF_DEPLOY_USER`, `HOF_DEPLOY_SSH_KEY` and
`HOF_DEPLOY_KNOWN_HOSTS` as repository secrets. The installed handler fixes
the release root. The legacy `HOF_DEPLOY_ROOT` secret is unused.

Each source revision, run and attempt gets its own release directory. Before
atomically switching `current`, the handler checks client hashes, revision,
version stamp, live health and byte equality of the checked and installed
API entry points. Keep previous releases. To roll back the client, use
operator access to atomically restore the previous `current` link and repeat
the public checks. Keep a v2-compatible API after new journal writes. Older
binaries cannot safely read the new records.

Physical camera, signer, controller and paid-wallet checks require separate
acceptance.
