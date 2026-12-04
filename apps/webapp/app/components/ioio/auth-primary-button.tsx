import type { ButtonProps } from "~/components/shared/button";
import { Button } from "~/components/shared/button";
import { tw } from "~/utils/tw";

/** IOIO auth primary action, built on Shelf's shared Button component. */
export function IoioAuthPrimaryButton({
  className,
  width = "full",
  ...props
}: ButtonProps) {
  return (
    <Button
      {...props}
      variant="primary"
      width={width}
      className={tw(
        "min-h-11 rounded-xl border-primary-600 bg-primary-600 text-center text-white focus:outline-none focus:ring-2 focus:ring-primary-600 focus:ring-offset-2 enabled:hover:border-primary-700 enabled:hover:bg-primary-700 disabled:border-red-300 disabled:bg-red-300",
        className
      )}
    />
  );
}
