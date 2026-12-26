# Running Command Center beside another build

Command Center and another build can run on the same Mac mini at the same time. This page says how they stay out of
each other's way, how to pause Command Center, and how to test the two together.

## The rules

| Thing | Command Center | The other build |
| --- | --- | --- |
| Port | 3100 (its tests use 3190 to 3199) | 3000 |
| Who can reach it | Only this Mac. The tunnel, the touch screen and the desktop window all run here | Its own choice |
| Big jobs (installing, building, long tests) | One at a time, using the shared lock below | Same |
| Speed | Updates run slowly in the background. The app itself runs at normal speed | Its own choice |

- **If port 3100 is taken,** Command Center writes in its log which program has it, waits 60 seconds and looks again. It
  never stops the other program. The log is `app.log` in the Command Center settings folder.
- **It never stops, restarts or signals a program it did not start,** and never looks for programs by name or port to
  stop them.
- **It installs nothing outside its own folders.** No shared packages, no Node version, no Git settings.
- **Claude use is shared.** Both builds use the same Claude plan. The meters in Settings show Command Center's part and
  the whole plan's part, and you can set a weekly cap.

## The shared lock

Before a big job, a build makes this folder. If the folder is already there, another big job is running.

```
/Users/Shared/heavy-work.lock
```

Inside is one file named `owner` with three lines:

```
name=Command Center updater
pid=12345
started=2027-01-05T08:00:00.000Z
```

- Make the folder with a plain `mkdir`. If that fails, somebody has the lock.
- Remove the folder when the job ends, also when it fails.
- If the process in the file is gone, the lock is left over and may be removed. If it is running, leave the lock alone.

**The other build has to follow the same rule.** Until it does, Command Center waits for it but it does not wait for
Command Center.

When Command Center has an update to install and the lock is taken, it looks every 5 minutes for up to 2 hours. Settings,
Updates shows "Waiting for the other build". After 2 hours it leaves the update for the next night and says so there.

A lock folder with no `owner` file is never removed, because Command Center cannot tell whose it is. If Settings says it
is waiting for "another program (it left no name)" and nothing is running, delete the folder yourself.

## Pause Command Center

Pausing stops the app, its updater and its tunnel. Nothing is uninstalled and no data changes. It stays paused after a
restart of the Mac.

- **From the app:** Settings, This Mac, Pause Command Center.
- **From Terminal:** `sh ~/command-center/scripts/service.sh pause`

To start it again, in Terminal:

```
sh ~/command-center/scripts/service.sh start
```

If an update is being installed, pausing says so and changes nothing. Try again a few minutes later.

## Moving from port 3000 to 3100

Do this once on the Mac mini. It takes a few minutes.

1. See what will change, without changing anything: `cd ~/command-center`, then the install command from
   docs/install-mac.md ("Updating by hand") with `--dry-run` at the end.
2. Run the same command without `--dry-run`.
3. Read "What changed" at the end. It lists the app, the updater's check address, the tunnel's local address and the
   touch screen's address. Each file it changed is kept beside the new one.
4. Close the touch screen window (Cmd-Q) and open it again.
5. If Google sign-in uses a `localhost:3000` address, add the same address with 3100 in Google's console
   (docs/guides/google_connect.md, step 4).

If another program has port 3100, the installer names it and stops before changing anything.

## The 24-hour test with both running

Do this once, after the move to 3100.

1. **Note the start.** Write down the time, and how long the other build's test run takes with Command Center paused.
2. **Start both.** Start Command Center and the other build. Leave them for 24 hours.
3. **Force an update.** When a new Command Center build has landed and the other build is in the middle of its test run,
   press Check for updates now in Settings. If the other build uses the shared lock, Settings says "Waiting for the other
   build", and the update installs when the tests end.
4. **Check the speed.** A few times during the day, and during the update, run this in Terminal. The number is seconds:

   ```
   curl -s -o /dev/null -w "%{time_total}\n" http://127.0.0.1:3100/api/health
   ```

5. **Look at the end:** Settings, This Mac; the Problems screen; `app.log` and `updater.log`; and the other build's own log.

It passes when all of these are true:

- No failed or restarted job on either side
- No message about a port in either log
- Every number in step 4 was under 2 seconds
- The other build's test run took less than 10% longer than the time in step 1

If one fails, pause Command Center and note what you saw and when.
