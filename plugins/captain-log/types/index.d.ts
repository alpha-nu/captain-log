/**
 * The plugin's contract: the shapes of the files in each project's decisions
 * folder, `<main>/<project>/`, and the state the pane and the status line
 * read. `<main>` is the folder the plugin's `decisions_folder` setting names,
 * `~/.claude/captain-log` by default; `<project>` is the last part of the
 * raising session's project root as it was at the session's start. A contract
 * is one file with no imports, so the shapes live here too.
 *
 * A decision is `<id>.json` in the folder of the project that raised it, the
 * owner's answer to it is `<id>.answer.json` beside it, and the claim of the
 * session that closed it first is `<id>.closed.json`. A read of a folder takes
 * only names of the form `<id>.json` whose id is a `DecisionId`, so an answer
 * file, a claim, a switch file or a temporary file is never listed as a
 * decision. A file that doesn't parse is skipped until the next read, and one
 * of a shape the reader doesn't know is skipped (`Shape`). The owner's clear
 * deletes closed decisions: every answer file and claim before any decision
 * file.
 */

/**
 * The shape of every file here, recorded in each as `shape`. A surface reads
 * the shape it writes and the one before it, and skips a file of any other on
 * its own. A decision, answer or switch file with no `shape` was written
 * before shapes were recorded, in this same shape, and reads as this one. A
 * claim (`ClosedFile`) came after them and always records its shape: one with
 * none isn't the product's.
 */
export type Shape = 1

/** Letters, digits and dashes only, so the file name `<id>.json` parses one way. */
export type DecisionId = string

/**
 * What the decision's own file says. A decision is answered when its answer
 * file exists; the raising session's delivery writes `sentAt`, and
 * `delivered` over `open`, before the answer's turn starts, so a later read
 * never submits it again. A session of the lane writes `closed` once its claim
 * is made (`ClosedFile`), before the answer is recorded. A closed decision
 * leaves the list for the history.
 */
export type DecisionStatus = 'open' | 'delivered' | 'closed'

export type DecisionOption = {
  /** The words on the button, and the answer a press sends, word for word. */
  label: string
  /** What choosing it changes, shown under its button. */
  changes: string
}

/** `<id>.json`, written by the raise, the raising session's delivery and the close. */
export type DecisionFile = {
  shape: Shape
  id: DecisionId
  /** The project's root folder, as an absolute path. */
  project: string
  /** The asking lane's role, such as `backend`. */
  lane: string
  /** The id of the session that raised it. */
  sessionId: string
  /** When it was raised, as an ISO 8601 time. */
  raisedAt: string
  question: string
  /** In the order the lane gave them. */
  options: DecisionOption[]
  /** The recommended option's `label`, one of `options`; absent when the asking session has no preference. */
  recommended?: string
  status: DecisionStatus
  /** When its lane closed it, as an ISO 8601 time; set when its lane closes it. */
  closedAt?: string
  /**
   * When the raising session's delivery sent it the owner's answer, as an ISO
   * 8601 time: set once, whatever the status, so the answer is sent once.
   */
  sentAt?: string
}

/** What a project's list shows: its own folder, or every project's. */
export type Scope = 'project' | 'all'

/**
 * `.scope.json` in a project's folder, the switch both surfaces share for that
 * project. Missing, the project is on "This project". Written whole and
 * renamed into place, so a read never sees half of it.
 */
export type ScopeFile = { shape: Shape; scope: Scope }

/** `<id>.answer.json`. Written once, by a press, and linked into place whole. */
export type AnswerFile = {
  shape: Shape
  /** The owner's words: a pressed option's `label`, or what they typed. */
  answer: string
  /** When it was pressed, as an ISO 8601 time. */
  answeredAt: string
}

/**
 * `<id>.closed.json`, the claim on closing `<id>`: written once, by a close,
 * and linked into place whole, so of two sessions closing one decision at once
 * only the first makes it, and that session records the answer. Its name holds
 * a dot where `<id>.json` allows none, so no read takes it for a decision.
 */
export type ClosedFile = {
  shape: Shape
  /** The id of the session that closed it first. */
  sessionId: string
}

/**
 * One decision as a read found it, with its answer once there is one, and the
 * project folder it was read from, where its answer and any change go.
 */
export type DecisionEntry = DecisionFile & { answer: AnswerFile | null; folder: string }

declare module 'claude-code' {
  interface PluginState {
    'captain-log': {
      /**
       * Every decision that isn't closed, from every project's folder, oldest
       * first, as the last read found it: every 30 seconds, and after each
       * raise, close and press. Delivery writes it; the
       * pane and the status line read it, filtered to this project's folder
       * while its switch is on "This project".
       */
      list: Shaped<DecisionEntry[]>
      /**
       * Every unclosed id read, every project's, when the owner closed the pane
       * with its ✕; null while it's shown. A read reopens the pane only for a
       * waiting decision in the switch's scope not among them; Show and
       * /captain-log open it at any time.
       */
      seenAtHide: string[] | null
      /**
       * The ids of decisions whose press in this session lost the race to link
       * the answer file, so the entry reads as answered elsewhere.
       */
      lost: string[]
      /**
       * This session's project root as it was at the session's start; null
       * until then. A decision is saved in the folder named after it and
       * records it as `project`, so a later move of the session's root moves
       * none of its decisions.
       */
      projectRoot: string | null
    }
  }
}
