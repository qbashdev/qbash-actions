# qbash GitHub Actions

Run a [qbash Task](https://qbash.com/docs/tasks/distribution) from a GitHub workflow. A Task is a small Python program with AI prompts inside that runs on qbash, using the accounts you connected there.

A workflow can start a Task, wait for its result and use it in a later step, or start one that keeps working in qbash after the workflow ends.

```yaml
- uses: qbashdev/qbash-actions/run-task@v1
  id: review
  with:
    trigger-url: ${{ vars.QBASH_TRIGGER_URL }}
    api-token: ${{ secrets.QBASH_API_TOKEN }}
    inputs: '{"environment": "production"}'
```

## Set up

1. Open the Task in qbash and go to **Settings**, then **Triggers**. Add one of these:

   | Trigger | The workflow step | Use it when |
   | --- | --- | --- |
   | **API** | Waits for the Task, then passes or fails with it | A later step needs the result, or a failed Task should fail the job. The Task's time limit must be 15 minutes or less. |
   | **Webhook** | Ends once qbash accepts the request | The Task delivers its own result, for example to Slack, or runs for longer. |

2. Create a Secret for the trigger. An API trigger takes it under **API tokens**. On a Webhook trigger, choose **Webhook Secret (HMAC)**. Copy its value.
3. In the GitHub repository, open **Settings**, then **Secrets and variables**, then **Actions**. Save the Secret's value as a secret, and the trigger's URL as a variable.

## Examples

### Check a pull request and comment with the result

```yaml
name: Review
on: pull_request

permissions:
  pull-requests: write

jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: qbashdev/qbash-actions/run-task@v1
        id: review
        with:
          trigger-url: ${{ vars.QBASH_REVIEW_URL }}
          api-token: ${{ secrets.QBASH_API_TOKEN }}

      - env:
          GH_TOKEN: ${{ github.token }}
          RESULT: ${{ steps.review.outputs.result }}
        run: gh pr comment "${{ github.event.number }}" --repo "$GITHUB_REPOSITORY" --body "$RESULT"
```

The Task reads the pull request number from `qbash.inputs.get("pr_number")`, and text it passes to `qbash.output(...)` becomes the comment. Pass a result to a script through `env`, as here. Written straight into `run`, its text would be executed as part of the script.

GitHub withholds secrets from pull requests opened from a fork, so this step fails on those.

### Start a Task when a release is published

```yaml
name: Announce
on:
  release:
    types: [published]

jobs:
  announce:
    runs-on: ubuntu-latest
    steps:
      - uses: qbashdev/qbash-actions/run-task@v1
        with:
          trigger-url: ${{ vars.QBASH_ANNOUNCE_URL }}
          webhook-secret: ${{ secrets.QBASH_WEBHOOK_SECRET }}
          inputs: |
            {
              "channel": "#releases",
              "notes": ${{ toJSON(github.event.release.body) }}
            }
```

`toJSON()` adds the quotes and escapes the text, so notes with quotes or line breaks stay valid JSON.

## Inputs

| Input | Default | |
| --- | --- | --- |
| `trigger-url` | required | The URL of the Task's API or Webhook trigger. Only qbash addresses are accepted, so a wrong URL can't send your token elsewhere. |
| `api-token` | | For an API trigger, the value of a Secret selected under **API tokens**. |
| `webhook-secret` | | For a Webhook trigger, the value of the Secret that signs requests. |
| `inputs` | `{}` | The Task's inputs, as a JSON object. |
| `github-context` | `true` | Also send [details of the workflow run](#github-context). |
| `timeout-minutes` | `15` | How long to wait. When it passes, the step fails and the Task keeps running in qbash. |
| `show-output` | `false` | Print the Task's `qbash.log(...)` lines in the workflow log and its result in the job summary. In a public repository, anyone can read both. |

## Outputs

| Output | |
| --- | --- |
| `status` | `success` or `error` from an API trigger, `accepted` from a Webhook trigger. |
| `result` | The value passed to `qbash.output(...)`. Text is returned as it is, anything else as JSON for `fromJSON()`. API triggers only. |
| `error` | Why the step failed. |
| `run-id` | The id of the run in qbash. |

To carry on after a failed Task, add `continue-on-error: true` to the step and read `status`.

## GitHub context

These are sent next to your own inputs, and a value in `inputs` replaces one with the same name. A Task that doesn't read them ignores them. Most names match qbash's GitHub trigger, so one Task can work with both.

| Sent | Names |
| --- | --- |
| Always | `event_type`, `repository`, `repository_url`, `sender`, `actor`, `ref`, `sha`, `workflow`, `run_id`, `run_url` |
| When the event has one | `action` |
| On a branch | `branch` |
| On a tag or release | `tag_name` |
| On a pull request | `pr_number`, `pr_url`, `head_branch`, `base_branch`, and `sha` is the head commit |

If your Task has an input with one of these names and a default you want to keep, set `github-context: false`.

Titles, descriptions and commit messages aren't sent, because whoever opens the pull request writes them and a Task may put its inputs in a prompt. Pass one yourself with `toJSON()` if the Task is written to handle it.

## When a run doesn't start

The action tries again for about a minute when qbash is at its concurrency or rate limit, or can't be reached. After any other failure it stops, because the Task may already be running and a second request would run it twice. Cancelling the workflow doesn't cancel the Task.

qbash turns a Webhook trigger off after two requests in a row with the wrong secret. If you see `Entrypoint is disabled`, correct the secret in GitHub, then turn the trigger back on in the Task.

## GitHub trigger or this action

qbash also has a **GitHub** trigger that starts a Task from repository events with no workflow file. Use it when the event alone is enough. Use this action when the Task should run at a certain point in a workflow, such as after the tests pass, or when the workflow needs the result.

## Help

Reach the team at [qbash.com/contact](https://qbash.com/contact). To work on this repository, see [RELEASING.md](RELEASING.md).
