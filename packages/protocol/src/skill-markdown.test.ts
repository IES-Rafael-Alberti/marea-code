import { expect, it } from "vitest";
import { SkillFrontmatterSchema } from "./skill-markdown.js";
it("shares the full Markdown frontmatter contract, including optional criterion levels", () => {
  const minimal = { name: "testing", description: "Practice" };
  expect(SkillFrontmatterSchema.parse(minimal)).toEqual(minimal);
  const criterion = {
    codigo: "RA1",
    enunciado: "Tests boundaries",
    niveles: ["Guided", "Supported", "Independent", "Novel"],
  };
  const full = {
    ...minimal,
    license: "MIT",
    compatibility: "Marea Code",
    metadata: { title: "Testing" },
    criterios: [criterion],
  };
  expect(SkillFrontmatterSchema.parse(full)).toEqual(full);
  expect(
    SkillFrontmatterSchema.parse({ ...minimal, criterios: [{ codigo: "local-1" }] }).criterios,
  ).toEqual([{ codigo: "local-1", enunciado: "" }]);
  for (const patch of [
    { description: " " },
    { description: "a".repeat(1025) },
    { extra: true },
    { compatibility: "a".repeat(501) },
    { metadata: { title: 42 } },
    { criterios: Array.from({ length: 65 }, () => criterion) },
  ])
    expect(SkillFrontmatterSchema.safeParse({ ...minimal, ...patch }).success).toBe(false);
  for (const patch of [
    { codigo: " " },
    { codigo: "x".repeat(65) },
    { codigo: "a\tb" },
    { enunciado: "a\nb" },
    { enunciado: "a".repeat(1025) },
    { niveles: [] },
    { niveles: Array.from({ length: 257 }, () => "a") },
    { niveles: ["a", "b", "c", " "] },
    { niveles: ["a", "b", "c", "d\te"] },
    { niveles: ["a", "b", "c", "d".repeat(1025)] },
  ])
    expect(
      SkillFrontmatterSchema.safeParse({ ...minimal, criterios: [{ ...criterion, ...patch }] })
        .success,
    ).toBe(false);
});
it.each([1, 3, 6, 256])("accepts a criterion with %i levels", (count) => {
  const niveles = Array.from({ length: count }, (_, index) => `Level ${String(index + 1)}`);
  expect(
    SkillFrontmatterSchema.parse({
      name: "testing",
      description: "Practice",
      criterios: [{ codigo: "local", niveles }],
    }).criterios?.[0]?.niveles,
  ).toEqual(niveles);
});
it("trims criterion statements and identifies disallowed control characters precisely", () => {
  const base = { name: "testing", description: "Practice" };
  expect(
    SkillFrontmatterSchema.parse({
      ...base,
      criterios: [{ codigo: " local ", enunciado: " statement " }],
    }).criterios,
  ).toEqual([{ codigo: "local", enunciado: "statement" }]);
  for (const criterion of [
    { codigo: "x\ty" },
    { codigo: "x", enunciado: "a\tb" },
    { codigo: "x", niveles: ["a", "b", "c", "d\te"] },
  ]) {
    const result = SkillFrontmatterSchema.safeParse({ ...base, criterios: [criterion] });
    expect(result.success).toBe(false);
    if (result.success) throw new Error("invalid fixture");
    expect(result.error.issues[0]?.message).toBe("Control characters are not allowed.");
  }
});
