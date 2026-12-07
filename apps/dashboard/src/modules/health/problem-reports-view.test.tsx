import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { control, change, text, tree } from "../server-settings/forms.fixture.js";
import type { BundleStatus, ProblemReportsState } from "./problem-reports-controller.js";
import { problemReportsMessages } from "./problem-reports-messages.js";
import { ProblemReportsView } from "./problem-reports-view.js";
import { problemList, REPORT_ID } from "./problem-reports.fixture.js";

const actions = () => ({
  selectDay: vi.fn(),
  setMessage: vi.fn(),
  refresh: vi.fn(),
  downloadReport: vi.fn(),
  downloadBundle: vi.fn(),
});
const view = (
  state: ProblemReportsState,
  options: {
    locale?: "es" | "en" | "eu";
    bundle?: BundleStatus;
    handlers?: ReturnType<typeof actions>;
    day?: string | undefined;
  } = {},
) => (
  <ProblemReportsView
    locale={options.locale ?? "en"}
    state={state}
    day={"day" in options ? options.day : "2026-12-06"}
    message="Hola"
    bundle={options.bundle ?? "idle"}
    actions={options.handlers ?? actions()}
  />
);
const ready = { status: "ready", response: problemList } as const;
// Messages hold apostrophes, which React escapes.
const markup = (node: ReactElement) => renderToStaticMarkup(node).replaceAll("&#x27;", "'");

describe("problem reports view", () => {
  it("shows nothing to someone who does not administer the server", () => {
    expect(markup(view({ status: "hidden" }))).toBe("");
  });

  it.each(["es", "en", "eu"] as const)("lists a day's reports in %s", (locale) => {
    const m = problemReportsMessages(locale);
    const html = markup(view(ready, { locale }));
    for (const value of [
      `<h2>${m.title}</h2>`,
      `<p>${m.note}</p>`,
      m.zone.replace("{zone}", "Europe/Madrid"),
      `<th scope="col">${m.received}</th>`,
      `<th scope="col">${m.student}</th>`,
      `<th scope="col">${m.message}</th>`,
      `<th scope="col">${m.version}</th>`,
      `<th scope="col">${m.platform}</th>`,
      `<th scope="col">${m.downloadOne}</th>`,
      "<td>Ana</td>",
      "<td>No arranca</td>",
      "<td>0.1.0-preview.53</td>",
      "<td>win32-x64</td>",
      `<td>${m.unidentified}</td>`,
      `<td>${m.noMessage}</td>`,
      "<td>—</td><td>—</td>",
      'dateTime="2026-12-06T10:00:00.000Z"',
      `<h3>${m.bundleTitle}</h3>`,
      `<p>${m.bundleNote}</p>`,
      'maxLength="16384"',
      ">Hola</textarea>",
      `<button type="submit">${m.download}</button>`,
      `<button type="submit">${m.refresh}</button>`,
      'value="2026-12-06"',
      'aria-live="polite"',
    ])
      expect(html).toContain(value);
    expect(html).not.toContain(m.empty);
    expect(html).not.toContain('<p role="status">');
    expect(html).toContain(
      new Intl.DateTimeFormat(locale, { timeStyle: "medium" }).format(
        new Date("2026-12-06T10:00:00.000Z"),
      ),
    );
    expect(html).not.toContain('role="alert"');
  });

  it("marks a message preview that the full report continues", () => {
    const [first] = problemList.reports;
    const response = {
      ...problemList,
      reports: [{ ...first, message: "Empieza", messageTruncated: true }],
    } as typeof problemList;
    expect(markup(view({ status: "ready", response }))).toContain("<td>Empieza…</td>");
  });

  it("says when the day has no report, is loading or failed", () => {
    const m = problemReportsMessages("en");
    const empty = markup(view({ status: "ready", response: { ...problemList, reports: [] } }));
    expect(empty).toContain(`<p>${m.empty}</p>`);
    expect(empty).not.toContain("<table>");
    expect(markup(view({ status: "loading" }))).toContain(`<p>${m.loading}</p>`);
    const failed = markup(view({ status: "error" }));
    expect(failed).toContain(`<p>${m.error}</p>`);
    expect(failed).not.toContain("<table>");
  });

  it.each([
    ["busy", "status", true],
    ["done", "status", false],
    ["failed", "alert", false],
    ["conflict", "alert", false],
  ] as const)("reports a %s bundle as %s", (bundle, role, disabled) => {
    const m = problemReportsMessages("en");
    const html = markup(view(ready, { bundle }));
    expect(html).toContain(`<p role="${role}">${m[bundle]}</p>`);
    expect(html.includes(`<button type="submit" disabled="">${m.download}</button>`)).toBe(
      disabled,
    );
  });

  it("passes every action on", () => {
    const handlers = actions();
    const nodes = tree(view(ready, { handlers }));
    change(control(nodes, "Day"), { value: "2026-12-05" });
    expect(handlers.selectDay).toHaveBeenCalledWith("2026-12-05");
    const textarea = nodes.find((node) => node.type === "textarea")?.props as {
      onChange: (event: object) => void;
    };
    textarea.onChange({ currentTarget: { value: "Nuevo" } });
    expect(handlers.setMessage).toHaveBeenCalledWith("Nuevo");
    const [days, bundle] = nodes.filter((node) => node.type === "form");
    for (const form of [days, bundle]) {
      const preventDefault = vi.fn();
      (form?.props.onSubmit as (event: object) => void)({ preventDefault });
      expect(preventDefault).toHaveBeenCalledOnce();
    }
    expect(handlers.refresh).toHaveBeenCalledOnce();
    expect(handlers.downloadBundle).toHaveBeenCalledOnce();
    const buttons = nodes.filter(
      (node) => node.type === "button" && text(node) === "Download" && node.props.onClick,
    );
    expect(buttons).toHaveLength(2);
    (buttons[0]?.props.onClick as () => void)();
    expect(handlers.downloadReport).toHaveBeenCalledWith(REPORT_ID);
    expect(control(nodes, "Day")).toMatchObject({ type: "date", required: true });
    expect(control(tree(view(ready, { day: undefined })), "Day")).toMatchObject({ value: "" });
    expect(control(nodes, "Day")).toMatchObject({ value: "2026-12-06" });
  });
});
