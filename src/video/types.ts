// The port the `frames` tool uses to get stills out of a local video file. The real adapter is
// ffmpeg (ffmpeg.ts, ADR 0005); tests inject a fake. It only ever sees a local path, never a URL.

/** `file` is an absolute path. */
export interface FrameExtractor {
  /** Length of the video file in seconds. */
  duration(file: string): Promise<number>;
  /**
   * One JPEG per entry of `times` (seconds), `width` pixels wide with the aspect kept, in order.
   * A time with no picture gets the one of the nearest earlier time, else of the nearest later one.
   */
  extract(file: string, times: number[], width: number): Promise<Uint8Array[]>;
}
