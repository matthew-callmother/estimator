#!/usr/bin/env node
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const REPO_ROOT = path.resolve(__dirname, "..");
const ASSETS_DIR = path.join(REPO_ROOT, "assets");
const DEFAULT_WIDTH = 1200;
const DEFAULT_HEIGHT = 800;
const DEFAULT_QUALITY = 80;
const DEFAULT_BASE_URL = "https://matthew-callmother.github.io/estimator/assets";

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;

    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

function usage() {
  console.log(`
Usage:
  npm.cmd run image:asset -- --input path/to/image.png --name gurgling-toilet-cover

Options:
  --input    Source image path. Required.
  --name     Output filename without extension. Required.
  --width    Output width. Default: ${DEFAULT_WIDTH}
  --height   Output height. Default: ${DEFAULT_HEIGHT}
  --quality  WebP quality 1-100. Default: ${DEFAULT_QUALITY}
  --fit      Resize fit: cover, contain, inside, outside, fill. Default: cover

Output:
  assets/<name>.webp
`);
}

function cleanAssetName(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function getNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : fallback;
}

const PYTHON_OPTIMIZER = String.raw`
import sys
from PIL import Image, ImageOps

input_path, output_path, width, height, quality, fit = sys.argv[1:7]
width = int(width)
height = int(height)
quality = int(quality)

with Image.open(input_path) as image:
    image = ImageOps.exif_transpose(image)

    if fit == "cover":
        src_w, src_h = image.size
        target_ratio = width / height
        src_ratio = src_w / src_h
        if src_ratio > target_ratio:
            new_w = int(src_h * target_ratio)
            left = (src_w - new_w) // 2
            image = image.crop((left, 0, left + new_w, src_h))
        else:
            new_h = int(src_w / target_ratio)
            top = (src_h - new_h) // 2
            image = image.crop((0, top, src_w, top + new_h))
        image = image.resize((width, height), Image.Resampling.LANCZOS)
    elif fit == "contain":
        image.thumbnail((width, height), Image.Resampling.LANCZOS)
        canvas = Image.new("RGBA", (width, height), (255, 255, 255, 0))
        left = (width - image.width) // 2
        top = (height - image.height) // 2
        canvas.paste(image, (left, top))
        image = canvas
    elif fit == "fill":
        image = image.resize((width, height), Image.Resampling.LANCZOS)
    else:
        image.thumbnail((width, height), Image.Resampling.LANCZOS)

    if image.mode in ("RGBA", "LA"):
        background = Image.new("RGBA", image.size, (255, 255, 255, 255))
        background.alpha_composite(image)
        image = background.convert("RGB")
    elif image.mode != "RGB":
        image = image.convert("RGB")

    image.save(output_path, "WEBP", quality=quality, method=6)
`;

function getPythonCandidates() {
  const home = os.homedir();
  return [
    process.env.PYTHON,
    path.join(home, ".cache", "codex-runtimes", "codex-primary-runtime", "dependencies", "python", "python.exe"),
    "python",
    "py"
  ].filter(Boolean);
}

function findPython() {
  for (const candidate of getPythonCandidates()) {
    const probe = spawnSync(candidate, ["-c", "from PIL import Image, features; raise SystemExit(0 if features.check('webp') else 2)"], {
      encoding: "utf8",
      windowsHide: true
    });
    if (probe.status === 0) return candidate;
  }

  console.error("Could not find Python with Pillow WebP support.");
  console.error("In Codex, use the bundled workspace Python runtime. Outside Codex, install Python + Pillow with WebP support.");
  process.exit(1);
}

function optimizeWithPython({ inputPath, outputPath, width, height, quality, fit }) {
  const python = findPython();
  const result = spawnSync(python, [
    "-c",
    PYTHON_OPTIMIZER,
    inputPath,
    outputPath,
    String(width),
    String(height),
    String(quality),
    fit
  ], {
    encoding: "utf8",
    windowsHide: true
  });

  if (result.status !== 0) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    process.exit(result.status || 1);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.input || !args.name) {
    usage();
    process.exit(args.help ? 0 : 1);
  }

  const inputPath = path.resolve(String(args.input));
  const name = cleanAssetName(args.name);
  if (!name) throw new Error("Output name must contain at least one letter or number.");
  if (!fs.existsSync(inputPath)) throw new Error(`Input image not found: ${inputPath}`);

  const width = getNumber(args.width, DEFAULT_WIDTH);
  const height = getNumber(args.height, DEFAULT_HEIGHT);
  const quality = Math.max(1, Math.min(100, getNumber(args.quality, DEFAULT_QUALITY)));
  const fit = String(args.fit || "cover");
  const outputPath = path.join(ASSETS_DIR, `${name}.webp`);

  fs.mkdirSync(ASSETS_DIR, { recursive: true });

  optimizeWithPython({ inputPath, outputPath, width, height, quality, fit });

  const stats = fs.statSync(outputPath);
  const kb = Math.round(stats.size / 1024);
  const url = `${DEFAULT_BASE_URL}/${encodeURIComponent(path.basename(outputPath))}`;

  console.log(`Created: ${path.relative(REPO_ROOT, outputPath)}`);
  console.log(`Size: ${kb} KB`);
  console.log(`URL after push: ${url}`);
  console.log("");
  console.log("Stage it with:");
  console.log(`git add ${path.relative(REPO_ROOT, outputPath).replace(/\\/g, "/")}`);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
