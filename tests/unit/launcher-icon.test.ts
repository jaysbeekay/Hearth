import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

// #629: the phone app's launcher icon and splash screens are drawn from
// public/icon.svg. They are generated files that nothing rebuilds, so a colour
// change to the SVG has to be carried into them by hand.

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
].map((file) => path.relative(root, file));

/** The colour halfway down the left edge, which every icon and splash fills with its background. */
async function edgeColour(file: string): Promise<string> {
  const { data, info } = await sharp(path.join(root, file)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (Math.floor(info.height / 2) * info.width + 2) * info.channels;
  return `#${data.subarray(at, at + 3).toString("hex")}`;
}

describe("phone app launcher icon (#629)", () => {
  it("finds the icons and splash screens", () => {
    expect(images).toHaveLength(25);
  });

  it.each(images)("%s has the in-app icon's background", async (file) => {
    expect(await edgeColour(file)).toBe(blue);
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
