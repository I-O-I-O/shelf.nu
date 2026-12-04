import { useState } from "react";
import { tw } from "~/utils/tw";
import type { InputProps } from "./input";
import Input from "./input";
import { EyeIcon, EyeOffIcon } from "../icons/library";

export default function PasswordInput(props: InputProps) {
  const [showPassword, setShowPassword] = useState(false);

  const togglePasswordVisibility = () => {
    setShowPassword(!showPassword);
  };

  return (
    <div className="relative">
      <Input
        {...props}
        inputClassName={tw(props.inputClassName, "pr-12")}
        type={showPassword ? "text" : "password"}
      />
      <button
        type="button"
        disabled={props.disabled}
        className="absolute right-1 top-[27px] z-10 m-0 flex size-10 appearance-none items-center justify-center rounded-full border-0 bg-transparent p-0 text-gray-500 shadow-none hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-1 active:bg-transparent"
        aria-label={showPassword ? "Hide password" : "Show password"}
        aria-pressed={showPassword}
        onClick={togglePasswordVisibility}
      >
        {showPassword ? (
          <EyeOffIcon aria-hidden="true" className="size-[18px] shrink-0" />
        ) : (
          <EyeIcon aria-hidden="true" className="size-[18px] shrink-0" />
        )}
      </button>
    </div>
  );
}
