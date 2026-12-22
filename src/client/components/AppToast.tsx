interface AppToastProps {
  message: string | null;
}

export function AppToast({ message }: AppToastProps) {
  if (!message) return null;
  return (
    <div className="lm-app-toast" role="status" aria-live="polite">
      {message}
    </div>
  );
}
