import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

// #629: the phone app's launcher icon, splash screens and Play Store icon are
// drawn from public/icon.svg. They are generated files that nothing rebuilds,
// so a colour change to the SVG has to be carried into them by hand.

const root = process.cwd();
const res = path.join(root, "android/app/src/main/res");
const assets = path.join(root, "ios/App/App/Assets.xcassets");
const blue = /<rect[^>]*fill="(#[0-9a-f]{6})"/i.exec(readFileSync(path.join(root, "public/icon.svg"), "utf8"))![1].toLowerCase();

const inDirs = (parent: string, dir: RegExp, file: RegExp) =>
  readdirSync(parent)
    .filter((name) => dir.test(name))
    .flatMap((name) => readdirSync(path.join(parent, name)).filter((f) => file.test(f)).map((f) => path.join(parent, name, f)));

const images = [
  ...inDirs(res, /^mipmap-/, /\.png$/),
  ...inDirs(res, /^drawable/, /^splash\.png$/),
  ...inDirs(assets, /^(AppIcon\.appiconset|Splash\.imageset)$/, /\.png$/),
  path.join(root, "docs/play-store/icon-512.png"),
].map((file) => path.relative(root, file));

// Points in the SVG's 512-unit square: the background, the flame's body on
// both sides, below and above its cut-out, and the cut-out itself.
const samples: [string, number, number, string][] = [
  ["background", 100, 256, blue],
  ["flame, left", 200, 270, "#ffffff"],
  ["flame, right", 320, 270, "#ffffff"],
  ["flame, bottom", 256, 345, "#ffffff"],
  ["cut-out", 265, 280, blue],
];

/** How big the SVG's square is drawn: the whole of an icon, about a third of a splash's short side. */
function drawnSize(file: string, width: number, height: number): number {
  if (!file.includes("plash")) return width;
  return file.includes("ios/") ? 602 : Math.floor((Math.min(width, height) * 34) / 200) * 2;
}

/** The colours at those points, plus the left edge, which a splash fills with the background too. */
async function colours(file: string) {
  const { data, info } = await sharp(path.join(root, file)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => {
    const offset = (Math.floor(y) * info.width + Math.floor(x)) * info.channels;
    return `#${data.subarray(offset, offset + 3).toString("hex")}`;
  };
  const size = drawnSize(file, info.width, info.height);
  const point = (n: number, length: number) => (length - size) / 2 + (n * size) / 512;
  return {
    edge: at(2, info.height / 2),
    ...Object.fromEntries(samples.map(([name, x, y]) => [name, at(point(x, info.width), point(y, info.height))])),
  };
}

describe("phone app launcher icon (#629)", () => {
  it("finds the icons and splash screens", () => {
    expect(images).toHaveLength(26);
  });

  it.each(images)("%s draws the in-app icon", async (file) => {
    expect(await colours(file)).toEqual({ edge: blue, ...Object.fromEntries(samples.map(([name, , , colour]) => [name, colour])) });
  });

  // The App Store refuses an icon with an alpha channel; Play wants a 32-bit
  // icon under 1 MB and a feature graphic without transparency.
  it.each([
    ["ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png", 1024, 1024, false],
    ["docs/play-store/icon-512.png", 512, 512, true],
    ["docs/play-store/feature-graphic-1024x500.png", 1024, 500, false],
  ])("%s is in the format its store takes", async (file, width, height, hasAlpha) => {
    const image = sharp(path.join(root, file));
    expect(await image.metadata()).toMatchObject({ format: "png", width, height, hasAlpha, depth: "uchar" });
    expect((await image.stats()).isOpaque).toBe(true);
    expect(statSync(path.join(root, file)).size).toBeLessThan(1024 * 1024);
  });

  it("fills Android's adaptive icon with it", () => {
    const xml = readFileSync(path.join(res, "values/ic_launcher_background.xml"), "utf8");
    expect(xml.toLowerCase()).toContain(`<color name="ic_launcher_background">${blue}</color>`);
  });

  it("draws the flame the in-app icon draws", () => {
    const flame = readFileSync(path.join(res, "drawable/ic_launcher_monochrome.xml"), "utf8");
    const paths = [...readFileSync(path.join(root, "public/icon.svg"), "utf8").matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
    expect(paths).toHaveLength(2);
    expect(flame).toContain(`android:pathData="${paths.join(" ")}"`);
  });

  it.each(["ic_launcher", "ic_launcher_round"])("%s uses that flame", (name) => {
    const xml = readFileSync(path.join(res, `mipmap-anydpi-v26/${name}.xml`), "utf8");
    expect(xml).toContain('<foreground android:drawable="@drawable/ic_launcher_monochrome"/>');
  });
});
