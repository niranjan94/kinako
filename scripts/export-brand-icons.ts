#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import -- This is a build-time filesystem script.

import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import {
  FORK_DISPLAY_NAME,
  FORK_MARK_BRANCH_PATH,
  FORK_MARK_STEM_PATH,
  FORK_MARK_VIEWBOX,
} from "@t3tools/shared/forkBrand";
import sharp from "sharp";

import {
  BRAND_ASSET_PATHS,
  DEVELOPMENT_PUBLIC_ICON_OVERRIDES,
  resolveWebIconOverrides,
} from "./lib/brand-assets.ts";
import { encodePngIco, WINDOWS_ICON_SIZES } from "./lib/icon-export.ts";

const root = NodePath.join(import.meta.dirname, "..");
const appleCanvas = 1024;
const macBodySize = 824;
const androidCanvas = 432;

const variants = [
  {
    brand: "development",
    name: "dev",
    project: BRAND_ASSET_PATHS.developmentIconComposerProject,
    ios: BRAND_ASSET_PATHS.developmentIosIconPng,
    mac: BRAND_ASSET_PATHS.developmentDesktopIconPng,
    universal: BRAND_ASSET_PATHS.developmentUniversalIconPng,
    ico: BRAND_ASSET_PATHS.developmentWindowsIconIco,
    colors: { light: "#365D8F", dark: "#14243D", edge: "#AFD5FF" },
  },
  {
    brand: "nightly",
    name: "nightly",
    project: BRAND_ASSET_PATHS.nightlyIconComposerProject,
    ios: BRAND_ASSET_PATHS.nightlyIosIconPng,
    mac: BRAND_ASSET_PATHS.nightlyMacIconPng,
    universal: BRAND_ASSET_PATHS.nightlyLinuxIconPng,
    ico: BRAND_ASSET_PATHS.nightlyWindowsIconIco,
    colors: { light: "#30274E", dark: "#151223", edge: "#B5A0D6" },
  },
  {
    brand: "production",
    name: "prod",
    project: BRAND_ASSET_PATHS.productionIconComposerProject,
    ios: BRAND_ASSET_PATHS.productionIosIconPng,
    mac: BRAND_ASSET_PATHS.productionMacIconPng,
    universal: BRAND_ASSET_PATHS.productionLinuxIconPng,
    ico: BRAND_ASSET_PATHS.productionWindowsIconIco,
    colors: { light: "#3B291F", dark: "#201611", edge: "#D4A47E" },
  },
] as const;

type Variant = (typeof variants)[number];
type Outputs = Map<string, Buffer | string>;

const svg = (contents: string, viewBox = "0 0 128 128", size = 128) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${viewBox}">
${contents}
</svg>
`;

const colorMark = `  <g transform="translate(1 0)">
    <path fill="#F8E6BF" d="${FORK_MARK_STEM_PATH}"/>
    <path fill="#D99759" d="${FORK_MARK_BRANCH_PATH}"/>
  </g>`;
const monoMark = (color: string) =>
  `  <path fill="${color}" d="${FORK_MARK_STEM_PATH} ${FORK_MARK_BRANCH_PATH}"/>`;

function background(variant: Variant) {
  const { light, dark } = variant.colors;
  const grid =
    variant.name === "dev"
      ? `  <defs>
    <pattern id="grid" width="16" height="16" patternUnits="userSpaceOnUse">
      <path d="M0 16V0H16" fill="none" stroke="#DDF7FF" stroke-width=".65" opacity=".32"/>
    </pattern>
  </defs>
  <rect width="128" height="128" fill="url(#grid)"/>`
      : "";

  return `  <defs>
    <linearGradient id="background" x1="12" y1="4" x2="108" y2="128" gradientUnits="userSpaceOnUse">
      <stop stop-color="${light}"/>
      <stop offset="1" stop-color="${dark}"/>
    </linearGradient>
  </defs>
  <rect width="128" height="128" fill="url(#background)"/>${grid ? `\n${grid}` : ""}`;
}

function roundedIcon(variant: Variant, backdrop: string) {
  return svg(`  <title>${FORK_DISPLAY_NAME}</title>
  <defs>
    <clipPath id="corners">
      <rect width="128" height="128" rx="28"/>
    </clipPath>
  </defs>
  <g clip-path="url(#corners)">
${backdrop}
    <rect x=".5" y=".5" width="127" height="127" rx="27.5" fill="none" stroke="${variant.colors.edge}" stroke-opacity=".22"/>
  </g>
${colorMark}`);
}

function render(markup: string, size: number) {
  return sharp(Buffer.from(markup), { density: Math.max(72, (size / 128) * 72) }).resize(
    size,
    size,
  );
}

async function renderMacIcon(rounded: string) {
  const inset = (appleCanvas - macBodySize) / 2;
  const body = await render(rounded, macBodySize).png().toBuffer();
  const shadowShape = svg(
    `  <rect x="${inset}" y="${inset + 12}" width="${macBodySize}" height="${macBodySize}" rx="180.25" fill="black" fill-opacity=".32"/>`,
    `0 0 ${appleCanvas} ${appleCanvas}`,
    appleCanvas,
  );
  const shadow = await sharp(Buffer.from(shadowShape)).blur(17).png().toBuffer();
  return sharp(shadow)
    .composite([{ input: body, top: inset, left: inset }])
    .png()
    .toBuffer();
}

async function exportApplicationIcons(outputs: Outputs, variant: Variant) {
  const backdrop = background(variant);
  const rounded = roundedIcon(variant, backdrop);
  const ios = svg(`${backdrop}\n${colorMark}`);
  const pngSizes = [...WINDOWS_ICON_SIZES, 192, 512, appleCanvas] as const;
  const png = new Map(
    await Promise.all(
      pngSizes.map(async (size) => [size, await render(rounded, size).png().toBuffer()] as const),
    ),
  );
  const ico = encodePngIco(WINDOWS_ICON_SIZES.map((size) => ({ size, contents: png.get(size)! })));
  const mac = await renderMacIcon(rounded);
  const iosImage = await render(ios, appleCanvas).removeAlpha().png().toBuffer();

  outputs.set(variant.ios, iosImage);
  outputs.set(variant.mac, mac);
  outputs.set(variant.universal, png.get(appleCanvas)!);
  outputs.set(variant.ico, ico);
  outputs.set(`${variant.project}/Assets/text.svg`, svg(colorMark));
  outputs.set(`${variant.project}/Assets/background.svg`, svg(backdrop));

  const webRenditions = {
    "favicon.ico": ico,
    "favicon-16x16.png": png.get(16)!,
    "favicon-32x32.png": png.get(32)!,
    "apple-touch-icon.png": await render(ios, 180).removeAlpha().png().toBuffer(),
    "icon-192x192.png": png.get(192)!,
    "icon-512x512.png": png.get(512)!,
  };

  for (const { sourceRelativePath, targetRelativePath } of resolveWebIconOverrides(
    variant.brand,
    "",
  )) {
    const name = NodePath.basename(targetRelativePath) as keyof typeof webRenditions;
    outputs.set(sourceRelativePath, webRenditions[name]);
  }

  if (variant.brand === "production") {
    outputs.set("assets/prod/logo.svg", rounded);
    for (const name of [
      "favicon.ico",
      "favicon-16x16.png",
      "favicon-32x32.png",
      "apple-touch-icon.png",
    ] as const) {
      outputs.set(`apps/marketing/public/${name}`, webRenditions[name]);
    }
    outputs.set(
      "apps/marketing/src/assets/icon.webp",
      await sharp(mac).webp({ lossless: true }).toBuffer(),
    );
  }
  if (variant.brand === "nightly") {
    outputs.set(
      "apps/marketing/src/assets/icon-nightly.webp",
      await sharp(mac).webp({ lossless: true }).toBuffer(),
    );
  }
}

const nitroApp = "apps/mobile-nitro";

function exportNitroIosMarks(outputs: Outputs) {
  const mark = svg(monoMark("black"), FORK_MARK_VIEWBOX, 80);
  outputs.set(`${nitroApp}/ios/ReactNitro/AppIcon.icon/Assets/text.svg`, svg(colorMark));
  outputs.set(`${nitroApp}/ios/ReactNitro/Assets.xcassets/T3Wordmark.imageset/wordmark.svg`, mark);
  outputs.set(`${nitroApp}/ios/ReactNitroWidgets/Assets.xcassets/T3Mark.imageset/T3Mark.svg`, mark);
}

function androidVectorMark(size: number) {
  const [x, y, width, height] = FORK_MARK_VIEWBOX.split(" ").map(Number) as [
    number,
    number,
    number,
    number,
  ];
  return `<vector xmlns:android="http://schemas.android.com/apk/res/android"
  android:width="${size}dp"
  android:height="${size}dp"
  android:viewportWidth="${width}"
  android:viewportHeight="${height}">
  <group android:translateX="${-x}" android:translateY="${-y}">
    <path
      android:fillColor="#FFFFFFFF"
      android:pathData="${FORK_MARK_STEM_PATH} ${FORK_MARK_BRANCH_PATH}" />
  </group>
</vector>
`;
}

async function exportAndroidIcons(outputs: Outputs) {
  const directory = "apps/mobile/assets";
  // Android masks the center 72dp of the 108dp canvas. Keep the mark in that area.
  const adaptiveViewBox = "-16 -16 160 160";
  const foreground = svg(colorMark, adaptiveViewBox);
  outputs.set(
    `${directory}/android-icon-foreground.png`,
    await render(foreground, androidCanvas).png().toBuffer(),
  );
  const nitroResources = `${nitroApp}/android/app/src/main/res`;
  outputs.set(
    `${nitroResources}/drawable-nodpi/ic_launcher_foreground.png`,
    outputs.get(`${directory}/android-icon-foreground.png`)!,
  );
  outputs.set(`${nitroResources}/drawable/ic_t3_wordmark.xml`, androidVectorMark(15));
  outputs.set(`${nitroResources}/drawable/agent_activity_mark.xml`, androidVectorMark(24));
  outputs.set(
    `${directory}/android-icon-mark.png`,
    await render(svg(monoMark("white"), adaptiveViewBox), androidCanvas)
      .png()
      .toBuffer(),
  );
  outputs.set(
    `${directory}/android-notification-icon.png`,
    await render(svg(monoMark("white"), FORK_MARK_VIEWBOX), 96)
      .png()
      .toBuffer(),
  );

  for (const variant of variants) {
    const backdrop = svg(background(variant));
    outputs.set(
      `${directory}/android-icon-background-${variant.name}.png`,
      await render(backdrop, androidCanvas).png().toBuffer(),
    );
  }
}

// Layer slots from packages/client-runtime/src/welcomeMotion.ts, which places a 140 × 108 mark
// on a 640 × 380 stage. The art is drawn at 3×.
const welcomeScale = 3;
const welcomeMarkWidth = 140 * welcomeScale;
const welcomeMarkHeight = 108 * welcomeScale;
const welcomeMarkSize = 84 * welcomeScale;

async function renderWelcomeMark(stem: string, branch: string) {
  const mark = await render(
    svg(
      `  <path fill="${stem}" d="${FORK_MARK_STEM_PATH}"/>
  <path fill="${branch}" d="${FORK_MARK_BRANCH_PATH}"/>`,
      FORK_MARK_VIEWBOX,
    ),
    welcomeMarkSize,
  )
    .png()
    .toBuffer();
  return sharp({
    create: {
      width: welcomeMarkWidth,
      height: welcomeMarkHeight,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: mark, gravity: "centre" }])
    .png()
    .toBuffer();
}

async function withOpacity(layer: Buffer, opacity: number) {
  const withAlpha = await sharp(layer).ensureAlpha().png().toBuffer();
  return sharp(withAlpha).linear([1, 1, 1, opacity], [0, 0, 0, 0]).png().toBuffer();
}

function welcomeStage(background: string) {
  return sharp({
    create: { width: 640 * welcomeScale, height: 380 * welcomeScale, channels: 3, background },
  });
}

const markSlot = (centerY: number) => ({
  left: 320 * welcomeScale - welcomeMarkWidth / 2,
  top: centerY * welcomeScale - welcomeMarkHeight / 2,
});

async function frameZeroSpark(spark: Buffer, rise: number) {
  const scale = 0.7;
  const width = Math.round(128 * welcomeScale * scale);
  const height = Math.round(44 * welcomeScale * scale);
  const x = 205;
  const y = 826 - Math.sqrt(598 ** 2 - (x - 320) ** 2) + rise;
  return {
    input: await withOpacity(await sharp(spark).resize(width, height).png().toBuffer(), 0.6),
    left: Math.round(x * welcomeScale - width / 2),
    top: Math.round(y * welcomeScale - height / 2),
  };
}

// Upstream's welcome art is tuned to a blue mark. Shifting its hue lands the glow on the mark's
// caramel; the upstream layers stay untouched so merges never conflict on them.
const welcomeHue = { hue: 145, saturation: 0.7 };

async function tintWelcomeLayers(source: string) {
  const names = ["horizon.jpg", "orbits.png", "light.png", "trail.png", "spark.png"];
  return new Map(
    await Promise.all(
      names.map(async (name) => {
        const image = sharp(NodePath.join(root, source, name)).modulate(welcomeHue);
        const encoded = name.endsWith(".jpg") ? image.jpeg({ quality: 92 }) : image.png();
        return [name, await encoded.toBuffer()] as const;
      }),
    ),
  );
}

async function exportWelcomeArt(outputs: Outputs) {
  const upstream = "apps/mobile/assets/welcome-motion";
  const kinako = "apps/mobile/assets/welcome-motion-kinako";
  const themes = [
    { from: upstream, to: kinako, splash: "welcome-dark", background: "#000000", stem: "#F8E6BF" },
    {
      from: `${upstream}/light`,
      to: `${kinako}/light`,
      splash: "welcome-light",
      background: "#ffffff",
      stem: "#201611",
    },
  ] as const;
  // Frame 0 of the intro: the horizon sits 32 units below its slot at 28% opacity, and the spark
  // starts at 70% size and 60% opacity. The lights and orbits are still invisible.
  const rise = 32;
  for (const theme of themes) {
    const layers = await tintWelcomeLayers(theme.from);
    for (const [name, contents] of layers) outputs.set(`${theme.to}/${name}`, contents);
    const horizon = await sharp(layers.get("horizon.jpg")!).png().toBuffer();
    const mark = await renderWelcomeMark(theme.stem, "#D99759");
    outputs.set(`${theme.to}/mark.png`, mark);
    outputs.set(
      `apps/mobile/assets/splash/${theme.splash}.png`,
      await welcomeStage(theme.background)
        .composite([
          { input: await withOpacity(horizon, 0.28), left: 0, top: rise * welcomeScale },
          await frameZeroSpark(layers.get("spark.png")!, rise),
          { input: mark, ...markSlot(136 + rise) },
        ])
        .png()
        .toBuffer(),
    );
    if (theme.background === "#000000") {
      outputs.set(
        "apps/mobile/assets/welcome.jpg",
        await welcomeStage(theme.background)
          .composite([
            { input: horizon, left: 0, top: 0 },
            { input: layers.get("orbits.png")!, left: 0, top: 0 },
            { input: mark, ...markSlot(136) },
          ])
          .jpeg({ quality: 90 })
          .toBuffer(),
      );
    }
  }
}

async function exportBrandIcons(check: boolean, androidOnly: boolean) {
  const outputs: Outputs = new Map();
  if (!androidOnly) {
    for (const variant of variants) {
      await exportApplicationIcons(outputs, variant);
    }
    for (const { sourceRelativePath, targetRelativePath } of DEVELOPMENT_PUBLIC_ICON_OVERRIDES) {
      outputs.set(targetRelativePath, outputs.get(sourceRelativePath)!);
    }
    outputs.set(
      "apps/mobile/assets/widget/T3Mark.svg",
      svg(monoMark("black"), FORK_MARK_VIEWBOX, 80),
    );
    exportNitroIosMarks(outputs);
    await exportWelcomeArt(outputs);
  }
  await exportAndroidIcons(outputs);

  if (check) {
    const stale: string[] = [];
    for (const [relativePath, contents] of outputs) {
      const generated = typeof contents === "string" ? Buffer.from(contents) : contents;
      const current = await NodeFSP.readFile(NodePath.join(root, relativePath)).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return undefined;
          throw error;
        },
      );
      if (!current?.equals(generated)) stale.push(relativePath);
    }
    if (stale.length > 0) {
      throw new Error(`Generated brand assets are stale:\n${stale.join("\n")}`);
    }
    process.stdout.write(`Verified ${outputs.size} brand assets.\n`);
    return;
  }

  const temporaryDirectory = await NodeFSP.mkdtemp(NodePath.join(root, ".kinako-icon-export-"));
  try {
    const staged = [...outputs.entries()].map(([relativePath, contents], index) => ({
      path: NodePath.join(temporaryDirectory, String(index)),
      destination: NodePath.join(root, relativePath),
      contents,
    }));
    await Promise.all(staged.map(({ path, contents }) => NodeFSP.writeFile(path, contents)));
    for (const { path, destination } of staged) {
      await NodeFSP.rename(path, destination);
    }
  } finally {
    await NodeFSP.rm(temporaryDirectory, { recursive: true, force: true });
  }
  process.stdout.write(`Wrote ${outputs.size} brand assets.\n`);
}

if (import.meta.main) {
  const { values } = NodeUtil.parseArgs({
    options: {
      check: { type: "boolean" },
      "android-only": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    process.stdout.write("Usage: node scripts/export-brand-icons.ts [--check] [--android-only]\n");
  } else {
    await exportBrandIcons(values.check ?? false, values["android-only"] ?? false);
  }
}
