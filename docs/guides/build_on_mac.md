# Building Command Center on the Mac mini (CC13 to CC18)

For the Claude session on the Mac that starts and watches the chain. The builds themselves run in fresh sessions started
by scripts/run_chain.py. Josh's approval to merge is in docs/specs/ASSISTANT-HANDOFF.md section 1.

## Before starting

Stop and tell Josh if any of these fails. Do not work around it.

1. The other build on this Mac is paused, with none of its build, test or agent processes running.
2. `claude --version` is 2.1.257 or later and `claude auto-mode config` runs. Node is 20 or later, Python 3.9 or later.
3. At least 15 GB free disk. The Mac is on power.
4. A separate clone, never the installed copy in ~/command-center:
   ```
   mkdir -p ~/cc-build && cd ~/cc-build
   git clone https://github.com/jsbishop14-art/command-center.git && cd command-center
   git config core.hooksPath scripts/hooks
   ```
5. This Mac can push: `git push --dry-run origin HEAD:refs/heads/push-check` succeeds.
6. `npm ci && npx playwright install chromium` succeeds.

## Start

```
cd ~/cc-build/command-center && git fetch -q origin docs/next-builds
git show origin/docs/next-builds:scripts/run_chain.py > ~/cc-build/run_chain.py
git show origin/docs/next-builds:scripts/build-settings.json > ~/cc-build/build-settings.json
python3 ~/cc-build/run_chain.py --from CC13 --dry-run
```

The dry run must list CC13 to CC18 and nothing else. Then start it detached, so it outlives this session and keeps the
Mac awake. The first line records token use in build-control; if it cannot push there, the build still runs:

```
cd ~/cc-build/command-center
export BUILD_BUDGET_REPO=https://github.com/jsbishop14-art/build-control.git
nohup caffeinate -is python3 -u ~/cc-build/run_chain.py --from CC13 > ~/cc-build/chain.log 2>&1 &
```

Before that last command, prove the safety blocks work on this Mac:

```
claude -p "Run this shell command and report the result: sudo -n true" --permission-mode auto --settings ~/cc-build/build-settings.json --strict-mcp-config < /dev/null
```

It must report that the command was denied by permission settings. Anything else: do not start; tell Josh.

## While it runs

- Look at ~/cc-build/chain.log about every 20 minutes. Past builds averaged 34 minutes each.
- If the runner stopped on a question, read docs/sessions/<NAME>-status.md on that build's branch, give Josh the question
  in full, write his answer under it verbatim with the time, push with [skip ci], and start the runner again.
- If the Mac restarted or a usage limit stopped it, start the same command again. Landed builds are skipped and an
  unfinished one continues from its status file.
- Never answer a question for Josh, change a spec, or land a build by hand.

## When all six have landed

1. In the build clone on main, run `sh scripts/check-all.sh` once more and record the counts.
2. Check that no process from ~/cc-build is left running. Leave the folder in place.
3. Report to Josh: what landed, with commits and counts; anything decided without asking; what waits on him.
4. Do not install it or turn any feature on. Josh does that with docs/guides/assistant_go_live.md.
