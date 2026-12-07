export interface HorizontalTabsProps {
  items: Item[];
  className?: string;
}

export interface Item {
  to: string;
  end?: boolean;
  content: string;
  /** Special prop to manually manage active state */
  isActive?: (pathname: string) => boolean;
}
