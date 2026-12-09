import { useState } from "react";
import { useFetcher } from "react-router";
import { Button } from "~/components/shared/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "~/components/shared/modal";
import type { ImportUndoPreview } from "~/modules/ioio-staff/import-undo";

type UndoResponse =
  | {
      error: null;
      kind: "import-undo-preview" | "import-undo-result";
      preview: ImportUndoPreview;
    }
  | { error: { message: string } };

export function UndoImport({
  operationId,
  filename,
  actionPath,
}: {
  operationId: string;
  filename: string;
  actionPath: string;
}) {
  const fetcher = useFetcher<UndoResponse>();
  const [open, setOpen] = useState(false);
  const processing = fetcher.state !== "idle";
  const response = processing ? null : fetcher.data;
  const preview = response?.error === null ? response.preview : null;
  const submit = (intent: string, confirmation?: string) =>
    void fetcher.submit(
      { intent, operationId, ...(confirmation ? { confirmation } : {}) },
      { method: "post", action: actionPath }
    );

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && processing) return;
        setOpen(next);
        if (next) submit("preview-undo-import");
      }}
    >
      <AlertDialogTrigger asChild>
        <Button
          type="button"
          variant="secondary"
          aria-label={`Undo import ${filename}`}
        >
          Undo import
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Undo import</AlertDialogTitle>
          <AlertDialogDescription>{filename}</AlertDialogDescription>
        </AlertDialogHeader>
        {processing ? (
          <p role="status" className="text-sm text-gray-600">
            {fetcher.formData?.get("intent") === "undo-import"
              ? "Reversing import…"
              : "Checking inventory and borrowing records…"}
          </p>
        ) : null}
        {response?.error ? (
          <p role="alert" className="text-sm text-error-700">
            {response.error.message}
          </p>
        ) : null}
        {preview?.alreadyReverted ? (
          <p role="status">Import reverted.</p>
        ) : null}
        {preview?.conflicts.length ? (
          <div role="alert" className="space-y-2 text-sm text-error-700">
            <p>This import could not be undone. No changes were made.</p>
            <ul className="max-h-52 list-disc space-y-1 overflow-y-auto pl-5">
              {preview.conflicts.map((reason, index) => (
                <li key={`${index}-${reason}`}>{reason}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {preview?.confirmation ? (
          <div className="space-y-2 text-sm text-gray-700">
            <p>
              These changes will be reversed together. The original import
              record will remain in history.
            </p>
            <ul className="max-h-52 list-disc space-y-1 overflow-y-auto pl-5">
              {preview.changes.map((change) => (
                <li key={`${change.assetId}-${change.kind}`}>
                  {change.kind === "remove"
                    ? `Remove ${change.title} (${change.units} ${
                        change.units === 1 ? "unit" : "units"
                      })`
                    : change.kind === "quantity"
                    ? `Restore ${change.title} from ${change.from} to ${change.to} units`
                    : `Restore ${change.title} to ${
                        change.category
                          ? `category ${change.category}`
                          : "no category"
                      }`}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={processing}>
            {preview?.confirmation ? "Cancel" : "Close"}
          </AlertDialogCancel>
          {preview?.confirmation ? (
            <Button
              type="button"
              variant="danger"
              onClick={() => submit("undo-import", preview.confirmation!)}
              disabled={processing}
            >
              Confirm undo
            </Button>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
