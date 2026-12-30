# Deploying Mipui 2.0 with cold storage

Instructions for whoever deploys this, whether a person or an AI agent. They
assume no knowledge other than what's in this repository. How the system works is
described in [README.md](README.md).

Mipui is a live site with thousands of monthly users and about 680,000 maps, which
exist nowhere else. When in doubt stop and ask the owner; no step here is urgent.

## Rules

* **Always pass `--project` explicitly.** The default project in `.firebaserc` is
  `mipui-prod`.
* **Never run `firebase deploy` without `--only`.** The database and storage rules
  didn't change and shouldn't be deployed. If a step seems to require changing
  them, stop: something else is wrong.
* **Get the owner's explicit approval at every step marked with 🛑.** Approval of
  one step isn't approval of the next.
* Never write to, or remove, anything under `maps` or `users` in `mipui-prod`. In
  `mipui-prod` only `bookkeeping/mode` and `bookkeeping/offloadLimit` are ever
  changed manually.
* Don't increase the batch sizes in `index.js`. They're tiny on purpose, since
  larger ones have timed out. The first loop taking about 47 days is expected and
  accepted.
* If a deployment offers to delete functions that aren't in this repository,
  decline and ask the owner.

## Current state

* Everything is in the `v2` branch. The live site is `master`, which has no commits
  that `v2` doesn't have, so it can be fast-forwarded.
* This is tasks 0 to 3 of the [roadmap](../public/docs/mipui2.md). Tasks 4 and 5
  weren't started, and don't need to be for this to be deployed.
* Logging in must be set up by the owner in the Firebase console of each project
  before the site is deployed there, under Authentication. Otherwise everything
  else works, but logging in fails:
  * Under "Sign-in method" enable "Email/Password", "Google" and "Anonymous".
  * Under "Settings", "Authorized domains", add the domains that the site is
    served from: `mipui-dev.web.app` in `mipui-dev`, and `www.mipui.net` and
    `mipui.net` in `mipui-prod`.
* There's no CI. Pushing or merging to any branch deploys nothing.
* All tests pass locally with emulators. **Nothing of this was tested in a real
  project.** What the emulators can't show is covered in step 2: permissions, real
  scheduling, and database access using real credentials.

What the site does differently: `lastModified` is updated on every write, a map
that isn't in the database is requested from cold storage, and the Firebase SDK is
8.10.1 instead of 4.3.1. Users can also log in, star maps, and see them in
`/app/user.html`. No existing map changes until it's edited or restored.

## The switch

Everything is controlled by `bookkeeping/mode` in the Realtime Database. While
it's missing or `off` nothing is offloaded. Changing it takes effect immediately.
It's a JSON string, so with the CLI it's easiest to write it from a file, which
avoids differences in quoting between shells. For example, `off.json` containing
exactly `"off"`:

```bash
firebase database:set /bookkeeping/mode off.json --force --project mipui-dev
```

Prepare such files for `off`, `on`, `dryRun` and `restoreAll` in a temporary
directory outside the repository. To see what's going on:

```bash
firebase database:get /bookkeeping --pretty --project mipui-dev
```

```bash
firebase functions:log --project mipui-dev
```

The owner can do the same in the Firebase console, without the quotes.

## Step 1: Test locally

Requires Node 22, Java 21+ and the Firebase CLI. Run all the tests as described in
[README.md](README.md#testing). They only use emulators.

Expected: 6 unit tests, 23 integration tests and 38 end-to-end tests pass. Don't
continue otherwise. If the emulators fail to start, a previous run might still be
using the ports. Don't run several suites at once, since the emulators share ports
and temporary files.

## Step 2: Try it in mipui-dev

🛑 Ask the owner whether any map in `mipui-dev` matters, and whether some other
version of these functions is deployed there.

1. Check that the project is on the Blaze plan, and that it has a default Storage
   bucket. Both are required.
2. Deploy the functions. The first time, the CLI enables several APIs (including
   Cloud Tasks and Cloud Scheduler), which might require running it again after a
   few minutes.

   ```bash
   firebase deploy --only functions --project mipui-dev
   ```

   Expected: five functions, `offloadOldMaps`, `restoreAllMaps`, `restoreMap`,
   `janitor` and `coldStorageSwitch`.
3. Serve the site locally, for example with `npx http-server public`, and open
   `/app/index.html`. Any address other than `mipui.net` uses `mipui-dev`.
4. Create a map, edit it, and reload it. In the database it should have a recent
   `payload/latestOperation/p/m/n`. Fork it too.
5. Create an old map. Save this as `old_map.json`:

   ```json
   {
     "secret": "test",
     "metadata": {"created": 1500000000000},
     "payload": {
       "fullMap": {
         "ver": "1.0",
         "lastOpNum": 1,
         "props": {"n": "Cold storage test"},
         "content": {
           "0,0": {"1": {"k": 0, "v": 0}},
           "1,1": {"1": {"k": 0, "v": 0}}
         }
       }
     }
   }
   ```

   ```bash
   firebase database:set /maps/00test1 old_map.json --force --project mipui-dev
   ```

   Maps are handled in the order of their IDs, so this one should be the first.
   Check that nothing comes before it:

   ```bash
   firebase database:get /maps --order-by-key --limit-to-first 1 --shallow --project mipui-dev
   ```

   If `--shallow` can't be combined with these options, look in the console.
6. Set `bookkeeping/offloadLimit` to `1`, and then the mode to `on`. Within a
   minute or so `/maps/00test1` should be gone from the database,
   `maps/00test1.mipui` should be in the Storage bucket, `stats/offloaded` should
   be `1`, and shortly after the mode should be `off` by itself.
7. **The most important check:** open `/app/index.html?mid=00test1`. The map should
   show two walls. In the database it should be back, with `ver` being `2.0` and a
   recent `payload/fullMap/props/m`, and the file should be gone from Storage.
   This is what uses real credentials. If it fails, look at the `restoreMap` logs:
   `401` or `403` means that the service account of the functions can't access the
   database, and an error before the function even starts means that it isn't
   allowed to be called publicly.
8. Test the emergency button: write `old_map.json` to `/maps/00test1` again, set
   `offloadLimit` to `1` and the mode to `on`, and wait for the map to be
   offloaded. Then set the mode to `restoreAll`. The map should be back exactly as
   in the file (still `1.0`), the mode should become `off`, and
   `bookkeeping/failedToRestore` shouldn't exist.
9. Open an ID that doesn't exist. The status should be "Loading failed".
10. In Cloud Scheduler check that the janitor exists and run it once. With the mode
    `off` it should do nothing.
11. Clean up: remove `/maps/00test1` and `/bookkeeping/offloadLimit` from
    `mipui-dev`.

Report the result of each of these to the owner, including anything unexpected.

## Step 3: Deploy the functions to mipui-prod

🛑 Requires approval.

1. Check that `/bookkeeping` doesn't exist in `mipui-prod`. If it does, stop and
   ask.
2. Check the plan and the bucket as in step 2. Also check that the bucket has soft
   delete or object versioning, as another way to recover files, and tell the owner
   if it doesn't.
3. Make sure that the database has backups, and suggest one before continuing.
4. Deploy:

   ```bash
   firebase deploy --only functions --project mipui-prod
   ```

5. Check that nothing is offloaded: `/bookkeeping` should still not exist.

This must be before deploying the site, which calls `restoreMap`.

## Step 4: Merge and deploy the site

🛑 Requires approval.

1. Write down the current release in Hosting in the Firebase console, to be able to
   go back to it.
2. Merge without rewriting history:

   ```bash
   git fetch origin
   ```

   ```bash
   git checkout master && git merge --ff-only origin/v2
   ```

   ```bash
   git push origin master
   ```

   If it can't be fast-forwarded then `master` has changed. Stop and ask.
3. Deploy:

   ```bash
   firebase deploy --only hosting --project mipui-prod
   ```

   This also makes `public/docs/mipui2.md` (the roadmap) and
   `public/docs/style_guide.md` publicly accessible. Mention it to the owner when
   asking for approval.
4. On `www.mipui.net` (other addresses use `mipui-dev`): open an existing map in
   read-only mode, create a new map, edit it in two windows at once, undo, reload,
   and fork it. Check the browser console for errors.

**If anything is wrong at this point**, roll back the release in Hosting. Nothing
was offloaded yet, so nothing else is needed.

## Step 5: Wait

Leave the switch off, ideally for 90 days. Until a map is edited in Mipui 2.0 it has
no `lastModified`, so it's considered old even if it was edited yesterday. Such a map
would be restored when opened, but pages still running Mipui 1.0 can't do that.

An agent shouldn't wait for this. Report that the deployment is complete, and that
the owner should decide when to turn on the switch.

## Step 6: Turn it on

🛑 Requires approval, separately from everything above.

1. Set `offloadLimit` to `100`, and then the mode to `on`. It turns off by itself.
   A `dryRun` first is possible but optional: it downloads every map, so it costs as
   much data as the real thing, and takes as long.
2. Check that `stats/skipped` doesn't exist or is low, and look for errors in the
   logs. Open several of the offloaded maps (their IDs are the file names in
   Storage) on `www.mipui.net`.
3. 🛑 Then remove `offloadLimit` and set the mode to `on` again. Going over all the
   maps takes about 47 days.
4. Check on it after a day, and then weekly: `lastProcessedMid` should advance,
   `stats/skipped` should stay low, and the costs of the project should be
   reasonable.

## Emergency

Each of these is explained in [README.md](README.md#in-case-of-emergency). An agent
may do the first by itself; the others require approval.

1. **Stop:** set `bookkeeping/mode` to `off`.
2. **Undo:** set it to `restoreAll`, and wait until it's `off` by itself.
3. **Go back to Mipui 1.0:** roll back the site in Hosting. **If anything was ever
   offloaded, only after 2 is done**, since Mipui 1.0 shows maps in cold storage as
   empty.

Never remove files from `maps/` in Storage, and don't remove the functions while any
are there. For those maps, these are the only copies.
