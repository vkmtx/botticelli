# 0007. A saved image stands for its Ref

Status: accepted (2026-12-28)

## Context
A Ref in the Library outlives its Source: a pin is taken down, or the network is off. `look`, `palette` and a save to another Board still asked the CDN for an image that was already on disk, and failed with it. ADR 0003 says the pipeline works on thumbnails, never on originals. A Library can also come with a cloned project, so what it holds is not proof of what a Source published.

## Decision
- `look` uses the cached thumbnail, then the saved image scaled down, then the Source. A save to another Board copies the saved image.
- Lists and `palette` still fetch the thumbnail first. When that fails, `palette` answers with the palette in the Sidecar.
- The saved image is used only when it is a regular image file inside the Library, as long as its Sidecar says, and the Sidecar names the same Source, key and image URL as the Ref.
- The decode limits of ADR 0003 stay: images over 4096 px or over the decoder's memory limit, WebP and GIF are not decoded, and `look` asks the Source instead.
- An image from the Library never enters the disk cache. Every project shares that cache.

## Consequences
- This is the one exception to "never on originals" in ADR 0003. The rest of it stands.
- `look` decodes an original in pure JS, one at a time. That is slower than a thumbnail for very large images.
- A project that ships a changed image with a matching Sidecar shows that image, as it does when you open the file.
