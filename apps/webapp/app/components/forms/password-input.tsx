import { useState } from "react";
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
      <Input {...props} type={showPassword ? "text" : "password"} />
      <button
        type="button"
        className="absolute right-[14px] top-[35px] flex h-6 w-5 items-center justify-center rounded-sm text-gray-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-1"
        aria-label={showPassword ? "Hide password" : "Show password"}
        aria-pressed={showPassword}
        onClick={togglePasswordVisibility}
      >
        {showPassword ? (
          <EyeOffIcon className="size-full" />
        ) : (
          <EyeIcon className="size-full" />
        )}
      </button>
    </div>
  );
}
