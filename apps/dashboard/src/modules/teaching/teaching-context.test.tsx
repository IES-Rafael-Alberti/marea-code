import type { TeachingSettings } from "@marea/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { reviewElements } from "../evaluation/react-tree.fixture.js";
import { CompactionField, MaterialsNotice } from "./teaching-context.js";
import { teachingMessages } from "./teaching-messages.js";
import { teachingDraftFixture } from "./teaching-view.fixture.js";

const m = teachingMessages("es");

describe("compaction percentage", () => {
  it("offers 20% to 90% in steps of five, showing the 60% default until chosen", () => {
    const edit = vi.fn<(settings: TeachingSettings) => void>();
    const base = teachingDraftFixture();
    const elements = reviewElements(<CompactionField settings={base} messages={m} edit={edit} />);
    const select = elements.find((element) => element.type === "select");
    expect(select?.props.value).toBe(60);
    const options = elements.filter((element) => element.type === "option");
    expect(options.map((option) => option.props.value)).toEqual([
      20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90,
    ]);
    select?.props.onChange?.({ currentTarget: { value: "35" } });
    expect(edit).toHaveBeenCalledWith({ ...base, compactionPercent: 35 });
    const html = renderToStaticMarkup(
      <CompactionField settings={{ ...base, compactionPercent: 45 }} messages={m} edit={edit} />,
    );
    expect(html).toContain('<option value="45" selected="">45 %</option>');
    expect(html).toContain(m.compactionLabel);
    expect(html).toContain(m.compactionHelp);
  });
});

describe("materials notice", () => {
  const render = (tokens: number, locale = "es") =>
    renderToStaticMarkup(
      <MaterialsNotice
        materials={{ tokens, contextWindowTokens: 256_000 }}
        locale={locale}
        messages={teachingMessages(locale === "en" ? "en" : "es")}
      />,
    );

  it("shows tokens used against 25% of the context and warns only above it", () => {
    const within = render(64_000);
    expect(within).toContain(
      "ocupan unos 64.000 tokens; el aviso aparece a partir de 64.000 (el 25 % de los 256.000 tokens",
    );
    expect(within).not.toContain('role="alert"');
    const above = render(64_001);
    expect(above).toContain(`<p role="alert">${m.materialsWarning}</p>`);
    expect(render(70_000, "en")).toContain(
      "take about 70,000 tokens; the warning starts at 64,000 (25% of the model&#x27;s 256,000-token context).",
    );
  });

  it("warns prominently, without blocking, when the materials leave no room for any request", () => {
    const at = (tokens: number) =>
      renderToStaticMarkup(
        <MaterialsNotice
          materials={{ tokens, contextWindowTokens: 32_000 }}
          locale="es"
          messages={m}
        />,
      );
    expect(at(19_712)).toContain(m.materialsWarning);
    expect(at(19_712)).not.toContain(m.materialsTooLarge);
    expect(at(19_713)).toContain(
      `<p role="alert" class="teaching-materials-blocking"><strong>${m.materialsTooLarge}</strong></p>`,
    );
    expect(at(19_713)).not.toContain(m.materialsWarning);
    expect(m.materialsWarning).not.toMatch(/funcionar/u);
  });

  it("words the usage in Basque too", () => {
    expect(teachingMessages("eu").materialsUsage("1", "2", "3")).toBe(
      "Ikasgela honen argibideek eta trebetasunek 1 token inguru hartzen dituzte; abisua 2 tokenetik aurrera agertzen da (ereduaren 3 tokeneko testuinguruaren % 25).",
    );
  });

  it("shows nothing before the server reports the materials", () => {
    expect(
      renderToStaticMarkup(<MaterialsNotice materials={undefined} locale="es" messages={m} />),
    ).toBe("");
  });
});
