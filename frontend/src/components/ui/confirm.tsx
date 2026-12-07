import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { Field, Textarea } from "./input";

interface ConfirmProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  requireReason?: boolean;
  reasonLabel?: string;
  loading?: boolean;
  onConfirm: (reason: string) => void;
}

export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel, danger, requireReason,
  reasonLabel, loading, onConfirm }: ConfirmProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) setReason("");
        onOpenChange(v);
      }}
      size="sm"
      title={title}
      description={description ?? t("common.cannotUndo")}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            loading={loading}
            disabled={requireReason && !reason.trim()}
            onClick={() => onConfirm(reason.trim())}
          >
            {confirmLabel ?? t("common.confirm")}
          </Button>
        </>
      }
    >
      {requireReason ? (
        <Field label={reasonLabel ?? t("common.reason")}>
          {(id) => <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />}
        </Field>
      ) : null}
    </Dialog>
  );
}
