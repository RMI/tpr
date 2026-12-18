// @vitest-environment node
/**
 * The spacing set's naming rules, proved with Tailwind's own compiler (the
 * version installed), so a Tailwind upgrade that would make the set clash
 * with Tailwind fails here first.
 *
 * Two builds of src/index.css: as it is, and with the spacing set stripped
 * out. Comparing them shows that the set adds exactly its own classes and
 * changes nothing Tailwind already does.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { compile } from "@tailwindcss/node";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const SRC = path.resolve("src");
const INDEX_CSS = readFileSync(path.join(SRC, "index.css"), "utf8");

/* The set, as the rules define it. */
const SMALL = [
  "micro-1",
  "micro-2",
  "step-1",
  "step-2",
  "step-3",
  "step-4",
  "step-5",
  "step-6",
  "step-7",
  "step-8",
];
const SECTION = ["section-small", "section-medium", "section-large"];
const KEYS = [
  ...SMALL,
  "gutter",
  "page-margin",
  ...SECTION,
  "section-nav-overlap",
];
const FAMILIES: { prefix: string; props: string[]; accepts: string[] }[] = [
  { prefix: "p", props: ["padding"], accepts: [...SMALL, "gutter"] },
  {
    prefix: "px",
    props: ["padding-inline"],
    accepts: [...SMALL, "gutter", "page-margin"],
  },
  {
    prefix: "py",
    props: ["padding-block"],
    accepts: [...SMALL, "gutter", ...SECTION],
  },
  {
    prefix: "pt",
    props: ["padding-top"],
    accepts: [...SMALL, ...SECTION, "section-nav-overlap"],
  },
  {
    prefix: "pb",
    props: ["padding-bottom"],
    accepts: [...SMALL, ...SECTION],
  },
  {
    prefix: "pl",
    props: ["padding-left"],
    accepts: [...SMALL, "page-margin"],
  },
  {
    prefix: "pr",
    props: ["padding-right"],
    accepts: [...SMALL, "page-margin"],
  },
  { prefix: "m", props: ["margin"], accepts: SMALL },
  { prefix: "mx", props: ["margin-inline"], accepts: SMALL },
  { prefix: "my", props: ["margin-block"], accepts: SMALL },
  { prefix: "mt", props: ["margin-top"], accepts: [...SMALL, "gutter"] },
  { prefix: "mb", props: ["margin-bottom"], accepts: [...SMALL, "gutter"] },
  { prefix: "ml", props: ["margin-left"], accepts: SMALL },
  { prefix: "mr", props: ["margin-right"], accepts: SMALL },
  { prefix: "gap", props: ["gap"], accepts: [...SMALL, "gutter", ...SECTION] },
  { prefix: "gap-x", props: ["column-gap"], accepts: [...SMALL, "gutter"] },
  {
    prefix: "gap-y",
    props: ["row-gap"],
    accepts: [...SMALL, "gutter", ...SECTION],
  },
];
const CLASSES = FAMILIES.flatMap((f) =>
  f.accepts.map((key) => ({ cls: `${f.prefix}-${key}`, key, props: f.props })),
);

/** index.css with the spacing set removed: its theme block and utilities. */
function withoutSet(css: string): string {
  const prefixes = FAMILIES.map((f) => f.prefix).join("|");
  return css
    .replace(/@theme static \{[^}]*--space-[^}]*\}/, "")
    .replace(
      new RegExp(`@utility (${prefixes})-(${KEYS.join("|")}) \\{[^}]*\\}`, "g"),
      "",
    );
}

type Compiled = Awaited<ReturnType<typeof compile>>;

/** The rule Tailwind generates for one class, or "" if the class doesn't exist. */
function ruleOf(c: Compiled, cls: string): string {
  const css = c.build([cls]);
  const esc = cls.replace(/[.:/[\]()%#,]/g, (m) => "\\" + m);
  const at = css.indexOf("." + esc + " {");
  if (at < 0) return "";
  return css
    .slice(at, css.indexOf("}", at) + 1)
    .replace(/\s+/g, " ")
    .trim();
}

/** Every Tailwind spacing class src/ uses, excluding the set's own. */
function spacingClassesInSrc(): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.tsx?$/.test(name) && !/\.test\./.test(name)) files.push(full);
    }
  };
  walk(SRC);
  const found = new Set<string>();
  const re =
    /(?<![\w-])-?(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y)-(?:\d+(?:\.\d+)?|px|auto|\[[^\]\s]+\])(?![\w-])/g;
  for (const f of files) {
    for (const m of readFileSync(f, "utf8").match(re) ?? []) found.add(m);
  }
  return [...found];
}

let withSet: Compiled;
let plain: Compiled;

beforeAll(async () => {
  const opts = { base: SRC, onDependency() {} };
  withSet = await compile(INDEX_CSS, opts);
  plain = await compile(withoutSet(INDEX_CSS), opts);
}, 60_000);

describe("spacing set naming rules", () => {
  it("1. every set class compiles to exactly its own declaration", () => {
    const bad = CLASSES.filter(({ cls, key, props }) => {
      const want = `.${cls} { ${props.map((p) => `${p}: var(--space-${key});`).join(" ")} }`;
      return ruleOf(withSet, cls) !== want;
    }).map((c) => c.cls);
    expect(bad).toEqual([]);
    expect(CLASSES).toHaveLength(197);
  });

  it("2. no set class already means something in plain Tailwind", () => {
    expect(CLASSES.filter(({ cls }) => ruleOf(plain, cls))).toEqual([]);
  });

  it("3. Tailwind's own spacing classes compile exactly as before", () => {
    const used = spacingClassesInSrc();
    const nums = [
      "0",
      "px",
      "0.5",
      "1",
      "1.5",
      "2",
      "2.5",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "10",
      "12",
      "14",
      "16",
      "20",
      "24",
      "32",
      "auto",
      "full",
    ];
    const builtinFamilies = [
      ...FAMILIES.map((f) => f.prefix),
      "space-x",
      "space-y",
      "w",
      "h",
      "size",
      "inset",
      "top",
      "scroll-mt",
      "translate-x",
      "max-w",
      "min-h",
    ];
    const candidates = [
      ...used.flatMap((c) => ["", "md:", "lg:", "hover:"].map((v) => v + c)),
      ...builtinFamilies.flatMap((f) => nums.map((n) => `${f}-${n}`)),
    ];
    expect(
      candidates.filter((c) => ruleOf(plain, c) !== ruleOf(withSet, c)),
    ).toEqual([]);
  });

  it("4. combinations the rules forbid don't exist", () => {
    const forbidden = FAMILIES.flatMap((f) =>
      KEYS.filter((k) => !f.accepts.includes(k)).map((k) => `${f.prefix}-${k}`),
    );
    expect(forbidden).toHaveLength(75);
    expect(forbidden.filter((c) => ruleOf(withSet, c))).toEqual([]);
  });

  it("5. the tokens don't spill into width, height, position or space-y", () => {
    const spill = KEYS.flatMap((k) =>
      [
        "w",
        "h",
        "size",
        "inset",
        "top",
        "translate-x",
        "max-w",
        "space-y",
        "scroll-mt",
      ].map((f) => `${f}-${k}`),
    );
    expect(spill.filter((c) => ruleOf(withSet, c))).toEqual([]);
  });

  it("6. keys start with a word and use no Tailwind size word or keyword", () => {
    const reserved = [
      "xs",
      "sm",
      "md",
      "lg",
      "xl",
      "px",
      "full",
      "auto",
      "screen",
      "min",
      "max",
      "fit",
      "x",
      "y",
      "s",
      "e",
      "dvh",
      "svh",
      "lvh",
      "dvw",
      "svw",
      "lvw",
      "lh",
    ];
    const bad = KEYS.filter(
      (k) =>
        /^\d/.test(k) ||
        k.split("-").some((p) => reserved.includes(p) || /^\d*x[sl]$/.test(p)),
    );
    expect(bad).toEqual([]);
  });

  it("7. breakpoint variants work", () => {
    expect(withSet.build(["md:py-section-medium"])).toContain(
      "padding-block: var(--space-section-medium)",
    );
  });

  it("8. there are no negative set classes", () => {
    expect(ruleOf(withSet, "-mt-step-1")).toBe("");
  });
});
