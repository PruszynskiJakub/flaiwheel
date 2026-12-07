/**
 * What the IO halves of vocabulary modules see (the home, the state, the config, the tracker, forge and remote
 * adapters, one issue and its journal), as the runtime uses it. It lives in src/vocab/context.io.ts so that no
 * vocab file imports the runtime; the runtime builds it (src/runtime/repo.ts).
 */
export { baseRef, issueNumberOf, storyBranch, IssueJournal, type RepoContext, type IssueContext } from "../vocab/context.io.ts";
