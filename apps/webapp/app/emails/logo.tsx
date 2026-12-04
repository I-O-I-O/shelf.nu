import { Img } from "@react-email/components";
import { SERVER_URL } from "~/utils/env";

export function LogoForEmail() {
  return (
    <div
      style={{
        margin: "0 auto",
        padding: "12px 20px",
        backgroundColor: "#9f1239",
      }}
    >
      <Img
        src={`${SERVER_URL}/static/images/ioio-logo-white.png`}
        alt="IOIO Lab"
        width="128"
        style={{
          display: "block",
          width: "128px",
          maxWidth: "100%",
          height: "auto",
        }}
      />
    </div>
  );
}
