// Shared domain types for the Pomodoro app.

export type Mode = 'work' | 'short' | 'long';
export type Lang = 'fa' | 'en';
export type Theme = 'light' | 'dark' | 'system';
export type Chime = 'classic' | 'bell' | 'digital' | 'marimba' | 'siren' | 'crystal';

export interface Task {
  id: string;
  text: string;
  done: boolean;
  pomos: number;
  folder: string | null;
  /** Optional expected pomodoros for this task (estimate). 0/undefined = not estimated. */
  est?: number;
}

export interface Folder {
  id: string;
  name: string;
  collapsed: boolean;
}

export interface Session {
  ts: number;
  min: number;
  task: string | null;
  text: string | null;
  /** notes captured at the end of a focus block */
  note?: string;
  /** number of distractions logged during the block */
  dist?: number;
}

export interface DayStat {
  pomos: number;
  minutes: number;
}

export interface Distraction {
  ts: number;
  text: string;
}

export interface Settings {
  work: number;
  short: number;
  long: number;
  interval: number;
  autoStart: boolean;
  volume: number;
  chime: Chime;
  bgChange: boolean;
  theme: Theme;
  dailyGoal: number;
  statsMode: 'simple' | 'adv';
  lang: Lang;
  focusFullscreen: boolean;
  focusAskNote: boolean;
}

export interface TimerState {
  mode: Mode;
  running: boolean;
  endAt: number | null;
  remaining: number;
  span: number;
  cycle: number;
  sid: string | null;
}

export interface Profile {
  name: string;
  asked: boolean;
}

export interface State {
  settings: Settings;
  timer: TimerState;
  view: Mode;
  drawer: boolean;
  tasks: Task[];
  folders: Folder[];
  activeTask: string | null;
  history: Record<string, DayStat>;
  sessions: Session[];
  credited: string | null;
  tomb: string[];
  profile: Profile;
  /** distraction entries for the currently-running focus block */
  distractions: Distraction[];
  savedAt?: number;
}

export interface Cloud {
  uid: string;
  data: (State & { savedAt?: number }) | null;
  fresh: boolean;
  save: (state: State) => void;
  now: () => number;
  clock: () => { off: number; rtt: number };
  resync?: () => Promise<{ off: number; rtt: number }>;
  onRemote?: (cb: (remote: State) => void) => void;
}
