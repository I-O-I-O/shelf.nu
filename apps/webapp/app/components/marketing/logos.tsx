import { IOIO_LOGO_RED_PATH, IOIO_SYMBOL_PATH } from "~/config/ioio-brand";
import { config } from "~/config/shelf.config";
import { tw } from "~/utils/tw";
import When from "../when/when";

/**
 * Logo shown in the sidebar
 * Show the red full logo on the light sidebar and the app icon when collapsed.
 */
export const IoioSidebarLogo = ({ minimized }: { minimized: boolean }) => {
  const { logoPath } = config;

  /** Use configured brand assets when present. */
  if (logoPath) {
    return minimized ? (
      <img
        src={logoPath.symbol}
        alt="IOIO Lab"
        className="mx-1.5 inline h-[32px] transition duration-150 ease-linear"
      />
    ) : (
      <img
        src={logoPath.fullLogo}
        alt="IOIO Lab"
        className="mx-1.5 inline h-[32px] transition duration-150 ease-linear"
      />
    );
  }

  return (
    <>
      <img
        src={IOIO_SYMBOL_PATH}
        alt="IOIO Lab"
        className="mx-1.5 inline h-[32px]"
      />
      <When truthy={!minimized}>
        <img
          src={IOIO_LOGO_RED_PATH}
          alt="IOIO Lab"
          className="mx-1.5 inline h-[32px] transition duration-150 ease-linear"
        />
      </When>
    </>
  );
};

/**
 * Logo shown in the header for mobile screen sizes
 */
export const IoioMobileLogo = () => {
  const { logoPath } = config;

  if (logoPath) {
    return <img src={logoPath.fullLogo} alt="IOIO Lab" className="h-full" />;
  }

  return <img src={IOIO_LOGO_RED_PATH} alt="IOIO Lab" className="h-full" />;
};

/**
 * Lego symbol
 */
export const IoioSymbolLogo = ({ className }: { className?: string }) => {
  const { logoPath } = config;
  const classes = tw("mx-auto mb-2 size-12", className);

  if (logoPath) {
    return <img src={logoPath.symbol} alt="IOIO Lab" className={classes} />;
  }

  return <img src={IOIO_SYMBOL_PATH} alt="IOIO Lab" className={classes} />;
};

/**
 * Full logo
 */
export const IoioFullLogo = ({ className }: { className?: string }) => {
  const { logoPath } = config;
  const classes = tw(className);

  if (logoPath) {
    return <img src={logoPath.fullLogo} alt="IOIO Lab" className={classes} />;
  }

  return <img src={IOIO_LOGO_RED_PATH} alt="IOIO Lab" className={classes} />;
};
