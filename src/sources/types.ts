import type {
  Capabilities,
  Capability,
  CollectionPage,
  FetchedImage,
  FetchedVideo,
  HealthReport,
  ImageSize,
  Page,
  PageOptions,
  ReadOptions,
  Ref,
  SourceId,
  VisualSearchOptions,
} from '../core/types.js';

/** Options of `Source.login`. */
export interface LoginOptions {
  /** The caller's cancel (the MCP call's abort signal: a client cancel, its timeout or a closed transport). Already aborted: no window opens. */
  signal?: AbortSignal;
}

/**
 * A place refs come from (Pinterest, Are.na…). Adapters implement only what the source
 * supports and report it through `capabilities()`; optional methods are absent when the
 * adapter has no implementation at all, and throw CapabilityError when the implementation
 * exists but is unavailable right now (for example it needs a login).
 */
export interface Source {
  readonly id: SourceId;
  capabilities(): Capabilities;

  /**
   * Why a Capability is off right now and what turns it on (for example a login), for the error an
   * agent reads. Undefined when it is on, or when there is nothing to add. Never a secret.
   */
  whyNot?(capability: Capability): string | undefined;

  /**
   * Whether this URL is on one of this Source's own hosts (its pages, its short links, its CDN), so the
   * server sends it here. No network. False for a bare id. Absent: URLs of this Source are only
   * understood when it is the first Source with the Capability.
   */
  owns?(input: string): boolean;

  /**
   * Settle whatever `capabilities()` depends on (for example read a login file) before the server
   * trusts them, for instance to key a cache. Throws when the Source cannot work as configured.
   */
  prepare?(): Promise<void>;

  /** Check every Capability with one small real request each. Absent when the Source has no check. */
  health?(opts?: ReadOptions): Promise<HealthReport>;

  /** A message every tool result should carry now (an expired login). Never a secret. */
  notice?(): string | undefined;

  /** Forget this Source's login and delete the file botticelli keeps for it. Returns what happened, for the user. */
  logout?(): Promise<string>;

  /**
   * Open a window where the user logs in to this Source, then save the session. Blocks until done.
   * Returns what happened, never a secret. `signal` cancels it: the window closes and nothing is saved.
   */
  login?(opts?: LoginOptions): Promise<string>;

  search(query: string, opts?: PageOptions): Promise<Page>;

  /** "More like this". `ref` is a page URL, short link or the source's own id. */
  related?(ref: string, opts?: PageOptions): Promise<Page>;

  /** Refs inside a collection (Pinterest board, Are.na channel) given its URL or slug. */
  collection?(url: string, opts?: PageOptions): Promise<CollectionPage>;

  /**
   * Full details of one ref from its page URL or id. Throw `RefusedError` with `{ final: true }` for
   * one of this Source's own pages that is not a ref, so the server reports it instead of trying the
   * input as an image URL.
   */
  get?(ref: string, opts?: ReadOptions): Promise<Ref>;

  /**
   * Refs that look like this one, or like a region of it (`opts.crop`). `ref` is a page URL, short
   * link or the source's own id. Throws `CapabilityError` when the Source is not logged in.
   */
  visualSearch?(ref: string, opts?: VisualSearchOptions): Promise<Page>;

  /**
   * Download an image of a ref at a given size. Only this source's CDN hosts are allowed;
   * anything else throws RefusedError. Falls back to the nearest available rendition.
   */
  fetchImage(url: string, size: ImageSize, opts?: ReadOptions): Promise<FetchedImage>;

  /**
   * Download a ref's single-file video (`ref.video.url`: MP4 or fragmented MP4, never HLS). Only this
   * source's CDN hosts are allowed and the size is capped; anything else throws RefusedError. Absent
   * when the source has no video to download. The network stays here: the server hands the bytes to
   * a local tool and never gives that tool a URL.
   */
  fetchVideo?(url: string, opts?: ReadOptions): Promise<FetchedVideo>;
}
