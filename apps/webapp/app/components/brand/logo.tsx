import type { SVGProps } from "react";
import { IOIO_LOGO_RED_PATH } from "~/config/ioio-brand";

/** IOIO Lab logo for consumers that need an inline SVG wrapper. */
const IOIOLabLogo = ({
  width = 250,
  height = 100,
  ...rest
}: SVGProps<SVGSVGElement>) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={width}
    height={height}
    viewBox="0 0 250 100"
    preserveAspectRatio="xMidYMid meet"
    {...rest}
  >
    <image
      href={IOIO_LOGO_RED_PATH}
      width="250"
      height="100"
      preserveAspectRatio="xMidYMid meet"
    />
  </svg>
);

export default IOIOLabLogo;
