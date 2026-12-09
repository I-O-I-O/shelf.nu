import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createRoutesStub, Link, useLoaderData } from "react-router";
import { expect, it, vi } from "vitest";
import { FindMissingImages } from "./find-missing-images";

function click(element: HTMLElement) {
  return act(() => {
    fireEvent.click(element);
    return Promise.resolve();
  });
}

it("polls counts in the background, refreshes inventory, and recovers after navigation", async () => {
  // why: advance the production polling cadence without waiting on wall-clock time.
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  let savedImages = 0;
  const queries: string[] = [];
  // why: mutations use a keepalive browser request. No POST should be sent when dismissing.
  const mutate = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(Response.json({}));
  function inventoryLoader() {
    return {
      image: savedImages ? "Inventory image available" : "Image missing",
    };
  }
  function Inventory() {
    const { image } = useLoaderData<typeof inventoryLoader>();
    return (
      <>
        <FindMissingImages />
        <p>{image}</p>
        <Link to="/other">Leave inventory</Link>
      </>
    );
  }
  const Routes = createRoutesStub([
    { path: "/", Component: Inventory, loader: inventoryLoader },
    {
      path: "/other",
      Component: () => <Link to="/">Return to inventory</Link>,
    },
    {
      path: "/api/ioio/bulk-product-images",
      loader: ({ request }) => {
        const { search } = new URL(request.url);
        queries.push(search);
        return {
          status: {
            run: { id: "run", status: "RUNNING" },
            total: 2,
            completed: savedImages,
            savedImages,
            unresolved: 0,
            remaining: 2 - savedImages,
            details: search
              ? null
              : {
                  working: [
                    {
                      id: "working",
                      title: "Test meter",
                      activity: { phase: "validating" },
                    },
                  ],
                  failures: [],
                  successes: savedImages
                    ? [
                        {
                          id: "saved",
                          title: "Arduino Nano",
                          assetId: "nano",
                          thumbnail: "/api/asset-image?assetId=nano",
                        },
                      ]
                    : [],
                },
          },
        };
      },
    },
  ]);

  try {
    await act(async () => {
      render(<Routes />);
      await Promise.resolve();
    });
    expect(
      await screen.findByRole("button", {
        name: /Open image discovery progress.*0 of 2/,
      })
    ).toBeVisible();
    expect(queries.at(-1)).toBe("?summary");

    await click(screen.getByRole("button", { name: "Find missing images" }));
    expect(
      await screen.findByText("Validating product or image")
    ).toBeVisible();
    expect(queries.at(-1)).toBe("");

    await click(screen.getByRole("button", { name: "Continue in background" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(queries.at(-1)).toBe("?summary");

    savedImages = 1;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(await screen.findByText("Inventory image available")).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: /Open image discovery progress.*1 of 2/,
      })
    ).toBeVisible();
    expect(queries.at(-1)).toBe("?summary");

    await click(
      screen.getByRole("button", { name: /Open image discovery progress/ })
    );
    expect(await screen.findByText("Arduino Nano")).toBeVisible();
    expect(screen.getByRole("dialog").querySelector("img")).toHaveAttribute(
      "src",
      "/api/asset-image?assetId=nano"
    );

    await click(screen.getByRole("button", { name: "Continue in background" }));
    await click(screen.getByRole("link", { name: "Leave inventory" }));
    const returnLink = await screen.findByRole("link", {
      name: "Return to inventory",
    });
    savedImages = 2;
    await click(returnLink);
    expect(
      await screen.findByRole("button", {
        name: /Open image discovery progress.*2 of 2/,
      })
    ).toBeVisible();
    expect(queries.at(-1)).toBe("?summary");
    expect(mutate).not.toHaveBeenCalled();
  } finally {
    cleanup();
    mutate.mockRestore();
    vi.useRealTimers();
  }
});
