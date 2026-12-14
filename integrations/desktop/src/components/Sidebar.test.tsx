// @vitest-environment jsdom
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import html from "../../index.html?raw";
import iconSource from "../../public/icons/modus-icon.svg?raw";
import darkLogo from "../../public/icons/modus-logo-dark.svg?raw";
import lightLogo from "../../public/icons/modus-logo-light.svg?raw";
import { cleanup, mount } from "../test-utils/mount";
import { Sidebar } from "./Sidebar";

vi.mock("../context/AppContext", () => ({
  useApp: () => ({ projects: [], skillGroups: [] }),
}));
vi.mock("../context/ThemeContext", () => ({
  useThemeContext: () => ({ resolvedTheme: "light" }),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(cleanup);

it("switches the full Modus logo by theme and keeps only the subtitle as text", () => {
  const sidebar = mount(<MemoryRouter><Sidebar /></MemoryRouter>);
  const light = sidebar.querySelector('img[src="/icons/modus-logo-light.svg"]');
  const dark = sidebar.querySelector('img[src="/icons/modus-logo-dark.svg"]');
  expect(light?.getAttribute("alt")).toBe("app.name");
  expect(light?.classList).toContain("dark:hidden");
  expect(light?.classList).not.toContain("hidden");
  expect(dark?.getAttribute("alt")).toBe("app.name");
  expect(dark?.classList).toContain("hidden");
  expect(dark?.classList).toContain("dark:block");
  expect(sidebar.textContent).toContain("nav.subtitle");
  expect(sidebar.textContent).not.toContain("app.name");
  expect(sidebar.querySelector('img[src="/icons/modus-icon.svg"]')).toBeNull();
});

it("keeps the standalone Modus icon as the favicon", () => {
  const page = new DOMParser().parseFromString(html, "text/html");
  expect(page.querySelector('link[rel="icon"]')?.getAttribute("href")).toBe("/icons/modus-icon.svg");
});

it("ships valid SVGs for both logos and the favicon", () => {
  const parser = new DOMParser();
  for (const source of [lightLogo, darkLogo, iconSource]) {
    expect(parser.parseFromString(source, "image/svg+xml").documentElement.localName).toBe("svg");
  }
});
