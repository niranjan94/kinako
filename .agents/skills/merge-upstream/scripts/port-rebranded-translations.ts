// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A standalone merge helper run directly with node, outside any Effect runtime.
// Carries upstream translations over to strings the fork rebranded during a merge.
//
//   node .agents/skills/merge-upstream/scripts/port-rebranded-translations.ts
//
// Run after `vp run i18n:generate` in each app, while MERGE_HEAD exists.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

const LITERALS: Record<string, ReadonlyArray<string>> = {
  app: ["T3 Code", "T3"],
  appName: ["T3 Code"],
  product: ["T3 Code"],
  cli: ["t3"],
  npmPackage: ["t3"],
  package: ["t3"],
  file: ["t3.json"],
};

type Catalog = Record<string, unknown>;

const root = NodeChildProcess.execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trim();

const requireGt = NodeModule.createRequire(
  NodeFS.realpathSync(NodePath.join(root, "apps/desktop/node_modules/gt-i18n/package.json")),
);
const { checkTranslation, icuToMessage, messageTreeToIcu } = requireGt(
  "@generaltranslation/icu/convert",
);

const messageIcu = (value: unknown): string | undefined => {
  if (typeof value !== "string" && !Array.isArray(value)) return undefined;
  try {
    return messageTreeToIcu(value);
  } catch {
    return undefined;
  }
};

const upstream = (file: string): Catalog | null => {
  try {
    return JSON.parse(
      NodeChildProcess.execFileSync("git", ["show", `MERGE_HEAD:${file}`], {
        cwd: root,
        encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      }),
    );
  } catch {
    return null;
  }
};

const substitutions = (text: string) => {
  let candidates: Array<{ text: string; used: Array<[string, string]> }> = [{ text, used: [] }];
  for (const [name, literals] of Object.entries(LITERALS)) {
    if (!text.includes(`{${name}}`)) continue;
    candidates = candidates.flatMap((candidate) =>
      literals.map((literal) => ({
        text: candidate.text.replaceAll(`{${name}}`, literal),
        used: [...candidate.used, [name, literal] as [string, string]],
      })),
    );
  }
  return candidates.filter((candidate) => candidate.used.length > 0);
};

for (const app of ["web", "mobile", "desktop"]) {
  const dir = `apps/${app}/src/i18n/translations`;
  const upstreamEnglish = upstream(`${dir}/en.json`);
  if (upstreamEnglish === null) continue;
  const keyByText = new Map<string, string>();
  for (const [key, value] of Object.entries(upstreamEnglish)) {
    const text = messageIcu(value);
    if (text !== undefined && !keyByText.has(text)) keyByText.set(text, key);
  }
  const english: Catalog = JSON.parse(
    NodeFS.readFileSync(NodePath.join(root, dir, "en.json"), "utf8"),
  );
  const locales = NodeFS.readdirSync(NodePath.join(root, dir))
    .filter((file) => file.endsWith(".json") && file !== "en.json")
    .map((file) => file.slice(0, -".json".length));
  const upstreamLocales = new Map(
    locales.map((locale) => [locale, upstream(`${dir}/${locale}.json`) ?? {}]),
  );
  const ownLocales = new Map(
    locales.map((locale): [string, Catalog] => [
      locale,
      JSON.parse(NodeFS.readFileSync(NodePath.join(root, dir, `${locale}.json`), "utf8")),
    ]),
  );
  let ported = 0;
  for (const [key, value] of Object.entries(english)) {
    if (Object.hasOwn(upstreamEnglish, key)) continue;
    const text = messageIcu(value);
    if (text === undefined) continue;
    for (const candidate of substitutions(text)) {
      const source = keyByText.get(candidate.text);
      if (source === undefined) continue;
      for (const locale of locales) {
        const own = ownLocales.get(locale)!;
        if (messageIcu(own[key]) !== text) continue;
        let translated = messageIcu(upstreamLocales.get(locale)![source]);
        if (translated === undefined) continue;
        for (const [name, literal] of candidate.used) {
          translated = translated.replaceAll(literal, `{${name}}`);
        }
        try {
          const translation = icuToMessage(translated);
          if (checkTranslation(value, translation) !== undefined) continue;
          own[key] = translation.tree;
          ported += 1;
        } catch {
          // Keep the catalog seed when the replacement cannot preserve the message structure.
        }
      }
      break;
    }
  }
  for (const [locale, catalog] of ownLocales) {
    NodeFS.writeFileSync(
      NodePath.join(root, dir, `${locale}.json`),
      `${JSON.stringify(catalog, null, 2)}\n`,
    );
  }
  console.log(`${app}: ported ${ported} localized values`);
}
