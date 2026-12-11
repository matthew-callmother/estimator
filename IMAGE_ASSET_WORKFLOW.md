# Image Asset Workflow

Use this when a generated quiz image needs to live in GitHub Pages.

For full quiz image creation, use `skills/quiz-photo-image-generation/SKILL.md` after the quiz config exists. That workflow chooses image concepts for the cover and every result, then uses this optimizer to create GitHub Pages assets.

## Steps

1. Generate the image in chat.
2. Save the source image somewhere local.
3. Optimize it into `assets/`:

```powershell
npm.cmd run image:asset -- --input "C:\path\to\generated-image.png" --name gurgling-toilet-cover
```

The script creates:

```txt
assets/gurgling-toilet-cover.webp
```

After the file is pushed, use:

```txt
https://matthew-callmother.github.io/estimator/assets/gurgling-toilet-cover.webp
```

## Defaults

- Size: `1200x800`
- Format: `webp`
- Quality: `80`
- Fit: `cover`

The optimizer uses Python/Pillow from the Codex workspace runtime when available, so it does not need an npm image dependency.

Override when needed:

```powershell
npm.cmd run image:asset -- --input "C:\path\to\image.png" --name quiz-cover --width 1600 --height 900 --quality 78
```
