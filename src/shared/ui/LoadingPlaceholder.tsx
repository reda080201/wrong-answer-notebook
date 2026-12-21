interface LoadingPlaceholderProps {
  message: string;
  layout: "list" | "detail" | "page";
  className?: string;
}

export default function LoadingPlaceholder({ message, layout, className }: LoadingPlaceholderProps) {
  const classes = ["ui-loading", "ui-loading--" + layout, className].filter(Boolean).join(" ");
  return (
    <div className={classes} role="status">
      {message}
      <div className="ui-loading__preview" aria-hidden="true"><span /><span /><span /></div>
    </div>
  );
}
