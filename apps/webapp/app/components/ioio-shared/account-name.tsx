export function AccountName({ name }: { name: string | undefined }) {
  return name ? (
    <span
      title={name}
      className="max-w-24 truncate text-xs font-semibold text-gray-700 sm:max-w-52"
    >
      {name}
    </span>
  ) : null;
}
