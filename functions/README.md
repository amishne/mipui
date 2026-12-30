# Mipui Cold Storage Cloud Functions

Most maps are never opened again, but the Realtime Database is expensive. These
functions move maps that weren't modified in the last 90 days to Firebase
Storage, which is much cheaper, and move them back when someone opens them.

## In case of emergency

The entire system is controlled by a single value in the Realtime Database:
`bookkeeping/mode`. To change it open the
[Firebase console](https://console.firebase.google.com/), choose the project,
go to Realtime Database, and edit the value (without quotes).

1. **Stop**: set `bookkeeping/mode` to `off`. No more maps are offloaded, at most
   the single map being handled right now. Maps that are already in cold storage
   still get restored when opened.
2. **Undo**: set `bookkeeping/mode` to `restoreAll`. Every map in cold storage is
   moved back to the database, exactly as it was. Follow the progress in
   `bookkeeping/stats/restored`. Once done, the mode changes to `off` by itself.
   Check that `bookkeeping/failedToRestore` doesn't exist; maps listed there are
   still safe in cold storage.
3. **Go back to Mipui 1.0**: roll back the site in the release history under
   Hosting in the Firebase console. **Only do this after step 2 is done**: Mipui
   1.0 doesn't know about cold storage, so maps that are still there would appear
   empty. Maps edited with Mipui 2.0 do work in Mipui 1.0.

## Modes

| `bookkeeping/mode` | |
|---|---|
| `off`, or anything not listed here, or missing | Does nothing. |
| `dryRun` | Goes over all maps once and only reports what is old. Then turns off. |
| `on` | Continuously offloads old maps. |
| `restoreAll` | Moves everything back. Then turns off. |

Set `bookkeeping/offloadLimit` to a number to turn off after that many maps were
offloaded. It counts down, so once it's 0 delete it or increase it before turning
on again.

`bookkeeping/stats` has the results: `scanned`, `old`, `oldBytes`, `offloaded`,
`restored`, `skipped` (maps too problematic to offload, which remain in the
database), `failedToRestore`, `startedAt` and `completedAt`. They are reset when
the mode changes.

Everything under `bookkeeping` is only accessible to admins.

## Functions

* `coldStorageSwitch`: runs when `bookkeeping/mode` changes, and starts the
  appropriate loop.
* `offloadOldMaps`: offloads a batch of 10 maps, and schedules itself to run again
  a minute later. A map is only removed after its upload was verified, and only if
  it wasn't modified meanwhile.
* `janitor`: runs daily, but only to check on the loop: it starts a new one a week
  after the previous one was done, or if it got stuck.
* `restoreMap`: called by the web app when a map isn't in the database. Works in
  every mode, and never overrides a map that's in the database.
* `restoreAllMaps`: restores a batch of 10 maps, one at a time, and schedules
  itself to run again immediately.

Batches are intentionally tiny, so that runs are short and don't time out. If a run
fails anyway it's retried with a single map, and then that map is skipped. Avoid
increasing them.

When a map was last modified is stored in its `lastModified` property (`m`), which
the web app updates on every write. Creating a map counts too. A map with neither
is considered old.

`content.js` is copied from the web app before deploying and before testing.

## Rollout

1. Deploy everything to `mipui-dev`, and try all of the modes there.
2. Deploy the functions to `mipui-prod`. They're off until the mode is set.
3. In the Google Cloud console, check that the bucket has soft delete or object
   versioning, as another way to recover files.
4. Deploy the site to `mipui-prod`.
5. Wait, ideally for 90 days. Maps edited only in Mipui 1.0 have no
   `lastModified`, so until they're edited again even active ones look old. They
   would be restored when opened, but pages still running Mipui 1.0 can't do that.
6. Set the mode to `dryRun`, and check that the stats are reasonable.
7. Set `offloadLimit` to 100 and the mode to `on`. Open some of the maps that were
   offloaded.
8. Delete `offloadLimit` and set the mode to `on`.

Always deploy with an explicit project, since the default one is `mipui-prod`:

```bash
firebase deploy --only functions --project mipui-dev
```

## Testing

All tests run locally using emulators, and never access a real project. The
emulators require **Java 21 or higher** and the Firebase CLI
(`npm install -g firebase-tools`).

Unit tests, and tests of the functions with a database and storage:
```bash
cd functions
npm install
npm test
npm run test:integration
```

Tests of the entire system, with the web app running in a browser. These include
going from Mipui 1.0 to 2.0 and back, and the pages under `test/`:
```bash
cd functions && npm install && cd ../test/e2e
npm install
npx playwright install chromium
npm test
```

### Troubleshooting Tests

If the tests fail to start the emulators:

1.  **Java Version**: The Firebase Emulator Suite requires **Java 21 or higher**.
    *   Verify with `java -version`.
2.  **Environment Variables**:
    *   Ensure `JAVA_HOME` points to your JDK installation (e.g., `C:\Program Files\Java\jdk-21...`).
    *   Ensure `%JAVA_HOME%\bin` is in your system `PATH`.
    *   *PowerShell Example*:
        ```powershell
        $env:JAVA_HOME="C:\Path\To\Jdk"; $env:PATH="$env:JAVA_HOME\bin;$env:PATH"
        ```
3.  **Port Conflicts**:
    *   If you see "Port 9000 is not open" or "Address already in use", a zombie Java process might be holding the port.
    *   **Fix**: Find and kill the process.
        ```powershell
        netstat -ano | findstr :9000
        taskkill /F /PID <PID>
        ```

### Log Retention (Cost Saving)
Since `offloadOldMaps` runs frequently, logs can accumulate. To save costs, set the retention of your default log bucket to 1 day:
```bash
gcloud logging buckets update _Default --location=global --retention-days=1 --project=mipui-dev
```
