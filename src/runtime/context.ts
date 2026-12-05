/**
 * What the IO halves of vocabulary modules see (the repo, the home, the config, the tracker, forge and remote
 * adapters, one subject and its journal), as the runtime uses it. It lives in src/vocab/context.io.ts so that no
 * vocab file imports the runtime; the runtime builds it (src/runtime/repo.ts).
 */
export {
  baseRef,
  closedReason,
  relationOf,
  storyBranch,
  subjectIssue,
  SubjectJournal,
  type RepoContext,
  type SubjectContext,
} from "../vocab/context.io.ts";
