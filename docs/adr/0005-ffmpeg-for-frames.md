# 0005. ffmpeg, as an optional external binary, shows the frames of a video

Status: accepted (2026-12-04)

## Context
`frames` shows the motion of a video Ref (rhythm, transitions, text entrances) as a Sheet of stills. That needs a video decoder. Pinterest serves H.264 (High profile) in MP4 and fragmented MP4. ADR 0003 rules out native npm modules, and the server must keep working on machines that have nothing but Node.

## Decision
- The decoder is `ffmpeg`, an external binary found on `PATH` or at `BOTTICELLI_FFMPEG`. It is optional, like Chrome for the Hunter: only `frames` needs it, and without it `frames` says so, how to install it and how to point to it. Every other tool is unaffected.
- No npm package wraps or bundles ffmpeg.
- The network stays with the Source. The server downloads the video through `Source.fetchVideo` (CDN hosts only, size cap, never an HLS playlist), writes it to a fresh temp folder, and always removes that folder. ffmpeg reads only that local file: it is started with an argument array and no shell, with `-protocol_whitelist file`, no stdin and a per-run timeout.
- The server reaches ffmpeg through a port (`FrameExtractor`), so the tool is tested with a fake and only the adapter test needs the binary.

## Alternatives considered
- Chrome through `playwright-core`, drawing the `<video>` on a canvas. It is slower and brings a whole browser to take a few stills, and Chromium builds without proprietary codecs cannot play H.264.
- WebAssembly decoders. The High profile and the file size make them heavy, and they would grow the install for a tool most sessions never call.

## Consequences
- `frames` works only where ffmpeg is installed. The error names `brew install ffmpeg`, the download page and `BOTTICELLI_FFMPEG`.
- Video bytes land in the OS temp folder for the length of one call.
- CI machines without ffmpeg skip the adapter test. The tool's own tests never need it.
