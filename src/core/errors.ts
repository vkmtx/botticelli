import type { Capability, SourceId } from './types.js';

/** The source exists but cannot do this (for example visual search while logged out). */
export class CapabilityError extends Error {
  constructor(
    readonly source: SourceId,
    readonly capability: Capability,
    reason?: string
  ) {
    super(`${source} cannot ${capability}${reason ? `: ${reason}` : ''}`);
    this.name = 'CapabilityError';
  }
}

/** A source answered with an error for a specific request (HTTP or resource-level). */
export class SourceError extends Error {
  constructor(
    readonly source: SourceId,
    message: string,
    /** HTTP-like status when the source gave one. Absent for network failures. */
    readonly status?: number
  ) {
    super(message);
    this.name = 'SourceError';
  }
}

/** The source could not be reached at all (DNS, TCP, TLS, timeout). No endpoint swap fixes this. */
export class NetworkError extends Error {
  constructor(
    readonly host: string,
    message: string
  ) {
    super(message);
    this.name = 'NetworkError';
  }
}

/**
 * A path, URL or input was refused for safety reasons (outside the library, unknown CDN host…).
 * `final` says the input is a page of the Source that is not what was asked for (a board URL passed
 * to `get`): callers must surface the reason, not reinterpret the input (for example as an image URL).
 */
export class RefusedError extends Error {
  readonly final: boolean;
  constructor(message: string, options: { final?: boolean } = {}) {
    super(message);
    this.name = 'RefusedError';
    this.final = options.final ?? false;
  }
}
