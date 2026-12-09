export interface PassClaims {
  appId: string;
  room: string;
  /** The visitor's queue number. */
  number: number;
  /** The queue ticket's id: record it to allow one checkout per number. */
  ticketId: string;
  /** The signed user ID, in rooms with one place per signed-in customer. */
  userId?: string;
  /** Unix seconds. */
  issuedAt: number;
  /** Unix seconds. */
  expiresAt: number;
}

export interface VerifyOptions {
  /** The app secret; an array during a secret rotation. */
  secret: string | string[];
  room?: string;
  appId?: string;
  /** Milliseconds, default Date.now(). */
  now?: number;
}

export interface GuardOptions extends VerifyOptions {
  appKey: string;
  room: string;
  /** Default https://ws.hibira.io */
  host?: string;
  lang?: 'en' | 'zh-TW' | 'zh-CN' | 'ja' | 'ko' | 'th' | 'vi' | 'it' | 'fr';
  /** Default hibira_wr_<room> */
  cookieName?: string;
  /**
   * Let visitors without a pass through when the waiting page does not
   * answer (timeout, network error or 5xx), instead of sending them to a
   * page that will not load. Off by default.
   */
  failOpen?: boolean | FailOpenOptions;
}

export interface FailOpenOptions {
  /** How long to wait for the waiting page. Default 1500. */
  timeoutMs?: number;
  /** How long a probe result is reused. Default 15. */
  cacheSeconds?: number;
  /** Called for each visitor let through because the waiting page did not answer. */
  onFailOpen?: (info: { room: string; url: string }) => void;
  /** For tests. */
  fetchImpl?: typeof fetch;
}

export type Decision =
  | { action: 'allow'; claims: PassClaims }
  | { action: 'allow'; claims: null; failOpen: true }
  | { action: 'redirect'; location: string; setCookie?: string; claims?: PassClaims }
  | { action: 'deny' };

export function verifyPass(pass: string | null | undefined, options: VerifyOptions): Promise<PassClaims | null>;
export function waitingRoomUrl(options: { appKey: string; room: string; returnUrl?: string; host?: string; lang?: string; user?: string; code?: string }): string;
/** Whether the room's waiting page answers; used by failOpen. */
export function queueReachable(options: { appKey: string; room: string; host?: string; timeoutMs?: number; cacheSeconds?: number; fetchImpl?: typeof fetch; now?: number }): Promise<boolean>;
export function decide(request: { url: string; method?: string; cookie?: string | null }, options: GuardOptions): Promise<Decision>;
/** null: let the request through. Otherwise return the Response. */
export function protect(request: Request, options: GuardOptions): Promise<Response | null>;
export function expressWaitingRoom(options: GuardOptions): (req: any, res: any, next: (err?: unknown) => void) => void;
/** Fastify onRequest hook; request.hibiraPass holds the pass. */
export function fastifyWaitingRoom(options: GuardOptions): (request: any, reply: any) => Promise<unknown>;
/** Koa middleware; ctx.state.hibiraPass holds the pass. */
export function koaWaitingRoom(options: GuardOptions): (ctx: any, next: () => Promise<unknown>) => Promise<unknown>;

/** Signs a user token for rooms with one place per signed-in customer. */
export function signUser(options: { secret: string; room: string; userId: string; ttlSeconds?: number; now?: number }): Promise<string>;

/** Signs a one-time invite (an access code for one guest): 'skip' goes straight in, 'join' opens an invite-only line. ttlSeconds is at most 30 days (default 7). */
export function signInvite(options: { secret: string; room: string; inviteId: string; kind?: 'skip' | 'join'; ttlSeconds?: number; now?: number }): Promise<string>;
