/**
 * Linking a Focus project to this Mac: the developer asks from Focus, the Mac shows a "choose a folder" window,
 * finds the folder's GitHub repository and accepts it. Only the repository's name goes back, never the path.
 */

/** A request written in Studio by Focus, for this Mac. */
export interface LinkRequest {
  id: string;
  /** The Focus project's name, shown in the window. */
  project: string;
  createdAt: string;
}

export type LinkAnswer =
  | { status: "asking" }
  | { status: "linked"; repo: string; baseBranch: string }
  | { status: "cancelled" | "failed"; message: string };

export interface MacLinks {
  /** Requests for this Mac still waiting for an answer, oldest first. */
  pendingLinks(): Promise<LinkRequest[]>;
  answerLink(id: string, answer: LinkAnswer): Promise<void>;
  /** The app's screens, for Studio's workshop: it only offers screens that exist. */
  publishScreens(repo: string, screens: AppScreen[]): Promise<void>;
}

/** A screen as named in the app's code; `root`: the one opened at launch. */
export interface AppScreen {
  name: string;
  root?: boolean;
}

export interface ScreenReader {
  /** The screens declared in the repository holding this folder, the one opened at launch first. */
  screens(folder: string): Promise<AppScreen[]>;
}

export interface FolderPicker {
  /** The chosen folder's path, or null when the window is closed. */
  choose(prompt: string): Promise<string | null>;
}

export type RepoInspection =
  | { kind: "github"; repo: string; baseBranch: string }
  | { kind: "not-git" }
  | { kind: "no-remote" }
  | { kind: "other-host"; host: string };

export interface RepoInspector {
  /** Reads the folder's git repository (a subfolder of the repository is fine). */
  inspect(folder: string): Promise<RepoInspection>;
}

export interface CodeHostAccess {
  /** Whether this Mac's GitHub account can read the repository; null when the Mac is not signed in to GitHub. */
  canAccess(repo: string): Promise<boolean | null>;
}

/** The repositories this Mac agrees to clone: only a folder chosen on the Mac adds one. */
export interface AcceptedRepos {
  has(repo: string): boolean;
  add(repo: string, baseBranch: string): Promise<void>;
}
