<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Visual identity

> **Status:** done (M9, #10). The mark, wordmark, banner, social preview, palette, plates and the moodboard theme (M3b) are built. New pieces follow the rules on this page.

Renaissance star charts with Greek myth for the hero art, and hand-coloured scientific plates in the spirit of 17th–19th-century copperplate engravings: geological cross-sections, celestial charts and naturalist specimen plates. Aged paper, Latin inscriptions in Roman capitals. All artwork is original, made for this project and typeset by hand.

## The system

| Piece | File | Role |
|---|---|---|
| **Mark** | `mark.png` (1024²), `mark-512.png`, `favicon-64.png` | A scallop shell whose ribs are the pigments of the palette. Used for the avatar, favicon and small sizes. |
| **Lockup** | `wordmark.png` (860×260), `mark-transparent.png` | Mark + BOTTICELLI in Cinzel over the vermilion rule. Used for headers, slides and docs covers. The wordmark is typeset. |
| **Emblem** | `emblem.jpg` | The rich version: each rib is a picture strip with an engraved vignette, the many references that make one whole. Used for the wiki home and docs covers. |
| **Banner** | `banner.jpg` | *Caelum Botticellianum*: a Renaissance star chart over which the myth plays out. A figure rises on the scallop shell (the mark), the west wind blows her in, the three Graces dance and Hermes, the messenger, carries her out. Read as the product: from the whole sky of images, the one worth keeping arrives and is delivered to you. The title is typeset in the ribbon. |
| **Social preview** | `social-preview.jpg` (1280×640) | A title page: the wordmark on paper at the left, the star-chart plate at the right. Set it in GitHub → Settings → Social preview. |
| **Plates** | `assets/plates/tab-*.jpg`, `roadmap.jpg` | Naturalist specimen plates, one per guide (TAB. I Architectura, II Cribrum, III Resilientia, IV Thesaurus) plus the Charta Itineris roadmap (a star chart with the milestones as medallions on the zodiac band). On the specimen plates the art carries only numerals and the caption is typeset in Cinzel underneath; on the roadmap the labels sit in paper cartouches over the sky. |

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
| Aurum | `#C49A2C` | Gold leaf, reserved for what is kept or achieved: the top stratum, the saved refs, the milestones already done |

Use one or two saturated pigments per piece. Paper and sepia carry everything else.

## Type

- **Display / inscriptions:** [Cinzel](https://fonts.google.com/specimen/Cinzel) (OFL), Roman inscriptional capitals. Latin labels use classical spelling (V for U, Æ ligature): `AVRVM`, `PALETTÆ`.
- **Labels on artwork:** Cinzel 20 px in Sepia, with a 6 px Charta halo behind it, as in a period engraving. On busy charts (the roadmap), labels go in Charta cartouches with a thin Sepia rule: Latin name 17 px, English gloss 13 px, both Sepia.
- **Body (docs, moodboard):** a book serif in mixed case. Cinzel is never used for running text.

## Rules

- The art carries **no lettering**: words are always typeset afterwards, so they stay crisp and correct.
- No anachronisms in the plates (no phones, screens or UI). The product appears as its metaphor: myth, star charts, specimens.
- The moodboard HTML and the wiki inherit Charta, Sepia and the one-red-rule accent.

## Files

All assets live in `docs/assets/brand/` and `docs/assets/plates/`. They are kept out of the npm package. The six first-round routes were removed from the tree after the system was chosen (commit `d0df6a6` still has them).

## Process

Every piece shares one style: copperplate engraving, hand-tinted watercolour, aged laid paper. The art itself carries no lettering. Text is composited afterwards with ImageMagick and Cinzel. The roadmap chart is rendered by `scripts/roadmap/render.py` over `assets/plates/roadmap-sky.jpg`. The approved system is C2 (mark) + C1 (plates) + the star chart with Greek figures (banner), chosen on 2026-12-02. The first banner, a geological section of a mountain of picture cards, was replaced at the owner's request; it remains in git history.
