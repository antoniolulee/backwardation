# Commodity Futures Monitor

Track backwardation and contango across 47 energy, metal and agricultural futures markets. The dashboard compares the two nearest eligible contracts using closes from the same trading session.

## Run locally

1. Install Node.js 24 LTS and run `npm ci`.
2. Get a personal [FinzData API key](https://finzdata.com/docs). Copy `.env.example` to `.env` and set `FINZDATA_API_KEY` there.
3. Run `npm run verify:live` to check WTI, Brent, gold, corn and coffee. It reports an unsuccessful verification if a market has fewer than two comparable closes or its latest session is more than four calendar days old.
4. Run `npm run update` to fetch data and `npm run dev` to open the dashboard. Use the local URL printed by Vite. Without a local snapshot, the dashboard displays clearly labelled sample data.

## Read the signals

- **Spread** is the front close minus the next listed close, in the market's quote unit. **M1–M2 %** divides that difference by the front close when both closes are positive. Markets within ±0.25% are flat. With nonpositive prices, the panel uses the sign of the absolute spread and leaves the percentage blank.
- **Newly backwardated** shows markets that entered backwardation since the prior available session with the same pair. **Strongest backwardation** ranks by the percentage spread. The dashboard labels contract rollovers and shows the previous session date beside each change.
- **Latest market session** is the newest session in the snapshot. **Last checked** is the last fetch attempt. Rankings and signal totals exclude stale results. Use **All markets** to inspect the last available data.

## Data refresh

The worker writes `data/latest.json` and private session files under `data/history/`. It spaces out requests and retries a rate-limited request once when the server's wait is at most 60 seconds. If the limit persists, the worker preserves previous rows for the affected markets and stops making requests for that run. After the limit resets, `npm run update -- --resume` retries only the failed markets. The browser rereads the snapshot every five minutes.

Scheduled and manual updates share `data/update.lock`. If a process was forcibly stopped, confirm that no update is running before removing the empty lock directory with `rmdir data/update.lock`.

### macOS background schedule

From the project directory, after setting up `.env`, generate and load the LaunchAgent. It runs Monday to Friday at **12:17 in the Mac's local time zone**, including when the browser is closed. Regenerate it if the project moves or the Node executable changes.

```sh
mkdir -p data "$HOME/Library/LaunchAgents"
node scripts/launch-agent.mjs > "$HOME/Library/LaunchAgents/local.backwardation.update.plist"
plutil -lint "$HOME/Library/LaunchAgents/local.backwardation.update.plist"
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/local.backwardation.update.plist"
```

Run `launchctl kickstart "gui/$(id -u)/local.backwardation.update"` to trigger it immediately. Runtime logs are `data/launchd.log` and `data/launchd-error.log`. Run `launchctl bootout "gui/$(id -u)/local.backwardation.update"` to unload it.

## Personal dashboard on GitHub Pages

The site remains publicly reachable. It serves an encrypted market file and asks for a private unlock code. Entering the code decrypts the latest snapshot on your device. The browser does not send the code to a server or save it between visits.

1. Choose **GitHub Actions** as the source in **Settings → Pages** and enable **Enforce HTTPS**. Use only the HTTPS URL to unlock the dashboard.
2. Create an Actions environment named `finzdata-publication` restricted to the default branch. Add `FINZDATA_API_KEY` and `PAGES_DATA_KEY` as environment secrets. Use a randomly generated 32-byte base64url value for `PAGES_DATA_KEY`, which is also the unlock code you keep privately. To generate one, run `node -p "require('node:crypto').randomBytes(32).toString('base64url')"` in a trusted terminal. Save it in your password manager.
3. Run **Publish live market dashboard** from the default branch for an initial deployment. After that, GitHub Actions schedules one update Monday through Friday at 19:17 New York time, 2 hours and 17 minutes after the usual 17:00 close. The dashboard uses sessions dated no later than that New York calendar date. FinzData may publish individual markets later. GitHub may disable schedules on public repositories after 60 days without repository activity. Re-enable the workflow in Actions if that happens.

The Actions runner fetches real daily closes in one request per market (47 in a normal run). A rate-limited request can be retried once, and opening the dashboard makes no FinzData requests. The Pages updater skips the separate contract-coverage lookup, so the interface marks exact expirations unconfirmed. The runner encrypts the projected market fields with AES-256-GCM and writes only the encrypted artifact. A provider failure or an entirely stale feed preserves the previous deployment. `npm run build:pages` compiles the encrypted-data client. `npm run build` and `npm run preview` still build and serve the local demo.

The published JavaScript is accessible to visitors. Your API key, unlock code, local snapshot, private history and `.env` stay outside the deployed artifact. Before making a public commit, review both the files Git will include and the author name and email Git will publish.

If FinzData is unavailable before the first deployment, a manual run can select `cached` to publish a previously saved FinzData snapshot. Configure the gzip-compressed, base64-encoded local snapshot as the temporary environment secret `PAGES_CACHED_SNAPSHOT_GZIP`. After publication, delete that temporary secret. The site preserves the original market dates and marks all saved quotes stale. Scheduled runs always query the live API.
