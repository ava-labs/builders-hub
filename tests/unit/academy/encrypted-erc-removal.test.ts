import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// next.config.mjs wraps its config in fumadocs-mdx's createMDX; the redirects are plain data under it.
vi.mock("fumadocs-mdx/next", () => ({ createMDX: () => (config: unknown) => config }));

import nextConfig from "@/next.config.mjs";
import quizData from "@/components/quizzes/data";
import courses, { getCourseConfig } from "@/content/courses";
import { ACADEMY_COURSES } from "@/components/academy/learning-path-configs/academy.config";
import { CATEGORY_ORDER, TOOLS } from "@/components/toolbox/console/toolbox/tools";
import { consoleFlows } from "@/components/console/console-flows";
import { OFFCHAIN_ACTIONS } from "@/lib/blueprints/schema";
import { firstRedirect, type RedirectRule } from "./helpers/redirects";

const ROOT = process.cwd();
const TEAM1_COURSE = "/academy/team1/team1-advanced-technical-member";
const REMOVED_URLS = [
  "/academy/blockchain/encrypted-erc",
  `${TEAM1_COURSE}/08-encrypted-erc`,
  "/console/encrypted-erc",
  "/integrations/encrypted-erc",
];
const redirects = (await nextConfig.redirects!()) as RedirectRule[];
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [join(dir, name)]));

describe("Encrypted ERC redirects", () => {
  it.each([
    ["/academy/blockchain/encrypted-erc", "/academy"],
    ["/academy/blockchain/encrypted-erc/03-encrypted-tokens/01-privacity-eerc", "/academy"],
    ["/academy/encrypted-erc", "/academy"],
    ["/academy/encrypted-erc/certificate", "/academy"],
    [`${TEAM1_COURSE}/08-encrypted-erc/08-encrypted-erc`, TEAM1_COURSE],
    ["/console/encrypted-erc", "/console"],
    ["/console/encrypted-erc/deploy/finalize", "/console"],
    ["/integrations/encrypted-erc", "/integrations"],
  ])("%s answers a 308 to %s", (path, destination) => {
    expect(firstRedirect(redirects, path)).toMatchObject({ destination, permanent: true });
  });

  it("points no redirect into a removed page", () => {
    const intoRemoved = redirects.filter((rule) => REMOVED_URLS.some((url) => rule.destination.startsWith(url)));
    expect(intoRemoved.map((rule) => rule.source)).toEqual([]);
  });
});

describe("Encrypted ERC removal", () => {
  it("deletes the course, its Team1 chapter, its quiz and its integration page", () => {
    for (const path of [
      "content/academy/blockchain/encrypted-erc",
      "content/academy/team1/team1-advanced-technical-member/08-encrypted-erc",
      "components/quizzes/data/courses/encrypted-erc.json",
      "content/integrations/encrypted-erc.mdx",
    ]) {
      expect(existsSync(join(ROOT, path)), path).toBe(false);
    }
    expect(JSON.parse(read("content/academy/blockchain/meta.json")).pages).not.toContain("encrypted-erc");
  });

  it("keeps the course out of the programme, the quizzes and the certificates", () => {
    expect(ACADEMY_COURSES.map((course) => course.id)).not.toContain("encrypted-erc");
    expect(Object.keys(quizData.courses)).not.toContain("encrypted-erc");
    expect(getCourseConfig()["encrypted-erc"]).toBeUndefined();
    expect([...courses.official, ...courses.official_featured].map((course) => course.slug)).not.toContain(
      "encrypted-erc",
    );
  });

  it("drops the Team1 chapter's questions", () => {
    const chapters = quizData.courses["team1-advanced-technical-member"].quizzes.map((id) => quizData.quizzes[id].chapter);
    expect(chapters.filter((chapter) => /encrypted erc/i.test(chapter ?? ""))).toEqual([]);
  });

  it("deletes the Console tools and every link to them", () => {
    expect(existsSync(join(ROOT, "app/console/encrypted-erc"))).toBe(false);
    expect(TOOLS.filter((tool) => tool.path.startsWith("/console/encrypted-erc")).map((tool) => tool.name)).toEqual([]);
    expect(CATEGORY_ORDER).not.toContain("Encrypted ERC");
    expect(Object.keys(consoleFlows).filter((key) => key.startsWith("encrypted-erc"))).toEqual([]);
    for (const file of ["app/console/page.tsx", "components/console/console-sidebar.tsx", "hooks/useFavoriteTools.ts"]) {
      expect(read(file), file).not.toContain("/console/encrypted-erc");
    }
  });

  it("takes Encrypted ERC out of Studio: blueprints, agent skill, step actions and app runtime", () => {
    for (const path of [
      "blueprints/eerc-private-token",
      "blueprints/eerc-private-usdc",
      "blueprints/_shared/skills/eerc",
      "components/studio/eerc-runner.ts",
      "templates/studio-web/lib/studio-eerc.ts",
      "lib/eerc",
    ]) {
      expect(existsSync(join(ROOT, path)), path).toBe(false);
    }
    expect(OFFCHAIN_ACTIONS.filter((action) => action.startsWith("eerc."))).toEqual([]);
    expect(read("server/services/studio/agent/context.ts")).not.toMatch(/'eerc'/);
    expect(read("templates/studio-web/lib/studio-react.ts")).not.toMatch(/\buseEERC\b/);
  });

  it("leaves no Studio blueprint, skill or agent doc that names it", () => {
    const docs = files(join(ROOT, "blueprints")).filter(
      (file) => /\.(md|json)$/.test(file) && !/\/(lib|node_modules|out|cache)\//.test(file),
    );
    const naming = docs
      .filter((file) => /\beerc\b|useEERC|encrypted[- ]?erc/i.test(readFileSync(file, "utf8")))
      .map((file) => file.slice(ROOT.length + 1));
    expect(naming).toEqual([]);
  });

  it("leaves no Academy page or integration that names it", () => {
    const naming = [...files(join(ROOT, "content/academy")), ...files(join(ROOT, "content/integrations"))]
      .filter((file) => /\.mdx?$/.test(file) && /\beerc\b|encrypted[- ]?erc/i.test(readFileSync(file, "utf8")))
      .map((file) => file.slice(ROOT.length + 1));
    expect(naming).toEqual([]);
  });
});
