import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import PageMeta from "./PageMeta";

const head = (selector: string): Element | null =>
  document.head.querySelector(selector);

function renderAt(path: string, element: React.ReactElement) {
  return render(<MemoryRouter initialEntries={[path]}>{element}</MemoryRouter>);
}

describe("PageMeta (#1206)", () => {
  it("sets the title, description, canonical address and preview tags", () => {
    renderAt(
      "/resources/faq?tab=x",
      <PageMeta
        title="FAQ"
        description="Common questions."
      />,
    );

    expect(document.title).toBe("FAQ | Transition Pathways Repository");
    expect(head('meta[name="description"]')).toHaveAttribute(
      "content",
      "Common questions.",
    );
    // Production origin, no query string.
    expect(head('link[rel="canonical"]')).toHaveAttribute(
      "href",
      "https://pathways.rmi.org/resources/faq",
    );
    expect(head('meta[property="og:title"]')).toHaveAttribute(
      "content",
      "FAQ | Transition Pathways Repository",
    );
    expect(head('meta[property="og:image"]')).toHaveAttribute(
      "content",
      "https://pathways.rmi.org/og-image.png",
    );
    expect(head('meta[name="twitter:card"]')).toHaveAttribute(
      "content",
      "summary_large_image",
    );
  });

  it("names no canonical address when told not to", () => {
    renderAt(
      "/no-such-page",
      <PageMeta
        title="Page not found"
        canonical={false}
      />,
    );
    expect(head('link[rel="canonical"]')).toBeNull();
  });

  it("removes its tags when the page unmounts", () => {
    const { unmount } = renderAt("/", <PageMeta />);
    expect(head('meta[name="description"]')).not.toBeNull();
    unmount();
    expect(head('meta[name="description"]')).toBeNull();
    expect(head('link[rel="canonical"]')).toBeNull();
  });
});
