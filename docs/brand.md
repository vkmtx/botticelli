<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Visual identity

Hand-coloured scientific plates in the spirit of 17th–19th-century copperplate engravings: geological cross-sections, celestial charts and naturalist specimen plates. Aged paper, Latin inscriptions in Roman capitals. All artwork is original, generated for this project (OpenAI gpt-image-2.5, Dec 2026) and typeset by hand. It is not taken from any brand.

## The system

| Piece | File | Role |
|---|---|---|
| **Mark** | `mark.png` (1024²), `mark-512.png`, `favicon-64.png` | A scallop shell whose ribs are the pigments of the palette. Used for the avatar, favicon and small sizes. |
| **Lockup** | `wordmark.png` (860×260), `mark-transparent.png` | Mark + BOTTICELLI in Cinzel over the vermilion rule. Used for headers, slides and docs covers. The wordmark is typeset, never generated. |
| **Emblem** | `emblem.jpg` | The rich version: each rib is a picture strip with an engraved vignette, the many references that make one whole. Used for the wiki home and docs covers. |
| **Banner** | `banner.jpg` | *Sectio Referentiarum*: a mountain made of stacked picture cards. Templates and reposts crumble at the bottom, selected images and palettes are the middle strata, and a seam of gold sits at the summit. That is the product: dig through the noise, keep the gold. |
| **Social preview** | `social-preview.jpg` (1280×640) | Repository social card. Set it in GitHub → Settings → Social preview. |
| **Plates** | `assets/plates/tab-*.jpg`, `roadmap.jpg` | Naturalist specimen plates, one per guide (TAB. I Architectura, II Cribrum, III Resilientia, IV Thesaurus) plus the Charta Itineris roadmap. The art carries only numerals; the caption and legend are typeset in Cinzel underneath. |

## Palette — *Pigmenta*

![swatches](assets/brand/swatches.png)

| Name | Hex | Use |
|---|---|---|
| Charta | `#EFE3C8` | Paper, backgrounds, the halo behind labels |
| Sepia | `#3A2A1C` | Ink: text, rules, line art |
| Rosa madderi | `#C47B6C` | Pigment |
| Ochra | `#D2A653` | Pigment |
| Salvia | `#8E9F78` | Pigment |
| Caeruleum | `#62809B` | Pigment, links |
| Vermillio | `#B4432E` | The red rule: one accent per piece, like the meridian on a chart |
| Aurum | `#C49A2C` | Gold leaf, reserved for "the selected" (the top stratum, the saved refs) |

Use one or two saturated pigments per piece. Paper and sepia carry everything else.

## Type

- **Display / inscriptions:** [Cinzel](https://fonts.google.com/specimen/Cinzel) (OFL), Roman inscriptional capitals. Latin labels use classical spelling (V for U, Æ ligature): `AVRVM`, `PALETTÆ`.
- **Labels on artwork:** Cinzel 20 px in Sepia, with a 6 px Charta halo behind it, as in a period engraving.
- **Body (docs, moodboard):** a book serif in mixed case. Cinzel is never used for running text.

## Rules

- Generated art carries **no generated lettering**: words are always typeset afterwards, so they stay crisp and correct.
- No anachronisms in the plates (no phones, screens or UI). The product appears as its metaphor: strata, orbits, specimens.
- The moodboard HTML (M3b) and the wiki inherit Charta, Sepia and the one-red-rule accent.

## Files

All assets live in `docs/assets/brand/` and `docs/assets/plates/`. They are kept out of the npm package. The six first-round routes were removed from the tree after the system was chosen (commit `d0df6a6` still has them).

## Process

Art is generated with the OpenAI Images API (`gpt-image-2.5`, medium quality), using a shared style prompt: copperplate engraving, hand-tinted watercolour, aged laid paper, no lettering. Text is composited with ImageMagick and Cinzel. The approved system is B1 + C2 + C1, chosen on 2026-12-02.
