import { useEffect, useId, useReducer, useRef, useState } from "react";
import {
  Link,
  useFetcher,
  useFetchers,
  useNavigation,
  useRevalidator,
} from "react-router";
import { Dialog, DialogPortal } from "~/components/layout/dialog";
import { Button } from "~/components/shared/button";
import { useInterval } from "~/hooks/use-interval";
import type { ImageActivity } from "~/modules/ioio-staff/bulk-image-progress.server";
import type { readBulkImageStatus } from "~/modules/ioio-staff/bulk-image-queue.server";

type Status = Awaited<ReturnType<typeof readBulkImageStatus>>;
type StatusResponse = { status?: Status; error?: string };
const STATUS_PATH = "/api/ioio/bulk-product-images";
const progressTrack =
  "appearance-none overflow-hidden rounded-full bg-gray-200 [&::-moz-progress-bar]:bg-primary-600 [&::-webkit-progress-bar]:bg-gray-200 [&::-webkit-progress-value]:bg-primary-600";

const phases: Record<ImageActivity["phase"], string> = {
  searching: "Searching",
  validating: "Validating product or image",
  downloading: "Downloading image",
  saving: "Saving image",
};

async function readStatus(response: Response): Promise<Status> {
  const result = (await response.json()) as StatusResponse;
  if (!response.ok || !result.status)
    throw new Error(
      result.error ?? "Image discovery is temporarily unavailable."
    );
  return result.status;
}

type DiscoveryIntent = "start" | "cancel";
type DiscoveryState = {
  status?: Status;
  pending?: DiscoveryIntent;
  error?: string;
};
type DiscoveryEvent =
  | { type: "poll"; result: StatusResponse | undefined }
  | { type: "submit"; intent: DiscoveryIntent }
  | { type: "success"; status: Status }
  | { type: "failure"; error: string };

function updateDiscovery(
  state: DiscoveryState,
  event: DiscoveryEvent
): DiscoveryState {
  switch (event.type) {
    case "poll":
      if (state.pending || !event.result) return state;
      return event.result.status
        ? { status: event.result.status }
        : { ...state, error: "Could not check discovery progress. Retrying…" };
    case "submit":
      return { status: state.status, pending: event.intent };
    case "success":
      return { status: event.status };
    case "failure":
      return { status: state.status, error: event.error };
  }
}

export function FindMissingImages() {
  const [view, setView] = useState<"summary" | "details" | "missing">(
    "summary"
  );
  const open = view !== "summary";
  const showMissing = view === "missing";
  const [{ status, pending, error }, dispatch] = useReducer(
    updateDiscovery,
    {}
  );
  const pollKey = `bulk-image-progress-${useId()}`;
  const {
    data: polledStatus,
    load,
    state: pollState,
  } = useFetcher<StatusResponse>({ key: pollKey });
  const lastRefreshed = useRef<string | undefined>(undefined);
  const firstStatus = useRef(true);
  const { revalidate, state: revalidation } = useRevalidator();
  const navigation = useNavigation();
  const fetchers = useFetchers();
  const inventoryIdle =
    navigation.state === "idle" &&
    revalidation === "idle" &&
    fetchers.every(
      (fetcher) => fetcher.key === pollKey || fetcher.state === "idle"
    );
  const active = status?.run?.status === "RUNNING";
  const runId = status?.run?.id;
  const savedImages = status?.savedImages ?? 0;
  const url = STATUS_PATH + (view === "details" ? "" : `?${view}`);

  useEffect(() => {
    if (!pending) void load(url);
  }, [load, pending, url]);

  useInterval(
    () => {
      if (pollState === "idle" && !pending) void load(url);
    },
    active || open ? 4 : 16
  );

  useEffect(() => {
    dispatch({ type: "poll", result: polledStatus });
  }, [polledStatus]);

  useEffect(() => {
    if (!status || !runId) return;
    const version = `${runId}:${savedImages}`;
    if (firstStatus.current) {
      firstStatus.current = false;
      // The inventory loader already included images from prior completed runs.
      if (!active || savedImages === 0) lastRefreshed.current = version;
    }
    if (savedImages > 0 && lastRefreshed.current !== version && inventoryIdle) {
      lastRefreshed.current = version;
      void revalidate();
    }
  }, [active, inventoryIdle, revalidate, runId, savedImages, status]);

  function openDialog() {
    setView("details");
  }

  function continueInBackground() {
    setView("summary");
  }

  async function submit(intent: DiscoveryIntent) {
    dispatch({ type: "submit", intent });
    try {
      const body = new URLSearchParams({ intent });
      if (intent === "cancel" && runId) body.set("runId", runId);
      if (showMissing) body.set("missing", "1");
      // A mutation is independent of the dialog and carries no UI abort signal.
      const response = await fetch(STATUS_PATH, {
        method: "POST",
        body,
        keepalive: true,
      });
      dispatch({ type: "success", status: await readStatus(response) });
    } catch (cause) {
      dispatch({
        type: "failure",
        error:
          cause instanceof Error
            ? cause.message
            : "Could not update discovery.",
      });
    }
  }

  return (
    <>
      <Button type="button" variant="secondary" size="sm" onClick={openDialog}>
        Find missing images
      </Button>
      {active && status && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={openDialog}
          aria-label={`Open image discovery progress. ${status.completed} of ${status.total} products processed`}
        >
          <span className="flex items-center gap-2 whitespace-nowrap">
            <progress
              aria-hidden="true"
              className={`h-1.5 w-10 ${progressTrack}`}
              max={Math.max(status.total, 1)}
              value={status.completed}
            />
            {status.completed}/{status.total}
          </span>
        </Button>
      )}
      <DialogPortal>
        <Dialog
          title="Find missing images"
          open={open}
          onClose={continueInBackground}
          className="inset-x-0 !mx-auto !h-auto max-h-[85dvh] !w-[calc(100%-2rem)] max-w-lg overflow-hidden rounded-lg bg-white !pb-0 md:py-0 [&>div]:!h-auto"
          headerClassName="items-center border-b border-gray-200 text-lg font-semibold"
        >
          <div className="flex max-h-[70dvh] flex-col">
            <div className="space-y-4 overflow-auto p-5">
              {error && (
                <p role="alert" className="text-sm text-error-600">
                  {error}
                </p>
              )}
              {!status || (!active && !status.details && status.run) ? (
                <p role="status" className="text-sm text-gray-600">
                  Checking inventory…
                </p>
              ) : null}
              {status && (
                <>
                  {!active && (
                    <p className="text-sm text-gray-700">
                      <strong>{status.missingCount.toLocaleString()}</strong>{" "}
                      {status.missingCount === 1
                        ? "unique product is"
                        : "unique products are"}{" "}
                      missing images.
                    </p>
                  )}
                  {status.run && <DiscoveryProgress status={status} />}
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    aria-expanded={showMissing}
                    onClick={() => setView(showMissing ? "details" : "missing")}
                  >
                    {showMissing
                      ? "Hide missing products"
                      : "View missing products"}
                  </Button>
                  {showMissing && (
                    <MissingProducts products={status.missingProducts} />
                  )}
                </>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-gray-200 px-5 py-3">
              {active || pending === "start" ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="link"
                    disabled={!active || Boolean(pending)}
                    onClick={() => void submit("cancel")}
                  >
                    Stop discovery
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    onClick={continueInBackground}
                  >
                    Continue in background
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="primary"
                  className="ml-auto"
                  disabled={Boolean(pending) || !status?.missingCount}
                  onClick={() => void submit("start")}
                >
                  Start image discovery
                </Button>
              )}
            </div>
          </div>
        </Dialog>
      </DialogPortal>
    </>
  );
}

function DiscoveryProgress({ status }: { status: Status }) {
  const active = status.run?.status === "RUNNING";
  const stopped = status.run?.status === "CANCELLED";
  const details = status.details;
  return (
    <div className="space-y-4">
      <section className="space-y-2" aria-label="Discovery totals">
        <p className="flex justify-between gap-4 text-sm font-medium">
          <span>
            {active
              ? "Discovery in progress"
              : stopped
              ? "Discovery stopped"
              : "Discovery complete"}
          </span>
          <span className="whitespace-nowrap tabular-nums">
            {status.completed} of {status.total}
          </span>
        </p>
        <progress
          aria-label="Image discovery progress"
          max={Math.max(status.total, 1)}
          value={status.completed}
          className={`block h-2 w-full ${progressTrack}`}
        />
        <dl className="grid grid-cols-3 gap-2 text-sm">
          <div>
            <dt>Images saved</dt>
            <dd className="font-semibold tabular-nums">{status.savedImages}</dd>
          </div>
          <div>
            <dt>Unresolved</dt>
            <dd className="font-semibold tabular-nums">{status.unresolved}</dd>
          </div>
          <div>
            <dt>Remaining</dt>
            <dd className="font-semibold tabular-nums">{status.remaining}</dd>
          </div>
        </dl>
        {stopped && status.stopped > 0 && (
          <p className="text-sm text-gray-600">
            {status.stopped} products left unfinished.
          </p>
        )}
      </section>
      {active && (
        <section>
          <h3 className="text-sm font-semibold">Now processing</h3>
          {details?.working.length ? (
            <ul className="mt-1 space-y-1">
              {details.working.map(({ id, title, activity }) => (
                <li
                  key={id}
                  className="flex flex-wrap justify-between gap-x-3 text-sm"
                >
                  <span>{title}</span>
                  <span className="text-gray-600">
                    {activity ? phases[activity.phase] : "Preparing"}
                    {activity?.phase === "searching" &&
                    activity.provider === "claude"
                      ? " with Claude"
                      : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-sm text-gray-600">
              Waiting for the next product.
            </p>
          )}
        </section>
      )}
      {details?.successes.length ? (
        <section>
          <h3 className="text-sm font-semibold">Recently saved</h3>
          <ul className="mt-2 grid grid-cols-2 gap-2">
            {details.successes.map((item) => (
              <li key={item.id}>
                <Link
                  to={`/assets/${item.assetId}`}
                  className="flex items-center gap-2 rounded-md border border-gray-200 p-1.5 text-sm text-primary-700 hover:underline"
                >
                  <img
                    src={item.thumbnail}
                    alt=""
                    width={36}
                    height={36}
                    className="size-9 shrink-0 rounded bg-gray-50 object-contain"
                  />
                  <span className="line-clamp-2">{item.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {details?.failures.length ? (
        <section>
          <h3 className="text-sm font-semibold">Recently unresolved</h3>
          <ul className="mt-1 divide-y divide-gray-100 text-sm">
            {details.failures.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap justify-between gap-x-3 py-1"
              >
                <span>{item.title}</span>
                <span className="text-gray-600">{item.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function MissingProducts({
  products,
}: {
  products: Status["missingProducts"];
}) {
  if (!products?.length)
    return (
      <p className="text-sm text-gray-600">
        {products ? "No products are missing images." : "Loading products…"}
      </p>
    );
  return (
    <ul className="max-h-44 divide-y overflow-auto rounded-md border border-gray-200">
      {products.map((product) => (
        <li key={product.key}>
          <Link
            className="block p-2 text-sm text-primary-700 hover:underline"
            to={`/assets/${product.assetId}`}
          >
            {product.title}
          </Link>
          {product.referenceUrl ? (
            <a
              className="block px-2 pb-2 text-sm text-primary-700 hover:underline"
              href={product.referenceUrl}
              target="_blank"
              rel="noreferrer"
            >
              Product reference
            </a>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
