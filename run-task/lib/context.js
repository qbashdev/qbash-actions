import { readFileSync } from 'node:fs';

/**
 * Details of the workflow run, sent next to the Task's own inputs.
 *
 * Names follow qbash's GitHub trigger, so one Task can be started by either.
 * Titles, bodies and commit messages are left out: anyone who can open a pull
 * request writes those, and a Task may put its inputs in a prompt.
 */
export function githubContext(env = process.env) {
  const event = readEvent(env.GITHUB_EVENT_PATH);
  const pr = event.pull_request;
  const ref = env.GITHUB_REF;
  const repositoryUrl = `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}`;

  const context = {
    event_type: env.GITHUB_EVENT_NAME,
    action: event.action,
    repository: env.GITHUB_REPOSITORY,
    repository_url: repositoryUrl,
    sender: event.sender?.login ?? env.GITHUB_ACTOR,
    actor: env.GITHUB_ACTOR,
    ref,
    branch: afterPrefix(ref, 'refs/heads/'),
    tag_name: event.release?.tag_name ?? afterPrefix(ref, 'refs/tags/'),
    // On a pull request GITHUB_SHA is a temporary merge commit.
    sha: pr?.head?.sha ?? env.GITHUB_SHA,
    pr_number: pr?.number,
    pr_url: pr?.html_url,
    head_branch: pr?.head?.ref,
    base_branch: pr?.base?.ref,
    workflow: env.GITHUB_WORKFLOW,
    run_id: env.GITHUB_RUN_ID,
    run_url: `${repositoryUrl}/actions/runs/${env.GITHUB_RUN_ID}`,
  };

  return Object.fromEntries(Object.entries(context).filter(([, value]) => value !== undefined && value !== ''));
}

function readEvent(path) {
  if (!path) return {};
  try {
    return JSON.parse(readFileSync(path, 'utf8')) ?? {};
  } catch {
    return {};
  }
}

function afterPrefix(ref, prefix) {
  return ref?.startsWith(prefix) ? ref.slice(prefix.length) : undefined;
}
