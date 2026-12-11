---
name: quiz-photo-image-generation
description: Generate and wire optimized images for estimator quiz configs. Use after a quiz JSON config is created or updated and the user wants cover/result images, image prompts, generated assets, WebP conversion, GitHub Pages asset URLs, or config image_url fields populated for quiz cover cards and every quiz result.
---

# Quiz Photo Image Generation

## Purpose

Run this after the quiz config exists. The job is to create a visual package for the quiz:

```txt
quiz config -> image concepts -> generated images -> optimized WebP assets -> config image_url links
```

Always cover:

- the quiz cover image, when `config.cover` exists
- every item in `config.results`

This skill is for quiz cover and result-card assets only.

## Workflow

1. Read the quiz config and identify image targets:
   - Cover: `cover.title`, `cover.subtitle`, `cover.description`, existing `cover.image_prompt`.
   - Results: each `results[].id`, `title`, `message`, `html`, and availability copy.
2. Use `references/quiz-image-idea-gates.md` to create 2-4 image concepts per target.
3. Pick the strongest concept per target. Prefer images that clarify the result, create curiosity, and feel trustworthy for a home-service quiz.
4. Turn each chosen concept into an image generation prompt.
5. Generate images with the image generation tool.
6. Save each generated source image locally if the tool provides a file path. If it does not, ask the user to save/download the generated image and provide the local path.
7. Optimize each source image into `assets/`:

```powershell
npm.cmd run image:asset -- --input "C:\path\to\source.png" --name quiz-name-target-name
```

8. Add the generated GitHub Pages URL to the config:
   - Cover: `cover.image_url`
   - Results: `results[].image_url`
9. Run validation:

```powershell
npm.cmd run check
```

10. Give the user focused push commands for only the config and new assets.

## Naming

Use short, stable, lowercase asset names:

```txt
assets/gurgling-toilet-cover.webp
assets/gurgling-toilet-shallow-clog.webp
assets/gurgling-toilet-blocked-sewer-line.webp
assets/gurgling-toilet-vent-issue.webp
```

The public URL after push is:

```txt
https://matthew-callmother.github.io/estimator/assets/<asset-name>.webp
```

## Prompt Rules

Prompts should request realistic, useful, non-gross home-service images:

- bright or natural light
- clear subject
- no sewage, gore, horror styling, or shock imagery
- no fake text overlays
- no logos unless explicitly requested
- practical, trustworthy, professional style
- visually distinct images for each result

For result images, show the condition or clue, not only the generic service truck or technician.

## Config Rules

- Do not change scoring, branching, lead capture, service area, or ServiceTitan behavior while adding images.
- Preserve existing config style and key casing.
- If an existing `image_prompt` is useful, revise it rather than deleting it.
- If a result already has a good `image_url`, ask before replacing it unless the user explicitly requested fresh images.
- Keep source files out of the repo unless the user asks to keep them; commit optimized `.webp` files only.

## Output To User

After finishing, report:

- generated/optimized asset filenames
- config fields updated
- validation run
- exact push commands
