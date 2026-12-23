# Working on the qbash actions

## Layout

| Path | What it is |
| --- | --- |
| `run-task/action.yml` | The inputs and outputs people use. Changing a name here breaks their workflows. |
| `run-task/main.js` | Reads the inputs, runs the Task, writes the outputs |
| `run-task/lib/trigger.js` | Calls the trigger URL and reads the reply |
| `run-task/lib/context.js` | Builds the GitHub context |
| `run-task/lib/runner.js` | GitHub's workflow commands and output files |

GitHub runs these files as they are. There are no dependencies and nothing to build, so the code people run is the code in the repository.

## Test

```
npm test
```

This needs Node 24. CI also runs the action itself on a GitHub runner against `test/fake-trigger.js`.

## Release

People use `@v1`, a tag that moves to the newest 1.x release.

1. Raise `version` in `package.json` and merge to `main`.
2. When the Test workflow has passed on `main`, tag it:

   ```
   git tag v1.0.0
   git tag -f v1
   git push origin v1.0.0
   git push -f origin v1
   ```

A change that breaks existing workflows needs a new major version and a `v2` tag.

## What it relies on in qbash

The action calls `POST /run_qbash/entrypoints/:id`. These would break it if they changed:

- API triggers: the bearer token, the `X-QBash-Stream` header, and the `started`, `log`, `result` and `error` events
- Webhook triggers: the `X-Webhook-Timestamp` and `X-Webhook-Signature` headers, and the `202` reply with `entrypoint_run_id`
- `429` meaning that no run was started
- Trigger URLs on `qbash.com` or `aisle.sh`. A new domain has to be added to `QBASH_HOST` in `trigger.js` and released first.
