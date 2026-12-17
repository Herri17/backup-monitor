// Confirmation and notice dialogs instead of window.confirm/alert. HIG: the
// button names the action ("Löschen"), cancel is always "Abbrechen".

export interface ConfirmRequest {
  title: string;
  message?: string;
  /** Label of the confirming button, names the action. Empty = notice with "Schließen" only. */
  action: string;
  danger?: boolean;
  resolve: (ok: boolean) => void;
}

export const dialog = $state({ current: undefined as ConfirmRequest | undefined });

export function confirmAction(title: string, action: string, opts: { message?: string; danger?: boolean } = {}): Promise<boolean> {
  dialog.current?.resolve(false);
  return new Promise((resolve) => {
    dialog.current = { title, action, message: opts.message, danger: opts.danger, resolve };
  });
}

export function notice(title: string, message?: string): Promise<void> {
  return confirmAction(title, '', { message }).then(() => undefined);
}
