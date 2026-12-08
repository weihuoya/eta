import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, join } from "node:path";
import process from "node:process";

const root = spawnSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
});
if (root.status !== 0) {
  process.stderr.write(root.stderr);
  process.exit(root.status ?? 1);
}
const cwd = root.stdout.trim();
const staged = spawnSync(
  "git",
  ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"],
  { cwd, encoding: "utf8" },
);
if (staged.status !== 0) {
  process.stderr.write(staged.stderr);
  process.exit(staged.status ?? 1);
}
const files = staged.stdout.split("\0").filter(Boolean);
if (files.length === 0) process.exit(0);

const run = (command, args) => {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.error) throw result.error;
  return result.status ?? 1;
};
const stage = (paths) => {
  if (
    paths.length > 0 &&
    run("git", ["add", "--sparse", "--", ...paths]) !== 0
  ) {
    process.exit(1);
  }
};
const executable = (name) =>
  process.platform === "win32" ? `${name}.cmd` : name;

if (run(executable("dprint"), ["fmt", "--allow-no-files", ...files]) !== 0) {
  process.exit(1);
}
stage(files);

const eslintBin = executable("eslint");
const npmExecBin = (process.env.PATH ?? "")
  .split(delimiter)
  .find((path) => existsSync(join(path, eslintBin)));
if (!npmExecBin) {
  throw new Error("Cannot locate the npm exec eslint binary");
}
const npmRequire = createRequire(join(npmExecBin, "..", "package.json"));
const { ESLint } = npmRequire("eslint");
const parser = npmRequire("@typescript-eslint/parser");
const perfectionist = npmRequire("eslint-plugin-perfectionist");
// Full-lint disable comments must resolve even when this hook skips that rule.
const inertRule = { create: () => ({}) };

const lintable = files.filter(
  (file) =>
    /\.[cm]?[jt]sx?$/.test(file) &&
    !/(?:^|\/)(?:node_modules|out|dist|\.nsh|\.eta|\.venv)(?:\/|$)/.test(
      file,
    ) &&
    !file.endsWith(".gen.ts") &&
    !/(?:^|\/)test\/(?:.+\/)?fixtures\//.test(file),
);
if (lintable.length === 0) process.exit(0);

const eslint = new ESLint({
  cwd,
  fix: true,
  overrideConfigFile: true,
  overrideConfig: [
    {
      files: ["**/*.{ts,tsx,js,jsx,mts,mjs,cts,cjs}"],
      languageOptions: { parser },
      linterOptions: { reportUnusedDisableDirectives: "off" },
      plugins: {
        perfectionist,
        node: { rules: { "prefer-global/process": inertRule } },
      },
      rules: {
        "perfectionist/sort-exports": [
          "error",
          { order: "asc", type: "natural" },
        ],
        "perfectionist/sort-imports": [
          "error",
          {
            groups: [
              "type-import",
              ["type-parent", "type-sibling", "type-index", "type-internal"],
              "value-builtin",
              "value-external",
              "value-internal",
              ["value-parent", "value-sibling", "value-index"],
              "side-effect",
              "ts-equals-import",
              "unknown",
            ],
            newlinesBetween: "ignore",
            newlinesInside: "ignore",
            order: "asc",
            type: "natural",
          },
        ],
        "perfectionist/sort-named-exports": [
          "error",
          { order: "asc", type: "natural" },
        ],
        "perfectionist/sort-named-imports": [
          "error",
          { order: "asc", type: "natural" },
        ],
      },
    },
  ],
});
const results = await eslint.lintFiles(lintable);
await ESLint.outputFixes(results);
const formatter = await eslint.loadFormatter("stylish");
const output = formatter.format(results);
if (output) process.stdout.write(output);
stage(lintable);
if (results.some((result) => result.errorCount > 0)) process.exit(1);
