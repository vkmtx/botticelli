# 0007. A saved image stands for its Ref

Status: accepted (2026-12-28)

## Context
A Ref in the Library outlives its Source: a pin is taken down, or the network is off. `look`, `palette` and a save to another Board still asked the CDN for an image that was already on disk, and failed with it. ADR 0003 says the pipeline works on thumbnails, never on originals. A Library can also come with a cloned project, so what it holds is not proof of what a Source published.

## Decision
- `look` uses the cached thumbnail, then the Source, then the saved image scaled down. The original is slow to decode in pure JS (about a second at 2000x3000), so it only stands in for a download that failed. A save to another Board copies the saved image.
- Lists and `palette` still fetch the thumbnail first. When that fails, `palette` answers with the palette in the Sidecar.
- The saved image is used only when it is a regular image file inside the Library, as long as its Sidecar says, and the Sidecar names the same Source, key and image URL as the Ref.
- The decode limits of ADR 0003 stay: images over 4096 px or over the decoder's memory limit, WebP and GIF are not decoded, and `look` then fails with the Source's error.
- An image from the Library never enters the disk cache. Every project shares that cache.

## Consequences
- This is the one exception to "never on originals" in ADR 0003. The rest of it stands.
- With the Source out of reach, `look` decodes originals one at a time, and the server answers nothing else meanwhile. Many large saved Refs in one offline `look` take a while.
- A project that ships a changed image with a matching Sidecar shows that image when the Source cannot be reached, as it does when you open the file.
